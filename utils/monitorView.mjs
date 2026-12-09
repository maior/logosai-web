/**
 * monitorView.mjs — System Monitor 화면의 판정 (순수 함수, 2026-11-19).
 *
 * 화면은 렌더만 한다. 지키는 것:
 *   · 못 받은 값은 null / 'unknown' — 0 이나 정상으로 그리지 않는다.
 *   · 서비스 목록의 정본은 scripts/services.sh (logos_api 가 읽어 준다). 여기에는
 *     '요청 경로에 놓이는 것이 무엇인가'만 적는다. 표에 새로 생긴 서비스는
 *     경로 밖 목록에 자동으로 나온다.
 */

/** 요청 경로의 노드. col = 단계, row = 그 단계 안의 줄. */
export const PATH_NODES = [
  { id: 'logos_web', col: 0, row: 0 },
  { id: 'resident_proof', col: 0, row: 2 },
  { id: 'logos_api', col: 1, row: 0, hub: true },
  { id: 'acp_server', col: 2, row: 0 },
  { id: 'ontology', col: 2, row: 1 },
  { id: 'forge', col: 2, row: 2 },
  { id: 'llm', col: 3, row: 0, external: true },
];

/** 경로의 길. via: 'top' = 위로 돌아가는 길. */
export const PATH_EDGES = [
  { source: 'logos_web', target: 'logos_api', row: 0 },
  { source: 'resident_proof', target: 'logos_api', row: 2 },
  { source: 'logos_api', target: 'acp_server', row: 0 },
  { source: 'logos_api', target: 'ontology', row: 1 },
  { source: 'logos_api', target: 'forge', row: 2 },
  { source: 'acp_server', target: 'llm', row: 0 },
  { source: 'logos_api', target: 'llm', via: 'top' },
];

/** 관측 서비스 — 경로 아래 띠에 놓인다. */
export const OBSERVERS = ['logos_pulse', 'pulse_ui'];

const ON_PATH = new Set([...PATH_NODES.map((n) => n.id), ...OBSERVERS]);

export function overall(services) {
  if (!Array.isArray(services) || services.length === 0) {
    return { total: 0, up: 0, down: [], state: 'unknown' };
  }
  const down = services.filter((s) => s.status !== 'running').map((s) => s.id);
  return { total: services.length, up: services.length - down.length, down, state: down.length ? 'degraded' : 'ok' };
}

/**
 * 요청 경로 뷰.
 * @param services  logos_api /monitoring/services 의 services
 * @param topology  Pulse /system/topology (없으면 null — 수치는 null 이 된다)
 * @param agentCalls {agent_id: 호출 수} — 상주 에이전트의 길에 쓴다
 */
export function pathView(services, topology, agentCalls) {
  const byId = Object.fromEntries((services || []).map((s) => [s.id, s]));
  const measured = !!(topology && Array.isArray(topology.edges));
  const observed = {};
  if (measured) {
    for (const e of topology.edges) observed[`${e.source}>${e.target}`] = e.observed_count || 0;
  }
  const nodes = PATH_NODES.map((n) => {
    if (n.external) return { ...n, status: 'external', service: null };
    const s = byId[n.id];
    return { ...n, status: s ? s.status : 'unknown', service: s || null };
  });
  const statusOf = Object.fromEntries(nodes.map((n) => [n.id, n.status]));
  const edges = PATH_EDGES.map((e) => {
    let count = measured ? (observed[`${e.source}>${e.target}`] ?? 0) : null;
    if (e.source === 'resident_proof') {
      count = agentCalls ? (agentCalls['resident:proof'] ?? 0) : null;
    }
    return {
      ...e,
      count,
      observed: typeof count === 'number' && count > 0,
      broken: statusOf[e.source] === 'stopped' || statusOf[e.target] === 'stopped',
    };
  });
  return { measured, nodes, edges, observers: OBSERVERS.map((id) => byId[id] || { id, status: 'unknown' }) };
}

/** 요청 경로 밖의 서비스 (표의 순서 그대로). */
export function offPath(services) {
  return (services || []).filter((s) => !ON_PATH.has(s.id));
}

/** Pulse 추이를 시간 칸으로 채운다. 마지막 칸이 지금 시간대. 못 받았으면 null. */
export function fillHours(trend, now, hours = 24) {
  if (!Array.isArray(trend)) return null;
  const HOUR = 3600000;
  const end = Math.floor(now.getTime() / HOUR) * HOUR;
  const byHour = {};
  for (const t of trend) {
    const at = Math.floor(new Date(t.hour).getTime() / HOUR) * HOUR;
    byHour[at] = t;
  }
  const out = [];
  for (let i = hours - 1; i >= 0; i -= 1) {
    const at = end - i * HOUR;
    const t = byHour[at];
    out.push({
      at: new Date(at),
      calls: t ? t.calls || 0 : 0,
      avgMs: t && t.calls ? t.avg_duration_ms : null,
      current: i === 0,
    });
  }
  return out;
}

/** 호출 많은 순 n개. */
export function agentBars(agents, n = 7) {
  const rows = [...(agents || [])].filter((a) => (a.total_calls || 0) > 0)
    .sort((a, b) => b.total_calls - a.total_calls).slice(0, n);
  const max = rows.length ? rows[0].total_calls : 1;
  return rows.map((a) => {
    const pctRate = (a.success_rate ?? 1) * 100;
    return {
      id: a.agent_id,
      calls: a.total_calls,
      pct: Math.max(2, Math.round((a.total_calls / max) * 100)),
      rate: `${Number.isInteger(pctRate) ? pctRate : pctRate.toFixed(1)}%`,
      flag: pctRate < 100,
    };
  });
}

const ERROR_RE = /\b(ERROR|CRITICAL|FATAL)\b|Traceback \(most recent call last\)|\b\w*(Exception|Error)\b\s*:/;
const WARN_RE = /\b(WARN|WARNING)\b/;
const ACCESS_RE = /"(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS) \S+ HTTP\/[\d.]+"/;

export function logLevel(line) {
  const text = String(line || '');
  // 접근 로그의 경로에 'error' 가 들어 있어도 오류가 아니다 — 경로를 지우고 본다.
  const body = text.replace(ACCESS_RE, '');
  if (ERROR_RE.test(body)) return 'error';
  if (WARN_RE.test(body)) return 'warn';
  return 'info';
}

const HEALTH_RE = /(GET|HEAD) (\/health|\/api\/health|\/api\/v1\/monitoring\/\S*|\/)( HTTP\/[\d.]+"?)? (\d{3})/;

/** 성공한 상태 확인 요청인가. 실패한 것은 숨기면 안 되므로 false. */
export function isHealthCheck(line) {
  const m = HEALTH_RE.exec(String(line || ''));
  if (!m) return false;
  return Number(m[4]) < 400;
}

/** 오류·경고만, 최신이 먼저. */
export function attention(logs, limit = 50) {
  let errors = 0; let warns = 0;
  const items = [];
  for (const entry of logs || []) {
    const level = logLevel(entry.line);
    if (level === 'error') errors += 1;
    else if (level === 'warn') warns += 1;
    else continue;
    items.push({ ...entry, level });
  }
  items.sort((a, b) => b.seq - a.seq);
  return { errors, warns, items: items.slice(0, limit) };
}

export function visibleLogs(logs, { hideHealth = false, query = '', service = 'all' } = {}) {
  const q = query.trim().toLowerCase();
  return (logs || []).filter((entry) => {
    if (service !== 'all' && entry.service !== service) return false;
    if (hideHealth && isHealthCheck(entry.line)) return false;
    if (q && !String(entry.line).toLowerCase().includes(q)) return false;
    return true;
  });
}

export function fmtAge(seconds) {
  if (seconds === null || seconds === undefined) return '—';
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  return `${Math.floor(seconds / 3600)} h ago`;
}

/** 서비스 한 줄 설명 (포트·응답 또는 박동). */
export function serviceLine(s) {
  if (!s) return '—';
  if (s.kind === 'heartbeat') return `heartbeat ${fmtAge(s.heartbeat_age_s)}`;
  const port = s.port ? `:${s.port}` : '';
  if (s.status !== 'running') return `${port} · no response`;
  return s.response_time_ms === null || s.response_time_ms === undefined ? port : `${port} · ${s.response_time_ms} ms`;
}
