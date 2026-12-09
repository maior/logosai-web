'use client';

/**
 * LogConsole — System Monitor 의 로그 영역 (2026-11-19 재작성).
 *
 * 화면 폭 전체를 쓰는 콘솔 하나. "Needs attention" 은 같은 콘솔의 탭이다.
 * 필터는 검색창이 아니라 조건식이다: 단어(AND) · -단어 · "구절" · svc: · level: · status: · path:
 * 판정(레벨·HTTP·반복·묶음·필터)은 utils/logView.mjs 가 하고 여기는 그리기만 한다.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collapseRepeats, logCounts, filterLogs, groupAttention, highlightTerms, statusClass, parseFilter,
} from '@/utils/logView.mjs';

export interface LogEntry { service: string; line: string; seq: number }
type MinLevel = 'debug' | 'info' | 'warn' | 'error';
type Tab = 'stream' | 'attention';

const SERVICES: { id: string; label: string; color: string }[] = [
  { id: 'acp', label: 'ACP', color: '#3DDBB4' },
  { id: 'api', label: 'API', color: '#7C96FF' },
  { id: 'web', label: 'WEB', color: '#C79BFF' },
  { id: 'forge', label: 'FORGE', color: '#F28AC7' },
];
const ALL = () => new Set(SERVICES.map((s) => s.id));
const SVC = Object.fromEntries(SERVICES.map((s) => [s.id, s]));
const LEVEL = {
  error: { label: 'ERROR', ink: '#FF7A7A', tint: 'rgba(255,107,107,0.08)', bar: '#FF6B6B' },
  warn: { label: 'WARN', ink: '#FFB454', tint: 'rgba(255,180,84,0.06)', bar: '#FFB454' },
  info: { label: 'INFO', ink: '#6F7B8F', tint: 'transparent', bar: 'transparent' },
  debug: { label: 'DEBUG', ink: '#4F5868', tint: 'transparent', bar: 'transparent' },
} as const;
const MSG_INK = { error: '#FFD6D6', warn: '#FFE4BD', info: '#D6DCE6', debug: '#778296' } as const;
const STATUS_INK = { ok: '#3DDBB4', redirect: '#7C96FF', client: '#FFB454', server: '#FF7A7A' } as const;
const LEVEL_TABS: { id: MinLevel; label: string }[] = [
  { id: 'debug', label: 'All' }, { id: 'info', label: 'Info+' }, { id: 'warn', label: 'Warn+' }, { id: 'error', label: 'Errors' },
];
const CHIP_INK: Record<string, string> = { include: '#7C96FF', exclude: '#FF7A7A', svc: '#3DDBB4', level: '#FFB454', status: '#FFB454', path: '#C79BFF' };
const EXAMPLES = [
  ['jsonrpc', 'lines containing a word (several words = all of them)'],
  ['-aiohttp', 'hide lines containing a word'],
  ['"plan rejected"', 'exact phrase'],
  ['svc:acp,forge', 'only these services'],
  ['level:warn', 'warnings and errors'],
  ['status:5xx  status:404', 'HTTP status code or class'],
  ['path:/api/v1/chat', 'HTTP path prefix'],
];
const MAX_ROWS = 600;
const GRID = '66px 54px 52px minmax(0,1fr)';
const GRID_WIDE = '66px 54px 52px 230px minmax(0,1fr)';

function Hl({ text, terms }: { text: string; terms: string[] }) {
  return <>{highlightTerms(text, terms).map((p: any, i: number) => (p.hit
    ? <mark key={i} className="rounded-[2px] px-[1px] bg-[#FFE066] text-[#0C0F16]">{p.text}</mark>
    : <span key={i}>{p.text}</span>))}</>;
}

function quote(s: string) {
  const clean = s.replace(/"/g, '').trim().slice(0, 48);
  return /\s/.test(clean) ? `"${clean}"` : clean;
}

export default function LogConsole({ logs, streaming, onClear }: { logs: LogEntry[]; streaming: boolean; onClear: () => void }) {
  const [tab, setTab] = useState<Tab>('stream');
  const [services, setServices] = useState<Set<string>>(ALL);
  const [minLevel, setMinLevel] = useState<MinLevel>('info');
  const [hideHealth, setHideHealth] = useState(true);
  const [wrap, setWrap] = useState(false);
  const [query, setQuery] = useState('');
  const [help, setHelp] = useState(false);
  const [paused, setPaused] = useState(false);
  const [pausedAt, setPausedAt] = useState<number>(Infinity);
  const [open, setOpen] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const stickRef = useRef(true);

  const filter = useMemo(() => parseFilter(query), [query]);
  const counts = useMemo(() => logCounts(logs), [logs]);
  const attention = useMemo(() => groupAttention(logs, 100), [logs]);
  const matched = useMemo(() => filterLogs(logs, { services, minLevel, hideHealth, query }), [logs, services, minLevel, hideHealth, query]);
  const shown = useMemo(() => (paused ? matched.filter((e: LogEntry) => e.seq <= pausedAt) : matched), [matched, paused, pausedAt]);
  const waiting = paused ? matched.length - shown.length : 0;
  const rows = useMemo(() => collapseRepeats(shown.slice(-MAX_ROWS)), [shown]);

  // 1분 동안 들어온 줄 수 — 스트림이 살아 있는지 숫자로 보인다
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(i); }, []);
  const arrivals = useRef<number[]>([]);
  const lastSeq = useRef(0);
  useEffect(() => {
    const now = Date.now();
    for (const e of logs) if (e.seq > lastSeq.current) arrivals.current.push(now);
    if (logs.length) lastSeq.current = logs[logs.length - 1].seq;
    arrivals.current = arrivals.current.filter((t) => now - t < 60000);
  }, [logs]);
  const perMin = arrivals.current.filter((t) => Date.now() - t < 60000).length;

  useEffect(() => {
    const el = boxRef.current;
    if (el && stickRef.current && !paused) el.scrollTop = el.scrollHeight;
  }, [rows, paused, tab]);

  // "/" 로 필터에 들어간다 (입력 중이 아닐 때)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA') { e.preventDefault(); inputRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleService = (id: string) => setServices((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next.size ? next : ALL();   // 전부 끄면 전부 켠다 — 빈 화면을 '로그 없음'으로 오독하지 않게
  });
  const pause = () => { setPaused(true); setPausedAt(logs.length ? logs[logs.length - 1].seq : 0); };
  const resume = () => { setPaused(false); setPausedAt(Infinity); stickRef.current = true; };
  const addTerm = (term: string) => { setQuery((q) => (q.trim() ? `${q.trim()} ${term}` : term)); setTab('stream'); };
  const removeChip = (raw: string) => setQuery((q) => q.replace(raw, '').replace(/\s+/g, ' ').trim());
  const resetAll = () => { setServices(ALL()); setMinLevel('info'); setQuery(''); };
  const filtersOn = services.size < SERVICES.length || minLevel !== 'info' || !!query.trim();

  return (
    <main id="logs" className="max-w-[1920px] mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-14 flex flex-col gap-4">
      <div className="flex flex-wrap gap-3 items-end justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-[30px] font-bold tracking-[-0.5px] leading-none">Logs</h1>
          <span className="text-sm text-[#4A5362]">ACP · logos_api · logos_web · FORGE — live tail since this page opened</span>
        </div>
        <span className="inline-flex items-center gap-2 h-8 px-3 rounded-full text-[13px] font-semibold"
          style={streaming ? { background: '#DDF7EF', color: '#0B5C47' } : { background: '#FFE7E7', color: '#8A1C1C' }}>
          <span className={`w-2 h-2 rounded-full ${streaming ? 'animate-pulse' : ''}`} style={{ background: streaming ? '#11A37F' : '#D64545' }} />
          {streaming ? `Live · ${perMin} lines/min` : 'Disconnected — retrying'}
        </span>
      </div>

      <section aria-label="Log console" className="bg-[#0C0F16] text-white rounded-xl overflow-hidden flex flex-col border border-[#1B2230] shadow-[0_8px_30px_rgba(12,15,22,0.18)]">
        {/* ── 탭 · 실행 제어 ── */}
        <div className="px-3 sm:px-4 flex items-end justify-between gap-3 border-b border-[#1F2633] bg-[#10141D]">
          <div role="tablist" aria-label="Log views" className="flex">
            <TabBtn on={tab === 'stream'} onClick={() => setTab('stream')}>Live stream
              <span className="ops-mono text-[12px] text-[#7A8597] tabular-nums">{matched.length.toLocaleString()}</span></TabBtn>
            <TabBtn on={tab === 'attention'} onClick={() => setTab('attention')}>Needs attention
              {(attention.errors + attention.warns) > 0 && (
                <span className="ops-mono text-[11.5px] font-semibold tabular-nums px-1.5 rounded"
                  style={attention.errors ? { background: '#FF6B6B2E', color: '#FFA3A3' } : { background: '#FFB4542E', color: '#FFCB85' }}>
                  {attention.errors ? `${attention.errors} err` : ''}{attention.errors && attention.warns ? ' · ' : ''}{attention.warns ? `${attention.warns} warn` : ''}
                </span>)}
            </TabBtn>
          </div>
          <div className="flex gap-2 py-2">
            <button type="button" onClick={paused ? resume : pause}
              className="h-8 px-3 rounded-md text-[12.5px] font-semibold inline-flex items-center gap-1.5 border"
              style={paused ? { borderColor: '#FFB45466', background: '#FFB4541A', color: '#FFC97E' } : { borderColor: '#262E3C', color: '#C9D1DE' }}>
              {paused ? '▶ Resume' : '❚❚ Pause'}
            </button>
            <button type="button" onClick={() => { onClear(); setOpen(null); resume(); }}
              className="h-8 px-3 rounded-md text-[12.5px] font-semibold border border-[#262E3C] text-[#C9D1DE] hover:bg-[#1A2130]">Clear</button>
          </div>
        </div>

        {/* ── 필터 ── */}
        <div className="px-3 sm:px-4 py-3 flex flex-col gap-2.5 border-b border-[#1F2633] bg-[#0E121A]">
          <div className="flex flex-wrap gap-2 items-center">
            <div className="relative flex-[1_1_420px] min-w-[260px]">
              <label htmlFor="log-filter" className="absolute left-3 top-1/2 -translate-y-1/2 text-[12px] font-bold tracking-[0.8px] uppercase text-[#7A8597] pointer-events-none">Filter</label>
              <input id="log-filter" ref={inputRef} type="text" value={query} spellCheck={false} autoComplete="off"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); (e.target as HTMLInputElement).blur(); } }}
                placeholder='jsonrpc  -aiohttp  svc:acp  status:5xx  "exact phrase"'
                className="w-full h-10 pl-[68px] pr-[72px] rounded-lg bg-[#0A0D13] border border-[#2A3242] ops-mono text-[13.5px] text-[#E7ECF3] placeholder-[#4F5868] outline-none focus:border-[#7C96FF] focus:shadow-[0_0_0_3px_rgba(124,150,255,0.18)]" />
              <span className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {query && <button type="button" aria-label="Clear filter" onClick={() => setQuery('')} className="w-6 h-6 rounded text-[#7A8597] hover:text-white hover:bg-[#1F2736]">×</button>}
                <button type="button" aria-expanded={help} onClick={() => setHelp((v) => !v)} title="Filter syntax"
                  className="h-6 px-1.5 rounded text-[11px] font-bold border border-[#2A3242] text-[#8C97AA] hover:text-white">{help ? 'hide' : '?'}</button>
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Services">
              {SERVICES.map((s) => {
                // 필터의 svc: 조건도 칩에 보인다 — 두 장치가 다른 말을 하지 않게
                const on = services.has(s.id) && (!filter.services.length || filter.services.includes(s.id));
                return (
                  <button key={s.id} type="button" aria-pressed={on} onClick={() => toggleService(s.id)} onDoubleClick={() => setServices(new Set([s.id]))}
                    title="Click to toggle · double-click to show only this"
                    className="h-10 px-3 inline-flex items-center gap-2 rounded-lg border text-[13px] font-semibold transition-colors"
                    style={on ? { borderColor: `${s.color}55`, background: `${s.color}14`, color: '#E7ECF3' } : { borderColor: '#232A37', background: 'transparent', color: '#566072' }}>
                    <span className="w-2 h-2 rounded-full" style={{ background: on ? s.color : '#3A4354' }} />
                    {s.label}
                    <span className="ops-mono text-[12px] font-medium tabular-nums" style={{ color: on ? '#8C97AA' : '#465062' }}>{(counts.service[s.id] || 0).toLocaleString()}</span>
                  </button>
                );
              })}
            </div>
            <div className="inline-flex rounded-lg border border-[#262E3C] p-0.5 bg-[#0A0D13] h-10 items-center" role="radiogroup" aria-label="Minimum level">
              {LEVEL_TABS.map((t) => {
                const on = minLevel === t.id;
                const n = t.id === 'error' ? counts.level.error : t.id === 'warn' ? counts.level.error + counts.level.warn : null;
                return (
                  <button key={t.id} type="button" role="radio" aria-checked={on} onClick={() => setMinLevel(t.id)}
                    className="h-8 px-2.5 rounded-md text-[12.5px] font-semibold inline-flex items-center gap-1.5"
                    style={on ? { background: '#1F2736', color: '#fff' } : { color: '#8C97AA' }}>
                    {t.label}
                    {n !== null && n > 0 && <span className="ops-mono text-[11px] tabular-nums px-1 rounded" style={{ background: t.id === 'error' ? '#FF6B6B26' : '#FFB45426', color: t.id === 'error' ? '#FF9A9A' : '#FFC97E' }}>{n}</span>}
                  </button>
                );
              })}
            </div>
            <Toggle id="hide-health" on={hideHealth} onChange={setHideHealth} label="Hide health checks" />
            <Toggle id="wrap-lines" on={wrap} onChange={setWrap} label="Wrap" />
          </div>

          {(filter.chips.length > 0 || filtersOn) && (
            <div className="flex flex-wrap gap-1.5 items-center">
              {filter.chips.map((c: any, i: number) => (
                <span key={`${c.raw}-${i}`} className="inline-flex items-center gap-1 h-7 pl-2 pr-1 rounded-md ops-mono text-[12px] border"
                  style={{ borderColor: `${CHIP_INK[c.kind] || '#7C96FF'}55`, background: `${CHIP_INK[c.kind] || '#7C96FF'}14`, color: '#E7ECF3' }}>
                  <span className="text-[10.5px] font-sans font-bold tracking-[0.6px] uppercase" style={{ color: CHIP_INK[c.kind] }}>
                    {c.kind === 'include' ? 'has' : c.kind === 'exclude' ? 'not' : c.kind}</span>
                  {c.value}
                  <button type="button" aria-label={`Remove ${c.raw}`} onClick={() => removeChip(c.raw)} className="w-5 h-5 rounded text-[#8C97AA] hover:text-white hover:bg-white/10">×</button>
                </span>
              ))}
              <span className="text-[12.5px] text-[#7A8597] tabular-nums ml-1">{matched.length.toLocaleString()} of {logs.length.toLocaleString()} lines</span>
              {filtersOn && <button type="button" onClick={resetAll} className="h-7 px-2 rounded-md text-[12.5px] font-semibold text-[#7C96FF] hover:bg-[#7C96FF14]">Reset all</button>}
            </div>
          )}

          {help && (
            <div className="grid gap-x-6 gap-y-1.5 rounded-lg border border-[#232A37] bg-[#0A0D13] px-4 py-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
              {EXAMPLES.map(([ex, what]) => (
                <button key={ex} type="button" onClick={() => addTerm(ex.split('  ')[0])} className="text-left flex gap-3 items-baseline group">
                  <code className="ops-mono text-[12.5px] text-[#9FB1FF] group-hover:underline shrink-0">{ex}</code>
                  <span className="text-[12.5px] text-[#8C97AA]">{what}</span>
                </button>
              ))}
              <span className="text-[12px] text-[#5D6778] col-span-full">Press <kbd className="ops-mono px-1 rounded bg-[#1F2736] text-[#C9D1DE]">/</kbd> to jump here · <kbd className="ops-mono px-1 rounded bg-[#1F2736] text-[#C9D1DE]">Esc</kbd> clears</span>
            </div>
          )}
        </div>

        {/* ── 본문 ── */}
        {tab === 'stream' ? (
          <div className="relative">
            <div className="hidden lg:grid gap-x-3 px-4 h-7 items-center border-b border-[#161C27] text-[10.5px] font-bold tracking-[0.9px] uppercase text-[#4F5868]" style={{ gridTemplateColumns: GRID_WIDE }}>
              <span>Time</span><span>Service</span><span>Level</span><span>Source</span><span>Message</span>
            </div>
            <div ref={boxRef} role="log" aria-live="off" className="h-[calc(100vh-330px)] min-h-[560px] overflow-auto py-1 ops-mono text-[13px] leading-[21px]"
              onScroll={(e) => { const el = e.currentTarget; stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
              {rows.length === 0 && (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-center px-6 font-sans">
                  <span className="text-[16px] text-[#C9D1DE]">{!streaming ? 'Log stream is not connected.' : logs.length ? 'No lines match this filter.' : 'Waiting for log lines…'}</span>
                  {streaming && logs.length > 0 && <span className="text-[13px] text-[#7A8597]">{logs.length.toLocaleString()} lines received — loosen the filter or level.</span>}
                  {filtersOn && logs.length > 0 && <button type="button" onClick={resetAll} className="mt-1 h-8 px-3 rounded-md text-[13px] font-semibold text-[#9FB1FF] border border-[#2A3242] hover:bg-[#1A2130]">Reset all filters</button>}
                </div>
              )}
              {rows.map((r: any) => {
                const p = r.parsed; const lv = LEVEL[p.level as keyof typeof LEVEL]; const svc = SVC[r.entry.service];
                const isOpen = open === r.seq;
                return (
                  <div key={r.seq} style={{ background: isOpen ? 'rgba(124,150,255,0.07)' : lv.tint, boxShadow: `inset 3px 0 0 ${isOpen ? '#7C96FF' : lv.bar}` }}>
                    <button type="button" onClick={() => setOpen(isOpen ? null : r.seq)} aria-expanded={isOpen}
                      className="log-row w-full text-left grid gap-x-3 px-4 py-[1px] hover:bg-white/[0.04] items-baseline">
                      <span className="text-[#566072] tabular-nums">{p.time || '—'}</span>
                      <span className="font-semibold text-[11.5px] tracking-[0.5px]" style={{ color: svc?.color || '#8C97AA' }}>{svc?.label || r.entry.service}</span>
                      <span className="font-semibold text-[11px] tracking-[0.5px]" style={{ color: lv.ink }}>{lv.label}</span>
                      <span className="hidden lg:block truncate text-[#566072]" title={p.source}>{p.source ? <Hl text={shortSource(p.source)} terms={filter.include} /> : ''}</span>
                      <span className={`min-w-0 ${wrap ? 'whitespace-pre-wrap break-words' : 'truncate'}`}>
                        {p.http ? <HttpLine p={p} terms={filter.include} /> : <span style={{ color: MSG_INK[p.level as keyof typeof MSG_INK] }}><Hl text={p.message} terms={filter.include} /></span>}
                        {r.count > 1 && <span className="ml-2 px-1.5 rounded text-[11px] font-semibold bg-[#1F2736] text-[#A7B0C0] tabular-nums" title={`${r.count} identical lines${r.firstTime ? ` from ${r.firstTime}` : ''}`}>×{r.count}</span>}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="mx-4 mb-2 mt-1 rounded-lg border border-[#262E3C] bg-[#0A0D13] px-4 py-3 flex flex-col gap-2.5">
                        <pre className="whitespace-pre-wrap break-words text-[12.5px] leading-[19px] text-[#D6DCE6] m-0">{r.entry.line}</pre>
                        <div className="flex flex-wrap gap-2 items-center font-sans text-[12px]">
                          <ActionBtn onClick={() => addTerm(`svc:${r.entry.service}`)}>Only {svc?.label || r.entry.service}</ActionBtn>
                          {p.source && <ActionBtn onClick={() => addTerm(quote(p.source))}>Only this source</ActionBtn>}
                          <ActionBtn onClick={() => addTerm(`-${quote(p.http ? p.http.path : p.message)}`)}>Hide lines like this</ActionBtn>
                          {p.http && <ActionBtn onClick={() => addTerm(`path:${p.http.path}`)}>Only {p.http.path}</ActionBtn>}
                          <span className="flex-1" />
                          {r.count > 1 && <span className="text-[#7A8597]">repeated {r.count}× {r.firstTime && `since ${r.firstTime}`}</span>}
                          <ActionBtn onClick={() => navigator.clipboard?.writeText(r.entry.line)}>Copy line</ActionBtn>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {paused && waiting > 0 && (
              <button type="button" onClick={resume}
                className="absolute left-1/2 -translate-x-1/2 bottom-4 h-9 px-4 rounded-full text-[13px] font-semibold shadow-lg"
                style={{ background: '#FFB454', color: '#1A1206' }}>
                ↓ {waiting.toLocaleString()} new line{waiting === 1 ? '' : 's'} — resume
              </button>
            )}
          </div>
        ) : (
          <div className="h-[calc(100vh-330px)] min-h-[560px] overflow-auto">
            {attention.groups.length === 0 && (
              <div className="h-full flex flex-col items-center justify-center gap-1.5 text-center px-6">
                <span className="text-[16px] font-semibold text-[#3DDBB4]">No errors or warnings</span>
                <span className="text-[13px] text-[#7A8597]">in the {logs.length.toLocaleString()} lines received so far.</span>
              </div>
            )}
            {attention.groups.map((g: any) => {
              const err = g.level === 'error'; const svc = SVC[g.service];
              return (
                <button key={g.key} type="button" onClick={() => { setQuery(quote(g.message || g.line)); setMinLevel('debug'); setTab('stream'); }}
                  title="Show these lines in the stream"
                  className="w-full text-left px-4 py-3 border-b border-[#161C27] grid gap-x-4 items-start hover:bg-white/[0.03]"
                  style={{ gridTemplateColumns: '64px minmax(0,1fr) auto', boxShadow: `inset 3px 0 0 ${err ? '#FF6B6B' : '#FFB454'}` }}>
                  <span className="text-[11px] font-bold tracking-[0.8px] text-center py-1 rounded"
                    style={err ? { background: '#FF6B6B26', color: '#FFA3A3' } : { background: '#FFB45426', color: '#FFCB85' }}>{err ? 'ERROR' : 'WARN'}</span>
                  <span className="min-w-0 flex flex-col gap-1">
                    <span className="ops-mono text-[13px] leading-[19px] break-words line-clamp-3" style={{ color: err ? '#FFD6D6' : '#FFE4BD' }}>{g.message || g.line}</span>
                    <span className="flex flex-wrap gap-x-3 gap-y-0.5 items-center text-[12px] text-[#7A8597]">
                      <span className="font-semibold" style={{ color: svc?.color }}>{svc?.label || g.service}</span>
                      {g.source && <span className="ops-mono truncate max-w-[420px]">{g.source}</span>}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-1 text-right">
                    <span className="ops-mono text-[13px] text-[#C9D1DE] tabular-nums">{g.count > 1 && g.firstTime && g.firstTime !== g.lastTime ? `${g.firstTime} – ${g.lastTime}` : (g.lastTime || '—')}</span>
                    {g.count > 1 && <span className="ops-mono text-[12px] font-semibold tabular-nums px-1.5 rounded bg-[#1F2736] text-[#C9D1DE]">×{g.count}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="px-4 h-9 flex items-center gap-4 border-t border-[#1F2633] bg-[#10141D] text-[12px] text-[#7A8597] tabular-nums">
          <span>{matched.length.toLocaleString()} of {logs.length.toLocaleString()} lines match</span>
          {shown.length > MAX_ROWS && <span>showing the latest {MAX_ROWS}</span>}
          {paused && <span className="text-[#FFC97E]">paused</span>}
          <span className="flex-1" />
          <span style={{ color: counts.level.error ? '#FF9A9A' : undefined }}>{counts.level.error} errors</span>
          <span style={{ color: counts.level.warn ? '#FFC97E' : undefined }}>{counts.level.warn} warnings</span>
          <span>{counts.level.debug} debug</span>
        </div>
      </section>

      <style jsx global>{`
        .log-row { grid-template-columns: ${GRID}; }
        @media (min-width: 1024px) { .log-row { grid-template-columns: ${GRID_WIDE}; } }
      `}</style>
    </main>
  );
}

function shortSource(src: string) {
  // acp_modules.request_handlers:handle_request:49 → request_handlers:handle_request:49
  const [mod, ...rest] = src.split(':');
  return [mod.split('.').slice(-1)[0], ...rest].join(':');
}

function TabBtn({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="tab" aria-selected={on} onClick={onClick}
      className="h-12 px-3.5 inline-flex items-center gap-2 text-[14.5px] font-semibold border-b-2 -mb-px"
      style={on ? { borderColor: '#7C96FF', color: '#fff' } : { borderColor: 'transparent', color: '#8C97AA' }}>
      {children}
    </button>
  );
}

function ActionBtn({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} className="h-7 px-2.5 rounded-md border border-[#2A3242] text-[#C9D1DE] font-semibold hover:bg-[#1A2130] hover:text-white">{children}</button>;
}

function HttpLine({ p, terms }: { p: any; terms: string[] }) {
  const cls = statusClass(p.http.status) as keyof typeof STATUS_INK;
  return (
    <span>
      <span className="font-semibold mr-2 text-[#A7B0C0]">{p.http.method}</span>
      <span className="text-[#D6DCE6] mr-2"><Hl text={p.http.path} terms={terms} /></span>
      <span className="font-semibold px-1 rounded" style={{ color: STATUS_INK[cls], background: `${STATUS_INK[cls]}1A` }}>{p.http.status}</span>
    </span>
  );
}

function Toggle({ id, on, onChange, label }: { id: string; on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label htmlFor={id} className="h-10 px-3 inline-flex items-center gap-2 rounded-lg border border-[#262E3C] text-[12.5px] font-semibold cursor-pointer select-none"
      style={{ color: on ? '#E7ECF3' : '#8C97AA' }}>
      <input id={id} type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="sr-only peer" />
      <span aria-hidden className="relative w-[28px] h-[16px] rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[#7C96FF]" style={{ background: on ? '#4C6BFF' : '#2A3242' }}>
        <span className="absolute top-[2px] w-[12px] h-[12px] rounded-full bg-white transition-all" style={{ left: on ? 14 : 2 }} />
      </span>
      {label}
    </label>
  );
}
