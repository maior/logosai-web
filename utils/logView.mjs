/**
 * logView.mjs — System Monitor 로그 화면의 판정 (순수 함수, 2026-11-19).
 *
 * 한 줄을 시각·레벨·출처·메시지·HTTP 로 나눈다. 화면은 나눈 결과를 칸에 그릴 뿐이다.
 * 레벨은 줄에 적힌 것이 먼저다(저자의 판정) — 적힌 게 없을 때만 내용으로 짐작한다.
 * 예외 하나: 5xx 응답은 INFO 로 적혀 있어도 오류다.
 * 시험: node utils/logView.test.mjs
 */
import { logLevel, isHealthCheck } from './monitorView.mjs';

const LEVEL_WORD = {
  TRACE: 'debug', DEBUG: 'debug', INFO: 'info', SUCCESS: 'info', NOTICE: 'info',
  WARN: 'warn', WARNING: 'warn', ERROR: 'error', CRITICAL: 'error', FATAL: 'error', EXCEPTION: 'error',
};
export const LEVEL_RANK = { debug: 0, info: 1, warn: 2, error: 3 };

// loguru:  2026-11-19 22:26:45.696 | INFO     | mod:func:49 - msg
const LOGURU_RE = /^\d{4}-\d{2}-\d{2}[ T](\d{2}:\d{2}:\d{2})[.,]\d+\s*\|\s*([A-Z]+)\s*\|\s*(\S+)\s+-\s?([\s\S]*)$/;
// logging: 2026-11-19 22:26:16,371 - aiohttp.access - INFO - msg
const PYLOG_RE = /^\d{4}-\d{2}-\d{2}[ T](\d{2}:\d{2}:\d{2})(?:[.,]\d+)?\s+-\s+(\S+)\s+-\s+([A-Z]+)\s+-\s?([\s\S]*)$/;
// uvicorn: INFO:     127.0.0.1:1 - "GET / HTTP/1.1" 200 OK
const UVICORN_RE = /^([A-Z]+):\s+([\s\S]*)$/;
const HTTP_RE = /"(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS) (\S+) HTTP\/[\d.]+"\s+(\d{3})/;
const ANY_TIME_RE = /\b(\d{2}:\d{2}:\d{2})\b/;

function parseHttp(text) {
  const m = HTTP_RE.exec(text);
  return m ? { method: m[1], path: m[2], status: Number(m[3]) } : null;
}

/** @returns {{time:string, level:'debug'|'info'|'warn'|'error', source:string, message:string, http:null|{method:string,path:string,status:number}}} */
export function parseLogLine(line) {
  const text = String(line ?? '');
  let time = ''; let level = null; let source = ''; let message = text;
  let m = LOGURU_RE.exec(text);
  if (m) { [, time] = m; level = LEVEL_WORD[m[2]] || null; source = m[3]; message = m[4]; }
  else if ((m = PYLOG_RE.exec(text))) { [, time, source] = m; level = LEVEL_WORD[m[3]] || null; message = m[4]; }
  else if ((m = UVICORN_RE.exec(text)) && LEVEL_WORD[m[1]]) { level = LEVEL_WORD[m[1]]; message = m[2]; }
  else { const t = ANY_TIME_RE.exec(text); if (t) time = t[1]; }
  const http = parseHttp(message);
  if (!level) level = logLevel(text);
  // 꾸밈 없는 줄의 경고 표시 — Next.js 의 '⚠ Warning:' · 우리 스크립트의 '⚠️'
  if (level === 'info' && /^\s*⚠|^\s*warning:/i.test(text)) level = 'warn';
  if (http && http.status >= 500) level = 'error';
  return { time, level, source, message, http };
}

/** 2xx ok · 3xx redirect · 4xx client · 5xx server */
export function statusClass(status) {
  if (status >= 500) return 'server';
  if (status >= 400) return 'client';
  if (status >= 300) return 'redirect';
  return 'ok';
}

function sameKey(entry, p) { return `${entry.service}\u0000${p.source}\u0000${p.message}`; }

/** 연속된 같은 줄(시각만 다름)을 하나로 접는다. 대표는 최신 줄. */
export function collapseRepeats(entries) {
  const out = [];
  for (const e of entries || []) {
    const p = parseLogLine(e.line);
    const key = sameKey(e, p);
    const last = out[out.length - 1];
    if (last && last.key === key) {
      last.count += 1; last.seq = e.seq; last.entry = e; last.parsed = p;
    } else {
      out.push({ key, seq: e.seq, entry: e, parsed: p, count: 1, firstTime: p.time });
    }
  }
  return out;
}

/** @returns {{service: Record<string, number>, level: {error:number, warn:number, info:number, debug:number}}} */
export function logCounts(entries) {
  /** @type {Record<string, number>} */
  const service = {}; const level = { error: 0, warn: 0, info: 0, debug: 0 };
  for (const e of entries || []) {
    service[e.service] = (service[e.service] || 0) + 1;
    level[parseLogLine(e.line).level] += 1;
  }
  return { service, level };
}

const FIELD_KEYS = new Set(['svc', 'service', 'level', 'status', 'path']);

/**
 * 필터 문법: 단어(AND) · -단어(빼기) · "구절" · svc:acp,forge · level:warn · status:5xx,404 · path:/api
 * 모르는 키:값 은 그냥 단어로 둔다 — 조건이 조용히 사라지면 '없음'으로 오독한다.
 * @param {string} query
 */
export function parseFilter(query) {
  const f = { include: /** @type {string[]} */ ([]), exclude: /** @type {string[]} */ ([]), services: /** @type {string[]} */ ([]),
    minLevel: /** @type {string|null} */ (null), status: /** @type {string[]} */ ([]), path: /** @type {string[]} */ ([]),
    chips: /** @type {{raw:string, kind:string, value:string}[]} */ ([]) };
  const re = /(-?)"([^"]*)"|(\S+)/g;
  for (let m = re.exec(String(query || '')); m; m = re.exec(String(query || ''))) {
    if (m[2] !== undefined) {
      if (!m[2]) continue;
      const kind = m[1] ? 'exclude' : 'include';
      f[kind].push(m[2].toLowerCase());
      f.chips.push({ raw: m[0], kind, value: m[2] });
      continue;
    }
    const tok = m[3];
    const kv = /^([a-z]+):(.+)$/i.exec(tok);
    if (kv && FIELD_KEYS.has(kv[1].toLowerCase())) {
      const key = kv[1].toLowerCase(); const vals = kv[2].toLowerCase().split(',').filter(Boolean);
      if (key === 'svc' || key === 'service') f.services.push(...vals);
      else if (key === 'level') f.minLevel = LEVEL_WORD[vals[0].toUpperCase()] || vals[0];
      else if (key === 'status') f.status.push(...vals);
      else f.path.push(...vals);
      f.chips.push({ raw: tok, kind: key === 'service' ? 'svc' : key, value: kv[2] });
    } else if (tok.startsWith('-') && tok.length > 1) {
      f.exclude.push(tok.slice(1).toLowerCase()); f.chips.push({ raw: tok, kind: 'exclude', value: tok.slice(1) });
    } else {
      f.include.push(tok.toLowerCase()); f.chips.push({ raw: tok, kind: 'include', value: tok });
    }
  }
  return f;
}

function statusMatches(status, wants) {
  return wants.some((w) => (/^\dxx$/.test(w) ? Math.floor(status / 100) === Number(w[0]) : Number(w) === status));
}

/**
 * services: 켜진 서비스 Set(없으면 전부) · minLevel: 이 레벨 이상(기본 info) · query: parseFilter 문법
 * @param {any[]} entries
 * @param {{services?: Set<string>|null, minLevel?: string, hideHealth?: boolean, query?: string}} [opts]
 */
export function filterLogs(entries, { services = null, minLevel = 'info', hideHealth = false, query = '' } = {}) {
  const f = parseFilter(query);
  const floor = Math.max(LEVEL_RANK[minLevel] ?? 1, f.minLevel ? (LEVEL_RANK[f.minLevel] ?? 0) : 0);
  return (entries || []).filter((e) => {
    if (services && !services.has(e.service)) return false;
    if (f.services.length && !f.services.includes(String(e.service).toLowerCase())) return false;
    const p = parseLogLine(e.line);
    if (LEVEL_RANK[p.level] < floor) return false;
    if (hideHealth && isHealthCheck(e.line)) return false;
    if (f.status.length && !(p.http && statusMatches(p.http.status, f.status))) return false;
    if (f.path.length && !(p.http && f.path.some((x) => p.http.path.toLowerCase().startsWith(x)))) return false;
    if (f.include.length || f.exclude.length) {
      const low = String(e.line).toLowerCase();
      if (!f.include.every((w) => low.includes(w))) return false;
      if (f.exclude.some((w) => low.includes(w))) return false;
    }
    return true;
  });
}

/** 여러 단어를 강조 (대소문자 무시, 긴 단어 먼저). @param {string} text @param {string[]} terms */
export function highlightTerms(text, terms) {
  const s = String(text ?? '');
  const ts = [...new Set((terms || []).map((x) => String(x).toLowerCase()).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!ts.length) return [{ text: s, hit: false }];
  const lower = s.toLowerCase(); const parts = []; let i = 0; let buf = '';
  while (i < s.length) {
    const hit = ts.find((x) => lower.startsWith(x, i));
    if (hit) { if (buf) { parts.push({ text: buf, hit: false }); buf = ''; } parts.push({ text: s.slice(i, i + hit.length), hit: true }); i += hit.length; }
    else { buf += s[i]; i += 1; }
  }
  if (buf) parts.push({ text: buf, hit: false });
  return parts;
}

/** 오류·경고를 같은 메시지끼리 묶는다. 최근에 다시 난 것이 먼저. */
export function groupAttention(entries, limit = 40) {
  let errors = 0; let warns = 0;
  const groups = new Map();
  for (const e of entries || []) {
    const p = parseLogLine(e.line);
    if (p.level === 'error') errors += 1;
    else if (p.level === 'warn') warns += 1;
    else continue;
    const key = sameKey(e, p);
    const g = groups.get(key);
    if (g) { g.count += 1; g.lastSeq = e.seq; g.lastTime = p.time || g.lastTime; g.line = e.line; }
    else groups.set(key, { key, service: e.service, level: p.level, source: p.source, message: p.message, line: e.line, count: 1, firstTime: p.time, lastTime: p.time, lastSeq: e.seq });
  }
  const list = [...groups.values()].sort((a, b) => b.lastSeq - a.lastSeq).slice(0, limit);
  return { errors, warns, groups: list };
}

/** 검색어 일치 부분을 나눈다 (대소문자 무시, 글자 그대로). */
export function highlightParts(text, query) {
  const s = String(text ?? ''); const q = String(query || '').trim();
  if (!q) return [{ text: s, hit: false }];
  const lower = s.toLowerCase(); const ql = q.toLowerCase();
  const parts = []; let i = 0;
  for (let at = lower.indexOf(ql); at !== -1; at = lower.indexOf(ql, i)) {
    if (at > i) parts.push({ text: s.slice(i, at), hit: false });
    parts.push({ text: s.slice(at, at + q.length), hit: true });
    i = at + q.length;
  }
  if (i < s.length) parts.push({ text: s.slice(i), hit: false });
  return parts.length ? parts : [{ text: s, hit: false }];
}
