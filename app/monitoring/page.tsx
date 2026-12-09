'use client';

/**
 * System Monitor (2026-11-19 재작성).
 *
 * 읽는 곳 둘:
 *   · 서비스 상태·로그 — logos_api /api/v1/monitoring/*  (정본 표 scripts/services.sh 를 읽어 준다)
 *   · 호출 수·소요·비용·호출 관계 — LogosPulse (판정은 Pulse 가 한다, 여기는 그린다)
 * 못 읽은 값은 '?' 로 그린다 — 0 이나 정상으로 그리지 않는다.
 * 판정 로직은 utils/monitorView.mjs (node utils/monitorView.test.mjs).
 */
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import * as d3 from 'd3';
import { opsFontClass } from '../opsFonts';
import {
  overall, pathView, offPath, fillHours, agentBars, serviceLine,
} from '@/utils/monitorView.mjs';
import { groupAttention } from '@/utils/logView.mjs';
import LogConsole, { type LogEntry } from '@/components/monitor/LogConsole';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8090';
const PULSE_API = process.env.NEXT_PUBLIC_PULSE_API || 'http://localhost:8095';

type Period = '24h' | '7d';

const INK = { ok: '#3DDBB4', warn: '#FFB454', blue: '#7C96FF', mute: '#A7B0C0', dim: '#7A8597', line: '#2C3546', card: '#151B27' };

async function getJson(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

export default function MonitoringPage() {
  const [services, setServices] = useState<any[] | null>(null);
  const [uptime, setUptime] = useState<string>('');
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [period, setPeriod] = useState<Period>('24h');
  const [pulse, setPulse] = useState<{ dashboard: any; trend: any; topology: any; costs: any } | null>(null);
  const [pulseDown, setPulseDown] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [streaming, setStreaming] = useState(false);
  const seqRef = useRef(0);

  // ── 서비스 상태 (5초) ──
  const fetchStatus = useCallback(async () => {
    try {
      const data = await getJson(`${API_URL}/api/v1/monitoring/services`);
      setServices(data.services || []);
      setUptime(String(data.uptime || '').replace(/ \d+s$/, ''));
      setCheckedAt(new Date());
    } catch { setServices(null); }
  }, []);
  useEffect(() => { fetchStatus(); const i = setInterval(fetchStatus, 5000); return () => clearInterval(i); }, [fetchStatus]);

  // ── Pulse 수치 (30초 + Pulse 가 보내는 갱신 신호) ──
  const fetchPulse = useCallback(async () => {
    try {
      const [dashboard, trend, topology, costs] = await Promise.all([
        getJson(`${PULSE_API}/api/v1/dashboard?period=${period}`),
        getJson(`${PULSE_API}/api/v1/trend?period=${period}`),
        getJson(`${PULSE_API}/api/v1/system/topology?period=${period}`),
        getJson(`${PULSE_API}/api/v1/costs?period=${period}`),
      ]);
      setPulse({ dashboard, trend, topology, costs });
      setPulseDown(false);
    } catch { setPulseDown(true); }
  }, [period]);
  useEffect(() => {
    fetchPulse();
    const i = setInterval(fetchPulse, 30000);
    let last = 0;
    let es: EventSource | null = null;
    try {
      es = new EventSource(`${PULSE_API}/api/v1/stream`);
      es.onmessage = () => { const t = Date.now(); if (t - last > 5000) { last = t; fetchPulse(); } };
    } catch { /* 신호가 없어도 30초 주기로 갱신된다 */ }
    return () => { clearInterval(i); es?.close(); };
  }, [fetchPulse]);

  // ── 로그 스트림 ──
  useEffect(() => {
    const es = new EventSource(`${API_URL}/api/v1/monitoring/logs/stream`);
    es.onopen = () => setStreaming(true);
    es.onerror = () => setStreaming(false);
    es.onmessage = (event) => {
      try {
        const entry = JSON.parse(event.data);
        seqRef.current += 1;
        const withSeq = { ...entry, seq: seqRef.current };
        setLogs((prev) => { const next = [...prev, withSeq]; return next.length > 1200 ? next.slice(-1000) : next; });
      } catch { /* heartbeat */ }
    };
    return () => es.close();
  }, []);

  const health = useMemo(() => overall(services), [services]);
  const agentCalls = useMemo(() => {
    if (!pulse) return null;
    return Object.fromEntries((pulse.dashboard?.agents || []).map((a: any) => [a.agent_id, a.total_calls]));
  }, [pulse]);
  const pv = useMemo(() => pathView(services, pulse?.topology || null, agentCalls), [services, pulse, agentCalls]);
  const others = useMemo(() => offPath(services), [services]);
  const hours = useMemo(() => fillHours(pulse?.trend ?? null, new Date(), period === '24h' ? 24 : 168), [pulse, period]);
  const bars = useMemo(() => agentBars(pulse?.dashboard?.agents || [], 7), [pulse]);
  const alert = useMemo(() => groupAttention(logs, 1), [logs]);
  const summary = pulse?.dashboard?.summary || null;

  const headline = health.state === 'ok' ? { ink: INK.ok, text: 'ALL SYSTEMS RESPONDING · 전체 정상' }
    : health.state === 'degraded' ? { ink: INK.warn, text: `${health.down.length} NOT RESPONDING · ${health.down.join(', ')}` }
      : { ink: INK.warn, text: 'STATUS UNKNOWN · logos_api is not answering' };

  return (
    <div className={`ops-root ${opsFontClass} min-h-screen bg-[#F3F4F7] text-[#0E1116]`}>
      <section aria-label="Status board" className="bg-[#0C0F16] text-white">
        <div className="max-w-[1280px] mx-auto px-8 pb-11 flex flex-col gap-7">

          <div className="py-[18px] flex flex-wrap gap-3 items-center justify-between border-b border-[#222938]">
            <nav aria-label="Breadcrumb" className="flex gap-2.5 items-center text-[15px]">
              <a href="/" className="text-[#A7B0C0] hover:text-white">LogosAI</a>
              <span className="text-[#5F6A7C]">/</span>
              <span className="font-semibold">System Monitor</span>
              <a href="/admin" className="ml-3 text-[13px] text-[#A7B0C0] hover:text-white underline underline-offset-4">Admin</a>
            </nav>
            <div className="flex flex-wrap gap-[22px] items-center ops-mono text-[13px] text-[#A7B0C0]">
              <span className="flex gap-2 items-center font-semibold" style={{ color: streaming ? INK.ok : INK.warn }}>
                <span className="w-[9px] h-[9px] rounded-full" style={{ background: streaming ? INK.ok : INK.warn }} />
                {streaming ? 'LIVE' : 'RECONNECTING'}
              </span>
              <span>checked {checkedAt ? checkedAt.toLocaleTimeString('en-GB') : '—'}</span>
              {uptime && <span>api up {uptime}</span>}
              <div className="flex border border-[#3A4354] rounded-md overflow-hidden" style={{ fontFamily: 'var(--ops-sans)' }}>
                {(['24h', '7d'] as Period[]).map((p) => (
                  <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)}
                    className={`h-11 px-3.5 text-sm ${period === p ? 'bg-white text-[#0C0F16] font-bold' : 'bg-[#0C0F16] text-[#C9D1DE] hover:bg-[#151A24]'}`}>{p}</button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-8 items-end justify-between">
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold tracking-[2px]" style={{ color: headline.ink }}>{headline.text}</span>
              <div className="flex flex-wrap gap-5 items-baseline">
                <span className="ops-mono text-[96px] font-medium leading-[0.95] tracking-[-4px]">
                  {health.state === 'unknown' ? '?' : health.up}<span className="text-[#5F6A7C]">/{health.state === 'unknown' ? '?' : health.total}</span>
                </span>
                <span className="text-2xl font-medium">services up</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-9 items-end">
              <Kpi value={summary ? summary.total_calls.toLocaleString() : '?'} label={`requests · ${period}`} />
              <Kpi value={summary ? <>{(summary.success_rate * 100).toFixed(1)}<Unit>%</Unit></> : '?'} label="success"
                warn={!!summary && summary.success_rate < 0.95} />
              <Kpi value={summary ? <>{(summary.avg_duration_ms / 1000).toFixed(1)}<Unit> s</Unit></> : '?'} label="avg duration" />
              <Kpi value={summary ? `$${summary.total_cost_usd.toFixed(2)}` : '?'}
                label={summary ? `${fmtTokens(summary.total_tokens)} tokens` : 'cost'} />
              <a href="#logs" className="px-[18px] py-3 rounded-lg flex gap-3 items-center no-underline"
                style={alert.errors ? { background: INK.warn, color: '#1B1204' } : { background: '#151A24', color: '#fff', border: '1px solid #3A4354' }}>
                <span className="ops-mono text-[40px] font-semibold leading-none">{alert.errors}</span>
                <span className="text-sm font-bold leading-tight">errors<br />in logs →</span>
              </a>
            </div>
          </div>

          {pulseDown && (
            <div role="alert" className="rounded-md px-4 py-3 text-[15px] font-semibold" style={{ background: INK.warn, color: '#1B1204' }}>
              LogosPulse ({PULSE_API}) is not answering. Call counts, durations and cost below are {pulse ? 'from the last successful read' : 'unknown'} — not zero.
            </div>
          )}

          <RequestPath pv={pv} period={period} summary={summary} costs={pulse?.costs || null} />

          <div className="flex flex-col gap-2.5">
            <span className="text-xs font-bold tracking-[2px] text-[#A7B0C0]">ALSO RUNNING · OUTSIDE THE REQUEST PATH</span>
            <div className="grid border-y border-[#2C3546]" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
              {others.length === 0 && <span className="py-3.5 text-[#A7B0C0]">{services ? 'none' : 'unknown'}</span>}
              {others.map((s: any) => (
                <div key={s.id} className="py-3.5 pr-4 flex gap-3 items-center">
                  <Dot status={s.status} />
                  <span className="text-[15px] leading-5 min-w-0">
                    <b className="block truncate">{s.id}</b>
                    <span className="ops-mono text-[13px]" style={{ color: s.status === 'running' ? INK.mute : INK.warn }}>{serviceLine(s)}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>

          <figure className="m-0 bg-[#131822] rounded-[10px] px-7 pt-6 pb-5 flex flex-col gap-[18px]">
            <HourlyBars hours={hours} period={period} />
          </figure>

          <div className="flex flex-wrap gap-5 items-stretch">
            <figure className="m-0 flex-[3_1_520px] min-w-0 bg-[#131822] rounded-[10px] px-7 pt-6 pb-5 flex flex-col gap-3.5">
              <DurationLine hours={hours} period={period} />
            </figure>
            <figure className="m-0 flex-[2_1_380px] min-w-0 bg-[#131822] rounded-[10px] px-7 py-6 flex flex-col gap-4">
              <figcaption className="flex flex-wrap gap-2.5 justify-between items-baseline">
                <span className="text-xl font-bold">Busiest agents</span>
                <span className="text-sm text-[#A7B0C0]">calls · success · {period}</span>
              </figcaption>
              {!pulse && <span className="text-[#A7B0C0]">{pulseDown ? 'unknown — Pulse is not answering' : 'loading…'}</span>}
              {pulse && bars.length === 0 && <span className="text-[#A7B0C0]">no agent calls in this period</span>}
              {bars.map((a: any) => (
                <div key={a.id} className="flex flex-col gap-[5px]">
                  <div className="flex gap-2.5 justify-between items-baseline">
                    <span className="text-[15px] font-medium min-w-0 truncate">{a.id}</span>
                    <span className="ops-mono text-sm whitespace-nowrap"><strong>{a.calls}</strong>{' '}
                      <span style={{ color: a.flag ? INK.warn : INK.mute }}>{a.rate}</span></span>
                  </div>
                  <div className="h-2 rounded-r" style={{ width: `${a.pct}%`, background: INK.blue }} />
                </div>
              ))}
            </figure>
          </div>
        </div>
      </section>

      <LogConsole logs={logs} streaming={streaming} onClear={() => setLogs([])} />

      <style jsx global>{`
        .ops-root { font-family: var(--ops-sans), system-ui, sans-serif; }
        .ops-root .ops-mono { font-family: var(--ops-mono), ui-monospace, monospace; }
      `}</style>
    </div>
  );
}

function fmtTokens(n: number) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(n);
}

function Unit({ children }: { children: React.ReactNode }) { return <span className="text-2xl">{children}</span>; }

function Kpi({ value, label, warn }: { value: React.ReactNode; label: string; warn?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="ops-mono text-[44px] font-medium leading-none tabular-nums" style={warn ? { color: INK.warn } : undefined}>{value}</span>
      <span className="text-sm text-[#A7B0C0]">{label}</span>
    </div>
  );
}

function Dot({ status }: { status: string }) {
  if (status === 'running') return <span className="flex-[0_0_10px] w-2.5 h-2.5 rounded-full" style={{ background: INK.ok }} />;
  if (status === 'stopped') return <span className="flex-[0_0_10px] w-2.5 h-2.5 rounded-sm" style={{ background: INK.warn }} />;
  return <span className="flex-[0_0_10px] w-2.5 h-2.5 rounded-full box-border" style={{ border: `2px solid ${INK.dim}` }} />;
}

// ── 요청 경로 ─────────────────────────────────────────────────────────────
const COL_X = [0, 340, 680, 1000];
const rowY = (row: number) => 100 + row * 76;   // 줄의 중심 y

function RequestPath({ pv, period, summary, costs }: { pv: any; period: string; summary: any; costs: any }) {
  const node = (id: string) => pv.nodes.find((n: any) => n.id === id);
  const models = (costs?.by_model || []).slice(0, 2);
  return (
    <div className="flex flex-col gap-[18px]">
      <div className="flex flex-wrap gap-x-6 gap-y-2.5 justify-between items-baseline">
        <span className="text-xl font-bold">Request path · 요청이 지나는 길</span>
        <div className="flex flex-wrap gap-5 items-center text-sm text-[#A7B0C0]">
          <span className="flex gap-2 items-center"><span className="w-7 h-0.5" style={{ background: INK.blue }} />calls traced in {period}</span>
          <span className="flex gap-2 items-center"><span className="w-7 h-0" style={{ borderTop: `2px dashed ${INK.dim}` }} />connected, no traced calls</span>
          <span className="flex gap-2 items-center"><span className="w-2.5 h-2.5 rounded-full" style={{ background: INK.ok }} />responding</span>
          <span className="flex gap-2 items-center"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: INK.warn }} />not responding</span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="relative" style={{ width: 1216, height: 400 }}>
          <svg aria-hidden="true" width="1216" height="400" className="absolute inset-0" fill="none">
            <defs>
              {(['blue', 'dim', 'warn'] as const).map((k) => (
                <marker key={k} id={`mon-arrow-${k}`} orient="auto" markerWidth="8" markerHeight="8" refX="7" refY="4">
                  <path d="M0 0 L8 4 L0 8 Z" fill={INK[k]} />
                </marker>
              ))}
            </defs>
            {pv.edges.map((e: any) => {
              const k = e.broken ? 'warn' : e.observed ? 'blue' : 'dim';
              const dash = !e.broken && !e.observed ? '6 6' : undefined;
              let d: string;
              if (e.via === 'top') d = 'M 450 56 V 28 H 1108 V 54';
              else {
                const from = COL_X[node(e.source).col] + 220;
                const to = COL_X[node(e.target).col] - 2;
                d = `M ${from} ${rowY(e.row)} H ${to}`;
              }
              return <path key={`${e.source}>${e.target}`} d={d} stroke={INK[k]} strokeWidth="2" strokeDasharray={dash}
                strokeLinejoin="round" markerEnd={`url(#mon-arrow-${k})`} />;
            })}
          </svg>

          {pv.edges.map((e: any) => {
            const text = e.source === 'logos_web' && !e.observed ? 'browser'
              : e.count === null ? '?' : e.via === 'top' ? `${e.count.toLocaleString()} planning calls` : e.count.toLocaleString();
            const style = e.via === 'top' ? { left: 700, top: 0, width: 180 }
              : { left: (COL_X[node(e.source).col] + 220 + COL_X[node(e.target).col]) / 2 - 40, top: rowY(e.row) - 28, width: 80 };
            return (
              <span key={`l-${e.source}>${e.target}`} role="img"
                aria-label={`${e.source} to ${e.target}: ${e.count === null ? 'not measured' : `${e.count} calls`}${e.broken ? ', path broken' : ''}`}
                className="absolute text-center ops-mono text-[13px] leading-4"
                style={{ ...style, color: e.broken ? INK.warn : e.observed ? '#fff' : INK.mute, fontWeight: e.observed ? 600 : 400 }}>{text}</span>
            );
          })}

          {pv.nodes.filter((n: any) => !n.hub && !n.external).map((n: any) => (
            <div key={n.id} className="absolute box-border px-4 py-2 flex items-center gap-3 rounded-lg"
              style={{ left: COL_X[n.col], top: rowY(n.row) - 32, width: 220, height: 64, background: INK.card,
                border: `1px solid ${n.status === 'stopped' ? INK.warn : INK.line}` }}>
              <Dot status={n.status} />
              <span className="text-base leading-[22px] min-w-0">
                <b className="block truncate">{n.id}</b>
                <span className="ops-mono text-[13px] block truncate" style={{ color: n.status === 'stopped' ? INK.warn : INK.mute }}>
                  {n.status === 'unknown' ? 'unknown' : serviceLine(n.service)}{n.id === 'forge' && n.status === 'running' && pv.measured && !pv.edges.find((e: any) => e.target === 'forge')?.observed ? ' · idle' : ''}
                </span>
              </span>
            </div>
          ))}

          {(() => { const n = node('logos_api'); return (
            <div className="absolute box-border p-5 flex items-start gap-3 rounded-lg"
              style={{ left: 340, top: 56, width: 220, height: 240, background: '#1B2540', border: `2px solid ${n.status === 'stopped' ? INK.warn : INK.blue}` }}>
              <span className="mt-2.5"><Dot status={n.status} /></span>
              <span className="text-[22px] leading-[30px]">
                <b>logos_api</b><br />
                <span className="ops-mono text-sm text-[#C9D1DE]">{n.status === 'unknown' ? 'unknown' : serviceLine(n.service)}</span><br />
                <span className="text-sm leading-5 text-[#C9D1DE] block mt-1">
                  Plans every request, then routes it. {summary ? `${summary.total_calls.toLocaleString()} requests in ${period}.` : ''}
                </span>
              </span>
            </div>
          ); })()}

          <div className="absolute box-border p-5 flex items-start rounded-lg"
            style={{ left: 1000, top: 56, width: 216, height: 240, background: INK.card, border: '1px dashed #5F6A7C' }}>
            <span className="text-xl leading-7 min-w-0">
              <b>Model provider</b><br />
              {models.length ? models.map((m: any) => (
                <span key={m.model} className="ops-mono text-sm text-[#C9D1DE] block truncate">{m.model}</span>
              )) : <span className="ops-mono text-sm text-[#C9D1DE]">{costs ? 'no model calls' : 'unknown'}</span>}
              <span className="text-sm leading-5 text-[#C9D1DE] block mt-1">
                External.{costs ? ` ${models.reduce((s: number, m: any) => s + m.calls, 0).toLocaleString()} calls, ${fmtTokens(costs.total_tokens)} tokens, $${costs.total_cost_usd.toFixed(2)} in ${period}.` : ''}
              </span>
            </span>
          </div>

          <div className="absolute box-border px-5 flex items-center gap-5 rounded-lg"
            style={{ left: 0, top: 340, width: 1216, height: 52, background: INK.card, border: `1px solid ${INK.line}` }}>
            {pv.observers.map((s: any) => (
              <span key={s.id} className="flex gap-2.5 items-center text-[15px]">
                <Dot status={s.status} /><b>{s.id}</b>
                <span className="ops-mono text-[13px]" style={{ color: s.status === 'stopped' ? INK.warn : INK.mute }}>{s.status === 'unknown' ? 'unknown' : serviceLine(s)}</span>
              </span>
            ))}
            <span className="text-[15px] text-[#C9D1DE]">· every service above reports its runs, model calls and events here</span>
          </div>

          {[['ENTRY', 0], ['ORCHESTRATION', 340], ['RUN · PLAN · BUILD', 680], ['MODEL', 1000]].map(([t, x]) => (
            <span key={t as string} className="absolute text-xs font-bold tracking-[2px] leading-4 text-[#A7B0C0]" style={{ left: x as number, top: 308 }}>{t}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── 그래프 (d3 로 척도·선을 계산하고 SVG 로 그린다) ──────────────────────────
const W = 1160;

function hourLabel(d: Date, period: string) {
  return period === '24h' ? String(d.getHours()).padStart(2, '0') : `${d.getMonth() + 1}/${d.getDate()}`;
}

function tickEvery(hours: any[], period: string) {
  return hours.map((h, i) => (period === '24h' ? (i % 3 === 0 || i === hours.length - 1) : h.at.getHours() === 0));
}

function HourlyBars({ hours, period }: { hours: any[] | null; period: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const H = 230; const top = 26; const bottom = 30;
  if (!hours) {
    return <><figcaption className="text-xl font-bold">Agent calls per hour</figcaption><p className="text-[#A7B0C0]">unknown — Pulse has not answered yet</p></>;
  }
  const max = d3.max(hours, (h) => h.calls) || 0;
  const x = d3.scaleBand<number>().domain(hours.map((_, i) => i)).range([0, W]).paddingInner(period === '24h' ? 0.35 : 0.2);
  const y = d3.scaleLinear().domain([0, Math.max(1, max)]).range([H - bottom, top]);
  const peak = hours.findIndex((h) => h.calls === max);
  const ticks = tickEvery(hours, period);
  const total = d3.sum(hours, (h) => h.calls);
  const shown = hover ?? null;
  return (
    <>
      <figcaption className="flex flex-wrap gap-2.5 justify-between items-baseline">
        <span className="text-xl font-bold">Agent calls per hour</span>
        <span className="text-sm text-[#A7B0C0] ops-mono">
          {shown !== null
            ? `${hours[shown].at.toLocaleString('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${hours[shown].calls} calls`
            : `${total.toLocaleString()} calls in ${period}${max ? ` · peak ${max} at ${period === '24h' ? '' : hourLabel(hours[peak].at, '7d') + ' '}${hourLabel(hours[peak].at, '24h')}:00` : ''}`}
        </span>
      </figcaption>
      <div className="overflow-x-auto">
        <svg role="img" viewBox={`0 0 ${W} ${H}`} className="block w-full min-w-[720px] h-auto"
          aria-label={`Agent calls per hour over the last ${period}. Total ${total}, peak ${max}.`}
          onMouseLeave={() => setHover(null)}>
          <line x1="0" x2={W} y1={H - bottom} y2={H - bottom} stroke="#3A4354" />
          {hours.map((h, i) => {
            const bx = x(i) || 0; const bw = x.bandwidth();
            const by = h.calls ? Math.min(y(h.calls), H - bottom - 3) : H - bottom - 2;
            return (
              <g key={i} onMouseEnter={() => setHover(i)}>
                <rect x={bx - (x.step() - bw) / 2} y={0} width={x.step()} height={H - bottom} fill="transparent" />
                <rect x={bx} y={by} width={bw} height={H - bottom - by} rx={Math.min(4, bw / 2)}
                  fill={!h.calls ? '#2A3140' : h.current ? '#FFFFFF' : hover === i ? '#A9B9FF' : INK.blue} />
                {(i === peak && max > 0 || (h.current && h.calls > 0)) && period === '24h' && (
                  <text x={bx + bw / 2} y={by - 7} textAnchor="middle" fill="#fff" fontSize="13" className="ops-mono">{h.calls}</text>
                )}
                {ticks[i] && (
                  <text x={bx + bw / 2} y={H - 9} textAnchor="middle" fill={INK.mute} fontSize="12" className="ops-mono">{hourLabel(h.at, period)}</text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </>
  );
}

function DurationLine({ hours, period }: { hours: any[] | null; period: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const H = 300; const top = 24; const bottom = 30; const left = 44;
  if (!hours) {
    return <><figcaption className="text-xl font-bold">Average duration</figcaption><p className="text-[#A7B0C0]">unknown — Pulse has not answered yet</p></>;
  }
  const pts = hours.map((h, i) => ({ i, ms: h.avgMs, calls: h.calls, at: h.at, current: h.current })).filter((p) => p.ms !== null);
  const WL = 720;
  const max = d3.max(pts, (p) => p.ms as number) || 1000;
  const x = d3.scaleLinear().domain([0, hours.length - 1]).range([left, WL - 12]);
  const y = d3.scaleLinear().domain([0, max]).nice(4).range([H - bottom, top]);
  const path = d3.line<any>().x((p) => x(p.i)).y((p) => y(p.ms))(pts) || '';
  const last = pts[pts.length - 1];
  const median = d3.median(pts.slice(0, -1), (p) => p.ms as number) || 0;
  const lastHigh = !!last && pts.length > 2 && (last.ms as number) > 2 * median;
  const shown = hover !== null ? pts.find((p) => p.i === hover) : null;
  const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  const ticks = tickEvery(hours, period);
  return (
    <>
      <figcaption className="flex flex-wrap gap-2.5 justify-between items-baseline">
        <span className="text-xl font-bold">Average duration</span>
        <span className="text-sm ops-mono font-semibold" style={{ color: !shown && lastHigh ? INK.warn : INK.mute }}>
          {shown ? `${hourLabel(shown.at, '24h')}:00 · ${sec(shown.ms as number)} · ${shown.calls} calls`
            : last ? `${sec(last.ms as number)} in the latest active hour · ${last.calls} calls` : 'no calls in this period'}
        </span>
      </figcaption>
      <svg role="img" viewBox={`0 0 ${WL} ${H}`} className="block w-full h-auto" onMouseLeave={() => setHover(null)}
        aria-label={`Average duration per hour over the last ${period}.${last ? ` Latest active hour ${sec(last.ms as number)}.` : ''}`}>
        {y.ticks(4).map((t) => (
          <g key={t}>
            <line x1={left} x2={WL} y1={y(t)} y2={y(t)} stroke={t === 0 ? '#3A4354' : '#222938'} />
            <text x={left - 8} y={y(t) + 4} textAnchor="end" fill={INK.mute} fontSize="12" className="ops-mono">{t / 1000} s</text>
          </g>
        ))}
        <path d={path} fill="none" stroke={INK.blue} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {pts.map((p) => {
          const isLast = p === last;
          return (
            <g key={p.i} onMouseEnter={() => setHover(p.i)}>
              <circle cx={x(p.i)} cy={y(p.ms as number)} r="14" fill="transparent" />
              <circle cx={x(p.i)} cy={y(p.ms as number)} r={isLast ? 7 : hover === p.i ? 6 : 4}
                fill={isLast && lastHigh ? INK.warn : isLast ? '#fff' : INK.blue} stroke="#131822" strokeWidth="2" />
            </g>
          );
        })}
        {hours.map((h, i) => ticks[i] && (period === '7d' || i % 6 === 0 || i === hours.length - 1) && (
          <text key={i} x={x(i)} y={H - 9} textAnchor="middle" fill={INK.mute} fontSize="12" className="ops-mono">{hourLabel(h.at, period)}</text>
        ))}
      </svg>
    </>
  );
}
