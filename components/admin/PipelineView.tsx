'use client';

/**
 * /admin → Pipeline 섹션.
 *
 * 원천은 ACP(:8888) 하나뿐이다 — `/api/pipeline/history`(초기 적재) +
 * `/api/pipeline/events`(SSE 실시간). 판정 로직은 전부
 * `utils/pipelineEvents.mjs` 에 있고 node 테스트로 고정돼 있다.
 * 여기(TSX)는 **표시와 연결 수명 관리**만 한다.
 *
 * 설계 규칙 (app/admin/tokens.css 규약을 그대로 따른다):
 *   · 색은 상태에만. 정상까지 색칠하면 어긋난 곳이 묻힌다.
 *   · 색 단독으로 정보를 전달하지 않는다 — 언제나 라벨을 동반한다.
 *   · 모름 ≠ 0. 잴 수 없는 값은 '—' 로 두고 회색으로 뺀다.
 *   · 본문 하한 12.5px. 11px 는 대문자 마이크로 라벨 전용.
 *
 * 관측의 한계를 화면에 명시한다 (숨기면 오독을 부른다):
 *   1. **단일 경로(`/stream`)는 완료 이벤트가 없다** → 그 실행에는 '성공' 이라 쓰지 않는다.
 *      2026-08-03 부터 **멀티 경로(`/stream/multi`)** 는 `run_completed` 를 내보내므로
 *      그 실행만은 성공/실패를 그대로 읽는다 (추측하지 않는다).
 *   2. 이력은 서버 메모리 링버퍼 **200개** 상한 — 그 이전은 존재하지 않는다.
 *   3. 알 수 없는 이벤트 타입이 와도 깨지지 않는다 — 중립 노드 + 원본 type 라벨.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  groupRuns, summarizeRuns, describeEvent, mergeEvents,
  formatDuration, formatClock, relativeTime, connectionSummary,
  metaFor, RUN_STATUS_META,
} from '@/utils/pipelineEvents.mjs';
import { chainRunEvents } from '@/utils/pipelineFlow.mjs';
import PipelineFlow from './PipelineFlow';

// ── 타입 (판정은 .mjs, 여기선 표시에 필요한 형태만 선언) ──
export interface PipelineEvent {
  type: string;
  data: Record<string, unknown>;
  timestamp: number;
}

interface RunEventDesc {
  type: string; icon: string; label: string; tone: Tone;
  headline: string; details: { label: string; value: string }[];
}

interface Run {
  id: string;
  sessionId: string | null;
  orphan: boolean;
  handoff: boolean;
  query: string | null;
  queryTruncated: boolean;
  requestedAgent: string | null;
  events: PipelineEvent[];
  startedAt: number | null;
  endedAt: number | null;
  observedMs: number | null;
  types: string[];
  status: keyof typeof RUN_STATUS_META;
  healing: boolean;
  agents: string[];
}

type Tone = 'ok' | 'warn' | 'crit' | 'info' | 'forge' | 'mute';
type Phase = 'connecting' | 'live' | 'reconnecting' | 'polling' | 'offline';

/** 의미(tone) → 토큰 클래스. 판정과 스타일의 경계선. */
const BADGE_CLASS: Record<Tone, string> = {
  ok: 'is-good', warn: 'is-warn', crit: 'is-crit',
  info: 'is-info', forge: 'is-info', mute: 'is-mute',
};
const INK_VAR: Record<Tone, string> = {
  ok: 'var(--a-good-ink)', warn: 'var(--a-warn-ink)', crit: 'var(--a-crit-ink)',
  info: 'var(--a-info-ink)', forge: 'var(--a-note-ink)', mute: 'var(--a-ink-mute)',
};

const HISTORY_LIMIT_NOTE = 'ACP 이력 버퍼 상한 200개';
/** 재연결 대기 (지수 백오프, 상한 15초). */
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];
/** SSE 시도 횟수 상한 — 넘으면 이력 주기 조회로 갈아탄다. */
const SSE_GIVEUP_AFTER = 3;
/** 폴백 폴링 주기. */
const POLL_MS = 4000;

/**
 * 2026-08-03 — 브라우저에서만 SSE 가 500 이던 원인은 **해소됐다**(acp_server 96c2de7).
 * `_handle_pipeline_sse` 가 `Access-Control-Allow-Origin` 을 직접 넣고 `cors.add` 가
 * 또 넣어 aiohttp_cors 가 assert 에서 터지던 이중 헤더 문제였다. curl 은 Origin 이
 * 없어 200 이라 오래 눈에 띄지 않았다.
 * 이 문구는 **그 뒤에도 폴백으로 떨어질 때** 어디부터 의심할지 남겨 둔 것이다.
 */
const SSE_FAILURE_HINT =
  'Origin 헤더 이중 CORS 로 인한 500 은 2026-08-03 서버 수정으로 해소됐습니다. '
  + '그럼에도 붙지 않는다면 ACP 프로세스 기동 시각(구 코드 서빙)·프록시·방화벽 순으로 확인하십시오 — '
  + '`curl -H "Origin: http://localhost:8010" -o /dev/null -w "%{http_code}" localhost:8888/api/pipeline/events` 가 200 이어야 합니다.';

// ══════════════════════════════════════════════════════════════
// 작은 표시 조각
// ══════════════════════════════════════════════════════════════

function Tile({ label, value, unknown, hint }: {
  label: string; value: string; unknown?: boolean; hint?: string;
}) {
  return (
    <div className="a-card" style={{ padding: 'var(--a-s3) var(--a-s4)' }} title={hint}>
      <p className="a-label" style={{ marginBottom: 2 }}>{label}</p>
      <p className={`a-hero${unknown ? ' is-unknown' : ''}`} style={{ fontSize: 20 }}>{value}</p>
    </div>
  );
}

/** 이벤트 한 줄 — 요약을 앞에 두고 원본 JSON 은 접어둔다. */
function EventRow({ evt }: { evt: PipelineEvent }) {
  const d = describeEvent(evt) as RunEventDesc;
  const ink = INK_VAR[d.tone] ?? INK_VAR.mute;
  return (
    <li style={{ padding: 'var(--a-s2) 0', borderTop: '1px solid var(--a-line-soft)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--a-s2)', flexWrap: 'wrap' }}>
        <span className="a-num" style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', minWidth: 62 }}>
          {formatClock(evt.timestamp)}
        </span>
        <span style={{ fontSize: 'var(--a-t-body)', color: ink, fontWeight: 600, whiteSpace: 'nowrap' }}>
          <span aria-hidden style={{ marginRight: 4 }}>{d.icon}</span>{d.label}
        </span>
        {d.headline && (
          <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink)', wordBreak: 'break-word' }}>
            {d.headline}
          </span>
        )}
      </div>
      {d.details.length > 0 && (
        <div style={{ display: 'flex', gap: 'var(--a-s3)', flexWrap: 'wrap', marginTop: 2, paddingLeft: 70 }}>
          {d.details.map((f) => (
            <span key={f.label} style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>
              <span className="a-label" style={{ marginRight: 4 }}>{f.label}</span>
              <span className="a-num">{f.value}</span>
            </span>
          ))}
        </div>
      )}
      <details style={{ marginTop: 4, paddingLeft: 70 }}>
        <summary style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', cursor: 'pointer', listStyle: 'none' }}>
          원본 JSON
        </summary>
        <pre style={{
          margin: '4px 0 0', padding: 'var(--a-s2)', background: 'var(--a-raised)',
          borderRadius: 'var(--a-radius-sm)', fontSize: 'var(--a-t-micro)',
          color: 'var(--a-ink-dim)', overflowX: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all',
        }}>{JSON.stringify(evt, null, 2)}</pre>
      </details>
    </li>
  );
}

/** 실행 1건 — 접힌 상태에서 "언제·무엇을·누가·얼마나·어떻게 끝났나"가 다 보여야 한다. */
function RunCard({ run, nowMs, expanded, onToggle, flowEvents, chainedCalls }: {
  run: Run; nowMs: number; expanded: boolean; onToggle: () => void;
  /** 흐름도에 실을 이벤트 — 워크플로 머리라면 핸드오프 후속까지 이어 붙인 것 */
  flowEvents: PipelineEvent[]; chainedCalls: number;
}) {
  const meta = RUN_STATUS_META[run.status] ?? RUN_STATUS_META.partial;
  const title = run.orphan
    ? '(질의 기록 없음 — 이력 버퍼에서 앞부분이 밀려난 실행)'
    : run.handoff
      ? '이전 단계 결과를 이어받은 후속 호출'
      : (run.query || '(질의 본문 없음)');

  return (
    <div
      className="a-card"
      style={{
        padding: 'var(--a-s3) var(--a-s4)',
        borderLeft: run.status === 'routed' || run.status === 'partial'
          ? '1px solid var(--a-line)'
          : `2px solid ${INK_VAR[meta.tone as Tone]}`,
        marginLeft: run.handoff ? 20 : 0,
      }}
    >
      <button
        onClick={onToggle}
        aria-expanded={expanded}
        style={{
          all: 'unset', cursor: 'pointer', display: 'block', width: '100%',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--a-s2)', flexWrap: 'wrap' }}>
          <span className={`a-badge ${BADGE_CLASS[meta.tone as Tone]}`} title={meta.hint}>{meta.label}</span>
          {run.handoff && <span className="a-badge is-mute" title="다단계 워크플로의 후속 ACP 호출">핸드오프</span>}
          <span className="a-num" style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>
            {formatClock(run.startedAt ?? NaN)} · {relativeTime(run.startedAt, nowMs)}
          </span>
          <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 'var(--a-s2)' }}>
            <span className="a-label">구간</span>
            <span
              className="a-num"
              style={{
                fontSize: 'var(--a-t-body)',
                color: run.observedMs === null ? 'var(--a-ink-mute)' : 'var(--a-ink)',
              }}
              title={run.observedMs === null ? '이벤트가 1개뿐이라 구간을 잴 수 없다' : '첫 이벤트 ~ 마지막 이벤트'}
            >
              {formatDuration(run.observedMs)}
            </span>
            <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>
              {expanded ? '▾' : '▸'}
            </span>
          </span>
        </div>

        <p style={{
          margin: '6px 0 0', fontSize: 'var(--a-t-base)',
          color: run.orphan || run.handoff ? 'var(--a-ink-dim)' : 'var(--a-ink)',
          fontStyle: run.orphan || run.handoff ? 'italic' : 'normal',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>
          {title}{run.queryTruncated && !run.handoff ? '…' : ''}
        </p>

        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--a-s2)', flexWrap: 'wrap', marginTop: 6 }}>
          {run.agents.map((a) => (
            <span key={a} style={{
              fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-dim)',
              background: 'var(--a-raised)', borderRadius: 'var(--a-radius-sm)', padding: '1px 6px',
            }}>{a}</span>
          ))}
          <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
            {run.types.map((tp, i) => {
              const m = metaFor(tp);
              return (
                <span key={tp} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {i > 0 && <span style={{ color: 'var(--a-ink-mute)', fontSize: 'var(--a-t-micro)' }}>→</span>}
                  <span
                    title={`${m.label} — ${m.desc}`}
                    style={{ fontSize: 'var(--a-t-body)', color: INK_VAR[m.tone as Tone] }}
                  >
                    <span aria-hidden>{m.icon}</span>
                    <span style={{ marginLeft: 3, fontSize: 'var(--a-t-micro)' }}>{m.label}</span>
                  </span>
                </span>
              );
            })}
          </span>
        </div>
      </button>

      {expanded && (
        <>
          {/* 그림 먼저 (흐름), 그 다음 표(원문) — 같은 사실의 두 표현 */}
          <div style={{ marginTop: 'var(--a-s3)' }}>
            <PipelineFlow events={flowEvents} nowMs={nowMs} chainedCalls={chainedCalls} />
          </div>
          <ul style={{ listStyle: 'none', margin: 'var(--a-s3) 0 0', padding: 0 }}>
            {run.events.map((e, i) => <EventRow key={`${e.type}-${e.timestamp}-${i}`} evt={e} />)}
          </ul>
        </>
      )}
    </div>
  );
}

/** 실시간이 죽었으면 그 사실과 **원인**을 화면에 적는다. 숨기면 원인을 다시 찾게 된다. */
function TransportNotice() {
  return (
    <div className="a-card" style={{
      padding: 'var(--a-s3) var(--a-s4)',
      borderColor: 'color-mix(in srgb, var(--a-warn-mark) 40%, var(--a-line))',
    }}>
      <p style={{ margin: 0, fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)', fontWeight: 600 }}>
        실시간 구독(SSE)이 붙지 않아 {POLL_MS / 1000}초 주기 조회로 대체했습니다
      </p>
      <p style={{ margin: '4px 0 0', fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', lineHeight: 1.6 }}>
        {SSE_FAILURE_HINT}
      </p>
      <p style={{ margin: '4px 0 0', fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', lineHeight: 1.6 }}>
        이력 조회는 계속되므로 화면은 채워집니다 — 다만 <strong>새 이벤트가 최대 {POLL_MS / 1000}초 늦게</strong> 보입니다.
      </p>
    </div>
  );
}

/** 빈 화면을 백지로 두지 않는다 — 무엇을 하면 채워지는지까지 말한다. */
function EmptyState({ phase, error, onRetry }: {
  phase: Phase; error: string | null; onRetry: () => void;
}) {
  const connected = phase === 'live' || phase === 'polling';
  return (
    <div className="a-card" style={{ padding: 'var(--a-s6)', textAlign: 'center' }}>
      <p style={{ fontSize: 'var(--a-t-lg)', color: 'var(--a-ink)', margin: 0 }}>
        {connected ? '아직 처리된 요청이 없습니다' : 'ACP 서버에 연결하지 못했습니다'}
      </p>
      <div style={{
        marginTop: 'var(--a-s3)', fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)',
        lineHeight: 1.7, textAlign: 'left', display: 'inline-block', maxWidth: 560,
      }}>
        {connected ? (
          <>
            <p style={{ margin: 0 }}>
              {phase === 'polling'
                ? 'ACP 이력은 읽고 있습니다. 채워지려면 요청이 ACP 를 지나가야 합니다.'
                : '실시간 구독은 붙어 있습니다. 채워지려면 요청이 ACP 를 지나가야 합니다.'}
            </p>
            <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
              <li>채팅(<code>/</code>)에서 질의를 보내면 몇 초 안에 여기 나타납니다.</li>
              <li>단일 경로(<code>/stream</code>)와 멀티 경로(<code>/stream/multi</code>) 모두 이벤트를 내보냅니다.
                  멀티 경로만 <code>run_completed</code>(성공/실패)까지 알려줍니다.</li>
              <li>{HISTORY_LIMIT_NOTE} — 서버가 재기동되면 이력은 비워집니다.</li>
            </ul>
          </>
        ) : (
          <>
            <p style={{ margin: 0 }}>
              이 화면의 유일한 원천은 ACP(:8888)입니다. 지금은 그 원천을 읽지 못하고 있어
              <strong> 이벤트가 0건이라는 뜻이 아니라 알 수 없다</strong>는 뜻입니다.
            </p>
            <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
              <li><code>acp_server/scripts/stop.sh</code> → <code>start.sh</code> 로 재기동</li>
              <li><code>curl -s localhost:8888/api/pipeline/history</code> 로 직접 확인</li>
            </ul>
            {error && (
              <p style={{ margin: '8px 0 0', fontFamily: 'monospace', fontSize: 'var(--a-t-micro)', color: 'var(--a-crit-ink)' }}>
                {error}
              </p>
            )}
          </>
        )}
      </div>
      <div style={{ marginTop: 'var(--a-s4)' }}>
        <button onClick={onRetry} className="a-label" style={{
          cursor: 'pointer', background: 'var(--a-raised)', border: '1px solid var(--a-line)',
          borderRadius: 'var(--a-radius-sm)', padding: '5px 12px', color: 'var(--a-ink-dim)',
        }}>다시 확인</button>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// 본체
// ══════════════════════════════════════════════════════════════

export default function PipelineView({ acpUrl, active }: { acpUrl: string; active: boolean }) {
  const [events, setEvents] = useState<PipelineEvent[]>([]);
  const [phase, setPhase] = useState<Phase>('connecting');
  const [retries, setRetries] = useState(0);
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [reloadKey, setReloadKey] = useState(0);

  const esRef = useRef<EventSource | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryRef = useRef(0);

  /** 이력 재조회 — 최초 적재 + 재연결 직후 공백 메우기에 모두 쓴다. */
  const loadHistory = useCallback(async () => {
    try {
      const res = await fetch(`${acpUrl}/api/pipeline/history`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error('예상과 다른 응답 형태');
      setEvents((prev) => mergeEvents(prev, data) as PipelineEvent[]);
      setError(null);
      return true;
    } catch (e) {
      setError(`이력 조회 실패 — ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }, [acpUrl]);

  // ── SSE 수명 관리: 끊기면 조용히 죽지 않고 백오프로 다시 붙는다 ──
  useEffect(() => {
    if (!active) return;
    let disposed = false;

    const clearTimer = () => { if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; } };

    const connect = () => {
      if (disposed) return;
      loadHistory();

      const es = new EventSource(`${acpUrl}/api/pipeline/events`);
      esRef.current = es;

      const onUp = () => {
        if (disposed) return;
        setPhase('live');
        setError(null);
        retryRef.current = 0;
        setRetries(0);
      };
      es.onopen = onUp;
      es.addEventListener('connected', onUp);

      es.addEventListener('pipeline', (e: MessageEvent) => {
        if (disposed) return;
        try {
          const evt = JSON.parse(e.data) as PipelineEvent;
          setEvents((prev) => mergeEvents(prev, [evt]) as PipelineEvent[]);
          setLastEventAt(typeof evt.timestamp === 'number' ? evt.timestamp : Date.now() / 1000);
          setPhase('live');
        } catch {
          // 파싱 실패는 삼키되 화면에는 남긴다 — 조용한 실패를 만들지 않는다.
          setError('수신한 이벤트를 해석하지 못했습니다 (JSON 형식 오류)');
        }
      });

      es.onerror = () => {
        if (disposed) return;
        // readyState CONNECTING → 브라우저가 스스로 재시도 중.
        // CLOSED → 치명적(500/404/CORS 등). 우리가 백오프로 다시 붙는다.
        if (es.readyState === EventSource.CLOSED) {
          es.close();
          esRef.current = null;
          retryRef.current += 1;
          setRetries(retryRef.current);
          clearTimer();
          if (retryRef.current >= SSE_GIVEUP_AFTER) {
            // 실시간을 못 붙였다고 화면까지 죽이지 않는다 — 이력 조회로 버틴다.
            startPolling();
          } else {
            setPhase('reconnecting');
            timerRef.current = setTimeout(connect, BACKOFF_MS[Math.min(retryRef.current - 1, BACKOFF_MS.length - 1)]);
          }
        } else {
          setPhase('reconnecting');
        }
      };
    };

    /** SSE 가 끝내 안 붙을 때의 폴백 — 이력을 주기적으로 다시 읽는다. */
    const startPolling = () => {
      if (disposed) return;
      setPhase('polling');
      const tick = async () => {
        if (disposed) return;
        // 폴링 성공을 "이벤트 수신"으로 적지 않는다 — 새 이벤트가 없어도 조회는 성공한다.
        await loadHistory();
        if (!disposed) { clearTimer(); timerRef.current = setTimeout(tick, POLL_MS); }
      };
      tick();
    };

    setPhase('connecting');
    connect();

    return () => {
      disposed = true;
      clearTimer();
      if (esRef.current) { esRef.current.close(); esRef.current = null; }
      setPhase('connecting');
    };
  }, [active, acpUrl, loadHistory, reloadKey]);

  // 상대 시각("12초 전")이 굳지 않도록. 화면이 열려 있을 때만 돈다.
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);

  const runsAsc = useMemo(() => groupRuns(events) as Run[], [events]);
  const summary = useMemo(() => summarizeRuns(runsAsc), [runsAsc]);
  /**
   * 표시는 최신순. 다만 흐름도에 실을 이벤트는 **오름차순 인덱스**로 이어 붙인다 —
   * 다단계 워크플로는 ACP 호출이 여러 번이라 run 이 쪼개져 있는데, 사람이 보고
   * 싶은 건 "한 요청이 어떻게 흘렀나" 하나이기 때문이다.
   * 후속(handoff) run 자체를 펼쳤을 때는 그 호출만 보여준다 — 뒤를 또 이어 붙이면
   * 어디서부터의 흐름인지 알 수 없게 된다.
   */
  const runs = useMemo(() => runsAsc.map((run, i) => {
    const chain = run.handoff
      ? { events: run.events, chained: 0 }
      : (chainRunEvents(runsAsc, i) as { events: PipelineEvent[]; chained: number });
    return { run, flowEvents: chain.events, chainedCalls: chain.chained };
  }).reverse(), [runsAsc]);
  const conn = connectionSummary({ phase, lastEventAt, retries, nowMs, pollMs: phase === 'polling' ? POLL_MS : 0 });

  const toggle = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--a-s4)' }}>
      {/* ── 연결 상태 · 조작 ── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--a-s3)', flexWrap: 'wrap' }}>
        <span className={`a-badge ${BADGE_CLASS[conn.tone as Tone]}`}>{conn.label}</span>
        <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>{conn.detail}</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 'var(--a-s2)' }}>
          <button
            onClick={() => { retryRef.current = 0; setRetries(0); setReloadKey((k) => k + 1); }}
            className="a-label"
            style={{
              cursor: 'pointer', background: 'var(--a-raised)', border: '1px solid var(--a-line)',
              borderRadius: 'var(--a-radius-sm)', padding: '4px 10px', color: 'var(--a-ink-dim)',
            }}
          >다시 연결</button>
          <button
            onClick={() => { setEvents([]); setExpanded(new Set()); }}
            className="a-label"
            title="화면에서만 지운다 — 서버 이력은 그대로다"
            style={{
              cursor: 'pointer', background: 'transparent', border: '1px solid var(--a-line)',
              borderRadius: 'var(--a-radius-sm)', padding: '4px 10px', color: 'var(--a-ink-mute)',
            }}
          >화면 비우기</button>
        </span>
      </div>

      {/* ── 요약 ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 'var(--a-s3)' }}>
        <Tile label="처리 건수" value={String(summary.total)} hint={`ACP 단일 에이전트 호출 기준 · ${HISTORY_LIMIT_NOTE}`} />
        <Tile label="실패" value={String(summary.failed)} hint="복구 기록 없이 실패로 끝난 건" />
        <Tile label="자가복구" value={String(summary.healed)} hint="실패 후 FORGE 가 새 에이전트를 만들어 처리한 건" />
        <Tile
          label="소요 중앙값"
          value={formatDuration(summary.medianMs)}
          unknown={summary.medianMs === null}
          hint="첫 이벤트~마지막 이벤트 구간의 중앙값. ACP 는 완료 이벤트가 없어 실제 응답 시간과 다르다"
        />
        <Tile
          label="마지막 처리"
          value={summary.lastAt ? relativeTime(summary.lastAt, nowMs) : '—'}
          unknown={!summary.lastAt}
        />
      </div>

      {phase === 'polling' && <TransportNotice />}

      {/* ── 관측 한계 고지: 숨기면 오독을 부른다 ── */}
      <p style={{
        margin: 0, fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', lineHeight: 1.6,
      }}>
        1건 = ACP 요청 1회(<code>run_id</code> 기준). 다단계 워크플로의 후속 호출은
        <span className="a-badge is-mute" style={{ margin: '0 4px' }}>핸드오프</span>로 표시되며, 실행을 펼치면
        하나의 흐름도로 이어 붙여 보여줍니다.
        멀티 경로는 <code>run_completed</code> 로 성공/실패를 알려주지만,
        단일 경로(<code>/stream</code>)는 완료 이벤트가 없어 <strong>정상 경로</strong>까지만 주장합니다 —
        응답 품질·비용은 LogosPulse 를 보십시오.
      </p>

      {/* ── 실행 목록 ── */}
      {runs.length === 0 ? (
        <EmptyState
          phase={phase}
          error={error}
          onRetry={() => { retryRef.current = 0; setRetries(0); setReloadKey((k) => k + 1); }}
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--a-s2)' }}>
          {error && (
            <p style={{ margin: 0, fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)' }}>⚠ {error}</p>
          )}
          {runs.map(({ run, flowEvents, chainedCalls }) => (
            <RunCard
              key={run.id}
              run={run}
              nowMs={nowMs}
              expanded={expanded.has(run.id)}
              onToggle={() => toggle(run.id)}
              flowEvents={flowEvents}
              chainedCalls={chainedCalls}
            />
          ))}
        </div>
      )}
    </div>
  );
}
