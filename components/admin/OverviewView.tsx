'use client';

/**
 * /admin → Overview 섹션.
 *
 * 판정은 전부 `utils/overviewInsights.mjs` + `utils/adminSources.mjs` 에 있고
 * node 테스트로 고정돼 있다. 여기(TSX)는 **표시**만 한다.
 *
 * ── 왜 다시 만들었나 (2026-08-03) ────────────────────────────
 *
 * 이전 화면의 문제는 취향이 아니라 구조였다:
 *
 *  1. 차트가 상수를 그리고 있었다.
 *     "Agent Performance" 는 막대 색 = 성공률이었는데 실측 57개 중 56개가
 *     정확히 1.0 이다. 전부 같은 초록. 그리고 막대 길이 = 호출 수는 바로 위
 *     KPI 에 숫자로 이미 있었다. 잉크만 쓰고 정보는 더하지 않았다.
 *     → 실제로 4자릿수 차이가 나는 축(지연: 2ms~85초)으로 갈아끼우고,
 *       운영자의 세 질문(느린가/실패하는가/안 쓰이는가)을 렌즈로 나눴다.
 *
 *  2. 위계가 없었다. 카드 6개가 같은 크기로 늘어서 "무엇부터 볼지"를
 *     매번 사람이 정해야 했다. → 가장 심각한 사실 하나를 헤드라인으로 올린다.
 *
 *  3. 성공률 100% 도넛이 실패를 지우고 있었다. 2슬라이스 도넛이 100/0 이면
 *     그냥 원이다. 게다가 요약 성공률 1.0 은 403/405 의 반올림이라
 *     content_formatter_agent 의 실패 2건이 화면에서 사라져 있었다.
 *     → 도넛을 없애고 요약↔실측 모순을 문장으로 드러낸다.
 *
 *  4. 8px·9px 텍스트가 화면 절반이었다. → tokens.css 스케일(본문 하한 12.5px).
 *
 * ── 왜 또 바꿨나 (2026-08-18): 조밀한 계기판으로 ────────────
 *
 * 진단은 취향이 아니라 구조였다. 전 판(2026-08-03)은 정직해졌지만 **평평했다**:
 *
 *  1. 섹션 9개가 전부 같은 무게의 `.a-card` 로 전폭 세로 스택 → 위계가 오직
 *     "순서"였다. 답 하나 보려고 스크롤해야 했다.
 *  2. `repeat(auto-fit, minmax(...))` 5곳 → **창 폭이 구도를 결정**했다.
 *     "KPI 4"가 4열/3열/2열로 흩어져 의도한 구도가 매번 깨졌다.
 *  3. KPI 가 두 줄(핵심 4 + 보조 4)로 나뉘어 숫자 8개가 세로를 크게 먹고
 *     정작 진단(렌즈·드리프트)이 화면 밖으로 밀렸다.
 *  4. 타입 스케일이 눌려 화면 대부분이 12.5~14px 한 덩어리였다.
 *  5. 카드 안 설명 문단이 상시 노출 → 계기판이 아니라 문서처럼 읽혔다.
 *
 * → 4개 Zone 으로 재배치한다. 색은 그대로 절제하고, **위계를 크기·여백·배치**로
 *   만든다 (색을 더 쓰지 않는다).
 *
 *     Zone A  상태 스트립 — 한 줄. 정상이면 조용하다. 이상이면 그 줄이 커지고
 *             아래로 상세(죽은 원천 / 응답 없는 서비스 / critical)가 펼쳐진다.
 *     Zone B  KPI 4타일 한 줄 — 타일마다 자기 스파크라인 (전엔 화면에 1개뿐)
 *     Zone C  진단 2열 — 왼쪽 에이전트 렌즈, 오른쪽 드리프트
 *     Zone D  참조(자산·토폴로지·관측 공백·시스템) — 기본 접힘
 *
 * 무엇을 접고 무엇을 접지 않는가 — 기준은 하나다:
 *   **경보는 접지 않는다.** 죽은 판정 원천·응답 없는 서비스·critical 드리프트·
 *   실패는 항상 보인다. 접는 것은 배경 설명(ⓘ)과 참조 자료(Zone D)뿐이다.
 *
 * 설계 규칙 (app/admin/tokens.css 규약):
 *   · 색은 상태에만. 정상까지 색칠하면 어긋난 곳이 묻힌다.
 *   · 색 단독으로 정보를 전달하지 않는다 — 언제나 라벨을 동반한다.
 *   · 모름 ≠ 0. 잴 수 없는 값은 '—' 로 두고 회색으로 뺀다.
 *   · 축은 하나. 렌즈를 바꾸면 축이 바뀌지, 축이 겹치지 않는다.
 *   · 열 수는 breakpoint 로 고정. 창 폭이 구도를 임의로 바꾸지 않는다.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  normalizeAgentRows, summarizeCosts, selectTrend, reconcileSuccess, attributionGap,
  buildLatencyView, buildFailureView, buildIdleView, pickDefaultLens, leadFinding,
  classifyServiceHealth, LENSES, LATENCY_BANDS,
  formatMs, formatCost, formatCompact, elapsedLabel, sparkline, freshnessLabel,
  describeDriftItem, describeDriftGroup,
  buildStatusStrip,
  buildSubsystemCells, buildTaskList, buildTaskFootnote,
  buildStatusLine, buildScaleMetrics, buildBackdrop,
} from '@/utils/overviewInsights.mjs';

// ── 타입 (판정은 .mjs, 여기선 표시에 필요한 형태만) ──
type Tone = 'ok' | 'warn' | 'crit' | 'info' | 'mute' | 'unknown';

interface SourceState { status: string; data: unknown; error: string | null }
interface AgentInfo { agent_id: string; name: string; type: string; description: string; status?: string }
interface ServerInfo { version: string; uptime: string; num_agents: number; auto_agent_selection: boolean }
interface Execution {
  period: string | null; totalCalls: number | null; successRatePct: number | null;
  avgDurationMs: number | null; totalTokens: number | null; totalCostUsd: number | null;
  activeAgents: number | null;
}
/**
 * 드리프트 항목. `cause` 이후 필드는 ACP 로드 보고(load_report_contract.md)를
 * Pulse 가 붙여 보낸 것이다 — **아직 안 올 수 있으므로 전부 선택 필드**다.
 * 없으면 화면이 "ACP 가 이유를 보고하지 않음"이라고 말한다 (모름 ≠ 없음).
 */
interface DriftItem {
  id: string; detail: string;
  cause?: string; reason?: string;
  evidence?: {
    expected_class?: string | null; actual_classes?: string[];
    file_path?: string | null; status?: string | null;
  } | null;
  remedy?: string;
}
/** describeDriftItem 의 출력 — 판정은 .mjs, 여기선 표시 형태만 */
interface DriftItemView {
  id: string; detail: string | null;
  cause: string; rawCause: string | null; causeLabel: string; tone: Tone;
  reason: string | null; reasonRedundant: boolean;
  evidence: {
    kind: 'class' | 'lifecycle';
    expected: string | null; actual: string[]; filePath: string | null; status: string | null;
    expectedLabel: string | null; actualLabel: string | null; actualUnknown: boolean;
    comparison: string | null; statement: string | null; empty: boolean;
  } | null;
  evidenceNote: string | null;
  remedy: string | null; remedyNote: string | null;
  filePath: string | null; filePathNote: string | null;
  unreported: boolean; note: string | null;
}
interface DriftGroup {
  id: string; label: string; service: string; severity: string; certain: boolean;
  count: number; shown: number; truncated: boolean; explanation?: string;
  items: DriftItem[];
}
interface TopologyService {
  id: string; label: string; port: number | null;
  live: boolean | null; observed: boolean | null; declared: boolean;
  spanCount: number | null; spanNames: string[];
}
/**
 * 서비스 상태 판정 (topology_contract.md).
 * `state` 4종 · `lastSpanAt` · `restartCmd` · `supervised` 는 Pulse 가 붙여 보내고,
 * 문장(`title`/`what`/`action`/`supervision`)은 overviewInsights 의 순수 함수가 만든다.
 */
interface ServiceHealthRow extends TopologyService {
  state: 'up' | 'stopped' | 'never_started' | 'unknown';
  stateFromSource: boolean;
  lastSpanAt: string | null; restartCmd: string | null; supervised: boolean;
  tone: Tone; badge: string; title: string; what: string;
  action: string | null; supervision: string | null;
  lastSeen: string | null; outage: string | null;
}
interface ServiceHealth {
  services: ServiceHealthRow[]; ported: ServiceHealthRow[];
  portedCount: number; upCount: number; uncheckedCount: number;
  down: ServiceHealthRow[]; allUp: boolean; summary: string; derivedStateCount: number;
}
interface AssetSource {
  id: string; label: string; origin: string; kind: string;
  count: number | null; available: boolean; error: string | null;
}
interface Discrepancy {
  id: string; label: string; delta: number; certain: boolean;
  a: { source: string; count: number }; b: { source: string; count: number };
}
interface DriftSummary {
  groups: DriftGroup[]; totalCount: number; criticalCount: number;
  unavailableSources: { id?: string; error?: string }[]; period: string | null;
}
interface LensRow {
  id: string; name: string | null; calls: number | null; avgMs: number | null;
  errors: number | null; tokens: number | null; costUsd: number | null;
  lastCalled: string | null; value: number; band: { id: string; tone: Tone; label: string; hint?: string };
}
interface LensView {
  id: string; rows: LensRow[]; max: number | null; hiddenCount: number;
  severity: number; empty: { title: string; detail: string } | null;
  unmeasuredCount?: number; neverCalledCount?: number;
  neverCalled?: string[]; neverCalledTruncated?: boolean;
}

/** buildStatusStrip 의 출력 — 판정은 .mjs, 여기선 표시 형태만 */
interface StripChip { id: string; label: string; value: string; tone: Tone; detail: string }
interface StripAnomaly {
  id: string; tone: Tone; label: string; detail: string;
  evidence?: string | null; service?: ServiceHealthRow;
}
interface StatusStrip {
  chips: StripChip[]; tone: Tone; quiet: boolean;
  anomalies: StripAnomaly[]; basis: string | null;
}

/** buildSubsystemCells 의 출력 — 판정은 .mjs, 여기선 표시 형태만 */
interface SubsystemCell {
  id: string; label: string; order: number;
  state: string; stateLabel: string; tone: Tone; unknown: boolean;
  value: string; unit: string | null; reading: string | null;
  scope: string | null; cumulative: boolean; scopeBadge: string | null;
  source: string | null; reason: string | null; rawState: string | null;
}
interface SubsystemView {
  sourceReadable: boolean; period: string | null; since: string | null;
  cells: SubsystemCell[]; unknownCount: number; cumulativeCount: number;
  cumulativeNote: string; unavailable: { source: string | null; reason: string | null }[];
}
interface TaskRow {
  id: string; index: string; severity: string; severityLabel: string; tone: Tone;
  kind: string; value: string; subject: string; reading: string;
  scope: string | null; cumulative: boolean; scopeBadge: string | null; source: string | null;
}
interface TaskView {
  tasks: TaskRow[]; count: number | null; quiet: boolean;
  sourceReadable: boolean; sourceCount: number | null;
  emptyTitle: string; emptyDetail: string;
}
interface ScaleMetric {
  id: string; label: string; value: string; unit: string | null; sub: string; unknown: boolean;
}
interface BackdropItem { id: string; label: string; detail: string; tone: Tone; unknown: boolean }
interface StatusLine { tone: Tone; label: string; detail: string; eventsReadable: boolean }

/** 기간 컨트롤 — 라벨과 Pulse 파라미터를 한 곳에만 둔다 */
const PERIODS: { id: string; label: string }[] = [
  { id: '7d', label: '7일' },
  { id: '24h', label: '24시간' },
  { id: '30d', label: '30일' },
];

export interface OverviewViewProps {
  period: string;
  /** 기간을 바꾸면 page.tsx 가 Pulse 원천 전부를 다시 읽는다 */
  onPeriodChange?: (period: string) => void;
  /** 마지막 수집 시각(ms). null = 아직 한 번도 읽지 않음 */
  updatedAt?: number | null;
  pulseUiUrl: string;
  deadSources: { name: string; src: SourceState }[];
  dashboardSrc: SourceState;
  driftSrc: SourceState;
  assetsSrc: SourceState;
  topologySrc: SourceState;
  /** GET /api/v1/system/subsystems — 8칸 + 손봐야 할 것 (subsystems_contract.md) */
  subsystemsSrc: SourceState;
  /** GET /api/v1/events/stats — 배경의 런타임 이벤트 */
  eventsSrc: SourceState;
  execution: Execution | null;
  drift: DriftSummary | null;
  assetSources: AssetSource[] | null;
  discrepancies: Discrepancy[] | null;
  topology: TopologyService[] | null;
  // 가동 서비스 수는 prop 으로 받지 않는다 — 세는 일과 상태 판정이 두 벌이 되면
  // 두 숫자가 갈린다. topologySrc 원문에서 classifyServiceHealth 하나로 만든다.
  agents: AgentInfo[];
  serverInfo: ServerInfo | null;
  acpReachable: boolean | null;
}

// ══════════════════════════════════════════════════════════════
// 의미(tone) → 토큰. 판정과 스타일의 경계선.
// ══════════════════════════════════════════════════════════════

const INK: Record<Tone, string> = {
  ok: 'var(--a-good-ink)', warn: 'var(--a-warn-ink)', crit: 'var(--a-crit-ink)',
  info: 'var(--a-info-ink)', mute: 'var(--a-ink-dim)', unknown: 'var(--a-warn-ink)',
};
const MARK: Record<Tone, string> = {
  ok: 'var(--a-good-mark)', warn: 'var(--a-warn-mark)', crit: 'var(--a-crit-mark)',
  info: 'var(--a-info-mark)', mute: 'var(--a-raised)', unknown: 'var(--a-warn-mark)',
};
/** 헤드라인 접두어 — 색만으로 심각도를 말하지 않기 위한 텍스트 라벨 */
const TONE_LABEL: Record<Tone, string> = {
  ok: '정상', warn: '주의', crit: '조치 필요', info: '참고', mute: '—', unknown: '판정 불가',
};

// ══════════════════════════════════════════════════════════════
// 작은 표시 조각
// ══════════════════════════════════════════════════════════════

/**
 * 판정 원천을 읽을 수 없을 때의 자리 표시.
 * 🎯 0 이나 "이상 없음" 으로 렌더하면 장애를 정상으로 오독하게 된다.
 */
function Unavailable({ what, error, compact }: { what: string; error?: string | null; compact?: boolean }) {
  if (compact) {
    return (
      <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)' }} title={error || undefined}>
        &#x26a0; {what} 판정 원천 없음
      </span>
    );
  }
  return (
    <div style={{
      borderRadius: 'var(--a-radius-sm)', border: '1px solid var(--a-warn-mark)',
      background: 'color-mix(in srgb, var(--a-warn-mark) 8%, transparent)',
      padding: 'var(--a-s4)', textAlign: 'center',
    }}>
      <p style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-warn-ink)', fontWeight: 600 }}>
        &#x26a0; {what} 판정 원천을 읽을 수 없습니다
      </p>
      <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 'var(--a-s1)' }}>
        LogosPulse(:8095) 응답 없음 — 이 값이 <strong style={{ color: 'var(--a-ink)' }}>0 이라는 뜻이 아니라</strong> 알 수 없다는 뜻입니다
      </p>
      {error && (
        <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 'var(--a-s1)', fontFamily: 'ui-monospace, monospace' }}>
          {error}
        </p>
      )}
    </div>
  );
}

/** 카드 제목 + 우측 출처. 출처를 빼면 어느 장부의 말인지 알 수 없다. */
function CardHead({ title, source, children }: { title: string; source?: string; children?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 'var(--a-s3)', marginBottom: 'var(--a-s3)' }}>
      <h3 className="a-label" style={{ fontSize: 'var(--a-t-micro)' }}>{title}</h3>
      {children}
      {source && <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', fontFamily: 'ui-monospace, monospace' }}>{source}</span>}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// 드리프트 항목 상세 — 이름만 보여주던 자리
//
// 🎯 왜 (2026-08-17)
//   "등록됐지만 부를 수 없는 에이전트 4개" 를 클릭해도 아무 일이 없었고
//   이름만 보였다. 왜 못 부르는지·무엇을 고칠지·코드가 어디 있는지가 없으니
//   읽어도 할 일이 생기지 않았다. 판정(cause/evidence/remedy)은 Pulse 가
//   보내고 여기서는 네 칸으로 옮겨 놓기만 한다.
//
// 🎯 빈 패널 금지
//   모르는 칸은 비워두지 않고 "보고되지 않았다"고 적는다. 아무것도 없으면
//   사람은 "문제 없음"으로 읽는다.
// ══════════════════════════════════════════════════════════════

const MONO: React.CSSProperties = { fontFamily: 'ui-monospace, monospace', wordBreak: 'break-all' };

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{
      display: 'grid', gridTemplateColumns: 'minmax(56px, 76px) 1fr',
      gap: 'var(--a-s2)', alignItems: 'baseline', padding: '3px 0',
    }}>
      <span className="a-label">{label}</span>
      <div style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', lineHeight: 1.55, minWidth: 0 }}>
        {children}
      </div>
    </div>
  );
}

/** 보고되지 않은 칸 — 비워두는 대신 그렇게 적는다 */
function Unreported({ text }: { text: string }) {
  return <span style={{ color: 'var(--a-ink-mute)' }}>{text}</span>;
}

function DriftItemDetail({ v, panelId }: { v: DriftItemView; panelId: string }) {
  return (
    <div id={panelId} role="region" aria-label={`${v.id} 상세`} style={{
      marginTop: 'var(--a-s2)', padding: 'var(--a-s3)',
      borderRadius: 'var(--a-radius-sm)', background: 'var(--a-panel)',
      borderLeft: `2px solid ${INK[v.tone]}`,
    }}>
      <p className="a-num" style={{ ...MONO, fontSize: 'var(--a-t-body)', color: 'var(--a-ink)', marginBottom: 'var(--a-s2)' }}>
        {v.id}{v.detail ? <span style={{ color: 'var(--a-ink-mute)', fontFamily: 'inherit' }}> · {v.detail}</span> : null}
      </p>

      <DetailRow label="원인">
        <span style={{ color: INK[v.tone], fontWeight: 600 }}>{v.causeLabel}</span>
        {v.rawCause && (
          <span style={{ ...MONO, color: 'var(--a-ink-mute)' }}> (보고된 값 <code>{v.rawCause}</code> — 계약 밖 철자)</span>
        )}
        {/* 라벨이 이미 한 말이면 되풀이하지 않는다 — 라이브에서 한 줄에 두 번 찍혔다 */}
        {v.reason && !v.reasonRedundant && (
          <p style={{ ...MONO, color: 'var(--a-ink-mute)', marginTop: 2 }}>{v.reason}</p>
        )}
      </DetailRow>

      <DetailRow label="근거">
        {v.evidence ? (
          v.evidence.kind === 'lifecycle' ? (
            // 로드를 시도조차 하지 않았다 — 클래스 대조를 보여주면 없는 검사를 있었던 것처럼 만든다
            <p>{v.evidence.statement}</p>
          ) : (
          <>
            {v.evidence.comparison && (
              <p>
                기대 <code style={{ ...MONO, color: 'var(--a-ink)' }}>{v.evidence.expectedLabel}</code>
                {' '}&harr;{' '}
                실제 <code style={{ ...MONO, color: v.evidence.actualUnknown ? 'var(--a-ink-mute)' : 'var(--a-ink)' }}>{v.evidence.actualLabel}</code>
              </p>
            )}
            {v.evidence.actualUnknown && (
              // `[]` 는 "클래스가 없다"가 아니다 — 확인 못 한 것을 사실로 만들지 않는다
              <p style={{ color: 'var(--a-ink-mute)' }}>실제 클래스를 확인하지 못했습니다 — 없다는 뜻이 아닙니다</p>
            )}
            {v.evidence.status && (
              <p>레지스트리 상태 <code style={{ ...MONO, color: 'var(--a-ink)' }}>{v.evidence.status}</code></p>
            )}
          </>
          )
        ) : (
          <span style={{ color: 'var(--a-warn-ink)' }}>&#x26a0; {v.evidenceNote}</span>
        )}
      </DetailRow>

      <DetailRow label="조치">
        {v.remedy ? <span style={{ color: 'var(--a-ink)' }}>{v.remedy}</span> : <Unreported text={v.remedyNote ?? ''} />}
      </DetailRow>

      <DetailRow label="코드 위치">
        {v.filePath
          ? <code style={{ ...MONO, color: 'var(--a-ink)' }}>{v.filePath}</code>
          : <Unreported text={v.filePathNote ?? ''} />}
      </DetailRow>
    </div>
  );
}

/**
 * ⓘ 토글 — 배경 설명은 지우지 않되 상시 노출하지도 않는다.
 * 상시 노출된 설명 문단이 계기판을 문서로 만들고 있었다.
 * 🎯 경보성 문구에는 쓰지 않는다. 접히면 안 보이고, 안 보이면 없는 것이다.
 */
function Info({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="a-info" aria-expanded={open} aria-label={label}
        onClick={() => setOpen((v) => !v)}>i</button>
      {open && (
        <p style={{
          width: '100%', fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)',
          lineHeight: 1.55, marginTop: 'var(--a-s2)',
        }}>{children}</p>
      )}
    </>
  );
}

/**
 * 상태칩 — 점 + 라벨. **색 단독으로 말하지 않는다.**
 * (시안의 `.chip` 과 같은 규격: 11px · 600 · 점 5px)
 */
function StateChip({ tone, children, title }: { tone: Tone; children: React.ReactNode; title?: string }) {
  return (
    <span className="a-tag" style={{ color: INK[tone] }} title={title}>{children}</span>
  );
}

/**
 * 누적 배지 — 이 값은 기간 선택과 무관하다.
 *
 * 🎯 8개 원천 중 셋(decisions·test_runs·learning)은 기간 파라미터가 없다.
 *    상단에 "7일"이라 써두고 그대로 놓으면 24시간으로 바꿔도 그 셋은 안 변한다.
 *    표시를 지우면 화면이 거짓말한다.
 */
function ScopeBadge({ label, note }: { label: string | null; note: string }) {
  if (!label) return null;
  return <span className="a-scope" title={note}>{label}</span>;
}

// ══════════════════════════════════════════════════════════════
// 렌즈 차트 — 가로 막대. 축은 하나.
//
// 왜 SVG 가 아니라 CSS 인가: 행마다 라벨·막대·수치·메타 4열이고
// 라벨 길이가 제각각이다. SVG 로 조립하면 폭을 상수로 박아야 하고
// (예전 코드는 left margin 180px 고정이었다) 좁은 화면에서 겹친다.
// ══════════════════════════════════════════════════════════════

function LensChart({ view, unit, refValue, refLabel }: {
  view: LensView; unit: (v: number) => string;
  refValue?: number | null; refLabel?: string;
}) {
  if (view.empty) {
    return (
      <div style={{
        padding: 'var(--a-s6) var(--a-s4)', textAlign: 'center',
        border: '1px dashed var(--a-line)', borderRadius: 'var(--a-radius-sm)',
      }}>
        <p style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)', fontWeight: 600 }}>{view.empty.title}</p>
        {/* 🎯 빈 상태를 백지로 두지 않는다. "무엇을 근거로 비어 있는지"가 정보다. */}
        <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 'var(--a-s2)', maxWidth: 520, marginInline: 'auto', lineHeight: 1.5 }}>
          {view.empty.detail}
        </p>
      </div>
    );
  }

  const max = view.max ?? 1;
  const refPct = refValue != null && max > 0 ? Math.min(100, (refValue / max) * 100) : null;

  return (
    <div>
      <div style={{ position: 'relative' }}>
        {/* 참조선 — 그리드는 뒤로. 값보다 눈에 띄면 안 된다 */}
        {refPct !== null && (
          <div aria-hidden style={{
            position: 'absolute', top: 0, bottom: 18,
            left: `calc(var(--lens-label) + var(--a-s3) + (100% - var(--lens-label) - var(--lens-value) - var(--a-s3) * 2) * ${refPct / 100})`,
            width: 1, background: 'var(--a-line)', zIndex: 0,
          }} />
        )}

        {view.rows.map((r) => {
          const pct = max > 0 ? Math.max(1.5, (r.value / max) * 100) : 0;
          const tone = r.band.tone;
          return (
            <div key={r.id} className="a-row" style={{
              gridTemplateColumns: 'var(--lens-label) 1fr var(--lens-value)',
              position: 'relative', zIndex: 1,
            }}>
              {/* 라벨 — 잘리더라도 title 로 전문을 남긴다 */}
              <span title={r.name ? `${r.id} · ${r.name}` : r.id} style={{
                fontSize: 'var(--a-t-body)', color: 'var(--a-ink)',
                fontFamily: 'ui-monospace, monospace',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>{r.id}</span>

              {/* 막대 — 얇게. 색은 warn/crit 에만, 정상은 무채색 */}
              <div className="a-bar" style={{ height: 8 }}>
                <i style={{ width: `${pct}%`, background: MARK[tone] }} />
              </div>

              {/* 수치 + 근거. 색만으로 말하지 않도록 밴드 라벨을 병기한다 */}
              <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                <span className="a-num" style={{
                  fontSize: 'var(--a-t-body)', fontWeight: 650,
                  color: tone === 'mute' ? 'var(--a-ink)' : INK[tone],
                }}>{unit(r.value)}</span>
                <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', marginLeft: 6 }}>
                  {/* 호출 수는 축을 하나 더 만들지 않고 숫자로만 둔다 */}
                  {r.calls != null ? `${r.calls}회` : '—'}
                </span>
              </span>
            </div>
          );
        })}
      </div>

      {/* 축 눈금 — 막대 아래 한 줄. 눈금이 없으면 길이는 비율일 뿐 값이 아니다 */}
      <div style={{
        display: 'grid', gridTemplateColumns: 'var(--lens-label) 1fr var(--lens-value)',
        gap: 'var(--a-s3)', padding: '0 var(--a-s3)', marginTop: 2,
      }}>
        <span />
        <span style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>
          <span>0</span>
          {refPct !== null && refLabel && <span style={{ marginLeft: 'auto', marginRight: `${100 - refPct}%` }}>{refLabel}</span>}
          <span>{unit(max)}</span>
        </span>
        <span />
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// 본체
// ══════════════════════════════════════════════════════════════

export default function OverviewView(p: OverviewViewProps) {
  const {
    period, onPeriodChange, updatedAt, pulseUiUrl, deadSources,
    dashboardSrc, driftSrc, assetsSrc, topologySrc, subsystemsSrc, eventsSrc,
    execution, drift, assetSources, discrepancies, topology,
    agents, serverInfo, acpReachable,
  } = p;

  // 30초마다 갱신되는 데이터라 now 를 매 렌더 고정할 필요는 없다.
  // 다만 SSR/CSR 간 시각 차로 hydration 이 어긋나지 않도록 dashboardSrc 를 키로 묶는다.
  const nowMs = useMemo(() => Date.now(), [dashboardSrc]);

  const rows = useMemo(() => normalizeAgentRows(dashboardSrc) as LensRow[] | null, [dashboardSrc]);
  const costs = useMemo(() => summarizeCosts(dashboardSrc), [dashboardSrc]);
  const trend = useMemo(() => selectTrend(dashboardSrc), [dashboardSrc]);
  const recon = useMemo(() => reconcileSuccess(execution, rows), [execution, rows]);
  const gap = useMemo(() => attributionGap(rows, costs, execution), [rows, costs, execution]);

  const views = useMemo(() => ({
    latency: buildLatencyView(rows) as LensView | null,
    failure: buildFailureView(rows, execution) as LensView | null,
    idle: buildIdleView(rows, agents, nowMs) as LensView | null,
  }), [rows, execution, agents, nowMs]);

  // 기본 렌즈는 **문제가 있는 쪽**. 매번 같은 화면으로 열리면 탭을 안 바꾼다.
  const [lensOverride, setLensOverride] = useState<string | null>(null);

  // 드리프트 항목 펼침 — 한 번에 하나. `${group}::${item}` 키.
  const [openDrift, setOpenDrift] = useState<string | null>(null);
  const autoLens = useMemo(() => pickDefaultLens(views), [views]);
  const lens = lensOverride ?? autoLens;

  // 서비스 상태 — 원문(topologySrc)에서 직접 읽는다.
  // deriveServices 는 계약의 신규 4필드(state/last_span_at/restart_cmd/supervised)를
  // 떨어뜨리기 때문에 그 출력으로는 "언제부터·무엇을 하면 되는지"를 만들 수 없다.
  const health = useMemo(
    () => classifyServiceHealth(topologySrc, nowMs) as ServiceHealth | null,
    [topologySrc, nowMs],
  );

  const lead = useMemo(() => leadFinding({
    deadSources, topology, serviceHealth: health, drift, execution, rows, recon, gap,
  }) as { tone: Tone; title: string; detail: string; evidence: string | null },
  [deadSources, topology, health, drift, execution, rows, recon, gap]);

  // ── Zone A/B 조립 (판정은 .mjs, 여기선 표시만) ──
  const strip = useMemo(() => buildStatusStrip({
    serviceHealth: health, drift, deadSources, execution, recon,
  }) as StatusStrip, [health, drift, deadSources, execution, recon]);

  // ── 서브시스템 8칸 · 손봐야 할 것 · 규모 · 배경 (판정은 .mjs) ──
  //
  // 🎯 8칸은 원천이 죽어도 사라지지 않는다 — 전부 '모름'으로 선다.
  //    빈 화면은 "이상 없음"으로 오독된다 (FORGE 를 5일 18시간 놓쳤던 방식).
  const subsystems = useMemo(
    () => buildSubsystemCells(subsystemsSrc) as SubsystemView, [subsystemsSrc],
  );
  const taskView = useMemo(() => buildTaskList(subsystemsSrc) as TaskView, [subsystemsSrc]);
  // 목록에 **없는 것** — 미계측·의도된 은퇴. 안 적으면 짧은 목록이 "이게 전부"로 읽힌다.
  const taskNotes = useMemo(
    () => buildTaskFootnote({ latencyView: views.latency, drift }) as string[],
    [views.latency, drift],
  );
  const statusLine = useMemo(() => buildStatusLine({
    serviceHealth: health, agentCount: acpReachable === false ? null : agents.length,
    events: eventsSrc, eventPeriod: period,
  }) as StatusLine, [health, agents.length, acpReachable, eventsSrc, period]);
  const scale = useMemo(
    () => buildScaleMetrics({ execution, costs, gap, trend }) as ScaleMetric[],
    [execution, costs, gap, trend],
  );
  const backdrop = useMemo(
    () => buildBackdrop({ events: eventsSrc, drift, eventPeriod: period }) as BackdropItem[],
    [eventsSrc, drift, period],
  );

  // 갱신 시각 — "언제 본 화면인가". 10초마다만 다시 센다(초 단위 리렌더는 낭비).
  const [nowTick, setNowTick] = useState<number | null>(null);
  useEffect(() => {
    setNowTick(Date.now());
    const t = setInterval(() => setNowTick(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);
  const freshness = updatedAt && nowTick ? (freshnessLabel(nowTick - updatedAt) as string | null) : null;

  const spark = useMemo(() => sparkline(trend, 200, 44, 'calls'), [trend]);
  const view = views[lens as keyof typeof views];

  // Zone A 가 이미 전용 블록으로 그리는 이상은 목록에서 되풀이하지 않는다
  const otherAnomalies = strip.anomalies.filter(
    (a) => !a.id.startsWith('service:') && a.id !== 'sources',
  );

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', gap: 'var(--a-s3)',
      // 렌즈 차트가 2열의 왼쪽 칸에 들어가므로 라벨/수치 칸을 좁힌다.
      // 막대 규격(8px·단일 축·밴드 라벨·눈금·참조선)은 그대로다.
      ['--lens-label' as string]: '150px', ['--lens-value' as string]: '108px',
    }}>

      {/* ══════════════════════════════════════════════════════════
          ① 머리 — 이름 · 기간 · 갱신 시각
          ══════════════════════════════════════════════════════════ */}
      <header style={{
        display: 'flex', alignItems: 'center', gap: 'var(--a-s6)',
        paddingBottom: 'var(--a-s4)', borderBottom: '1px solid var(--a-line)',
      }}>
        <h1 style={{ fontSize: 'var(--a-t-sm)', fontWeight: 620, letterSpacing: '.01em', color: 'var(--a-ink)' }}>
          운영 개요
        </h1>

        {/* 기간 — 바꾸면 Pulse 원천 전부를 다시 읽는다.
            ⚠️ 다만 `누적` 배지가 붙은 값은 이 선택과 무관하다 (기간 파라미터가 없는 원천) */}
        <div className="a-seg" style={{ marginLeft: 'auto' }} role="group" aria-label="기간 선택">
          {PERIODS.map((pd) => (
            <button key={pd.id} type="button" className={`a-num${pd.id === period ? ' is-on' : ''}`}
              aria-pressed={pd.id === period}
              onClick={() => onPeriodChange?.(pd.id)}>{pd.label}</button>
          ))}
        </div>

        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 7,
          fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)',
        }}>
          <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden>
            <circle cx="6" cy="6" r="4.6" stroke="currentColor" strokeWidth="1.2" />
            <path d="M6 3.6V6l1.7 1.1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
          {/* 모르면 지어내지 않는다 — 아직 한 번도 못 읽었으면 그렇게 적는다 */}
          {freshness ?? '갱신 시각 모름'}
        </span>
      </header>

      {/* ══════════════════════════════════════════════════════════
          ② 상태 — 한 줄.

          정상이면 이 줄이 전부다. 이상이 있으면 아래로 상세가 펼쳐진다.
          🎯 여기 있는 것은 **하나도 접지 않는다** — 죽은 판정 원천·응답 없는
          서비스·critical 은 접히는 순간 없는 것이 된다.
          ══════════════════════════════════════════════════════════ */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--a-s3)', flexWrap: 'wrap', paddingTop: 'var(--a-s3)' }}
        aria-label="시스템 상태 요약">
        <span aria-hidden style={{
          width: 6, height: 6, borderRadius: '50%', display: 'block', flex: 'none',
          background: statusLine.tone === 'ok' ? 'var(--a-good-mark)' : MARK[statusLine.tone],
        }} />
        {/* 색 단독으로 말하지 않는다 — 상태 이름을 항상 병기한다 */}
        <span style={{
          fontSize: 'var(--a-t-body)', fontWeight: 600,
          color: statusLine.tone === 'ok' ? 'var(--a-good-ink)' : INK[statusLine.tone],
        }}>
          {statusLine.tone !== 'ok' && `${TONE_LABEL[statusLine.tone]} · `}{statusLine.label}
        </span>
        <span className="a-num" style={{
          fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', fontFamily: 'ui-monospace, monospace',
        }}>{statusLine.detail}</span>
        {strip.basis && (
          <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>{strip.basis}</span>
        )}
      </div>

      {/* ── Zone A 확장 — 이상이 있을 때만. 접히지 않는다 ── */}
      {!strip.quiet && (
        <section className="a-card" style={{
          borderColor: MARK[strip.tone === 'ok' ? 'mute' : strip.tone],
          background: `color-mix(in srgb, ${MARK[strip.tone === 'ok' ? 'mute' : strip.tone]} 7%, var(--a-panel))`,
          display: 'flex', flexDirection: 'column', gap: 'var(--a-s3)',
        }}>
          {/* 가장 심각한 사실 하나를 문장으로. 나머지는 아래에 전부 나열된다 */}
          <div>
            <h2 style={{
              fontSize: 'var(--a-t-lg)', fontWeight: 650, letterSpacing: '-.01em',
              color: 'var(--a-ink)', lineHeight: 1.3,
            }}>{lead.title}</h2>
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 4, lineHeight: 1.5, maxWidth: 780 }}>
              {lead.detail}
            </p>
            {lead.evidence && (
              <p style={{
                fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 4,
                fontFamily: 'ui-monospace, monospace', wordBreak: 'break-all',
              }}>{lead.evidence}</p>
            )}
          </div>

          {/* 판정 원천 경고 — Pulse 를 못 읽는데 화면이 조용하면
              빈 숫자를 "이상 없음"으로 오독한다 */}
          {deadSources.length > 0 && (
            <div style={{
              borderRadius: 'var(--a-radius-sm)', border: '1px solid var(--a-warn-mark)',
              background: 'color-mix(in srgb, var(--a-warn-mark) 7%, transparent)',
              padding: 'var(--a-s3)',
            }}>
              <p style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-warn-ink)' }}>
                &#x26a0; 판정 원천(LogosPulse :8095) {deadSources.length}개를 읽을 수 없습니다 —{' '}
                <span style={{ fontFamily: 'ui-monospace, monospace' }}>{deadSources.map((d) => d.name).join(', ')}</span>
              </p>
              <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 4 }}>
                해당 영역은 <span style={{ color: 'var(--a-ink)' }}>모름</span>으로 표시됩니다. 0 이나 &quot;이상 없음&quot;이 아닙니다.
                {deadSources[0].src.error && (
                  <span style={{ color: 'var(--a-ink-mute)', fontFamily: 'ui-monospace, monospace', marginLeft: 8 }}>{deadSources[0].src.error}</span>
                )}
              </p>
            </div>
          )}

          {/* 응답 없는 서비스 — 이름 · 언제부터 · 무엇을 하면 되는가

              🎯 왜 이 블록이 있나 (2026-08-17)
                FORGE(:8030)가 멈춘 뒤 5일 18시간 아무도 몰랐다. 화면에는
                `4/5` 와 "일부 응답 없음" 뿐이었다 — 어느 서비스인지·언제
                부터인지·무엇을 하면 되는지가 없어 읽어도 할 일이 안 생겼다.
              다운이 여러 개면 전부 나열한다. 하나로 뭉개면 두 번째가 안 보인다. */}
          {health && health.down.length > 0 && (
            <div>
              <CardHead title="응답 없는 서비스" source="pulse · topology" />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--a-s2)' }}>
                {health.down.map((svc) => (
                  <div key={svc.id} style={{
                    padding: 'var(--a-s3)', borderRadius: 'var(--a-radius-sm)', background: 'var(--a-raised)',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--a-s2)', flexWrap: 'wrap' }}>
                      {/* 색 단독으로 말하지 않는다. '정지'와 '기동 안 됨'은
                          사람이 할 판단이 다르다 */}
                      <span className="a-badge is-crit">
                        {svc.state === 'stopped' ? '정지' : '기동 안 됨'}
                      </span>
                      <span style={{
                        fontSize: 'var(--a-t-base)', fontWeight: 650, color: 'var(--a-ink)',
                        fontFamily: 'ui-monospace, monospace',
                      }}>{svc.title}</span>
                      {/* 감독 여부 자체가 정보다 — 아무도 이 서비스를 살려주지 않는다 */}
                      {!svc.supervised && (
                        <span className="a-badge is-warn" title="감독자(launchd) plist 가 없습니다">자동 재기동 없음</span>
                      )}
                    </div>

                    <p style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink-dim)', marginTop: 'var(--a-s2)', lineHeight: 1.5 }}>
                      {svc.what}
                    </p>
                    {svc.supervision && (
                      <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 2 }}>
                        {svc.supervision}
                      </p>
                    )}

                    {/* 조치 — 그대로 복사해 실행할 수 있는 형태로.
                        명령이 없으면 빈칸이 아니라 "없다"고 말한다 */}
                    <p style={{
                      fontSize: 'var(--a-t-body)', marginTop: 'var(--a-s2)',
                      fontFamily: 'ui-monospace, monospace',
                      color: svc.restartCmd ? 'var(--a-ink)' : 'var(--a-ink-mute)',
                    }}>{svc.action}</p>
                  </div>
                ))}
              </div>
              {/* 판정 근거의 출처를 숨기지 않는다 — Pulse 가 state 를 보내기 전 구간 */}
              {health.derivedStateCount > 0 && (
                <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', marginTop: 'var(--a-s2)' }}>
                  판정 원천이 <code>state</code> 를 아직 보내지 않아 {health.derivedStateCount}개는
                  계약 판정표(port · live · observed)로 유도했습니다.
                </p>
              )}
            </div>
          )}

          {/* 나머지 이상 — critical 드리프트 · 실패 · 확인 못 한 것.
              🎯 하나로 뭉치지 않는다. 요약 한 줄로 합치면 두 번째가 사라진다. */}
          {otherAnomalies.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--a-s2)' }}>
              {otherAnomalies.map((a) => (
                <div key={a.id} style={{
                  display: 'flex', alignItems: 'baseline', gap: 'var(--a-s2)', flexWrap: 'wrap',
                  paddingTop: 'var(--a-s2)', borderTop: '1px solid var(--a-line-soft)',
                }}>
                  <span className={`a-badge ${a.tone === 'crit' ? 'is-crit' : 'is-warn'}`}>
                    {TONE_LABEL[a.tone]}
                  </span>
                  <span style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)', fontWeight: 600 }}>{a.label}</span>
                  <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', flex: '1 1 260px', lineHeight: 1.5 }}>
                    {a.detail}
                  </span>
                  {a.evidence && (
                    <span style={{
                      fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)',
                      fontFamily: 'ui-monospace, monospace', wordBreak: 'break-all',
                    }}>{a.evidence}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ══════════════════════════════════════════════════════════
          ③ 손봐야 할 것 — 전 서브시스템에서 모은다

          예전엔 에이전트 지연·실패와 드리프트, 두 원천만 봤다. 그래서
          "GNN+RL 채택률 0%"(계획)와 "병렬 검증 5/10 실패"(검증)가 화면에
          없었다 — 둘 다 실행 실패 6건보다 큰 문제다.

          🎯 정렬은 Pulse 가 한 것을 그대로 쓴다. 여기서 또 정렬하면 두 규칙이
             갈릴 때 어느 쪽이 맞는지 아무도 모르게 된다.
          🎯 색은 심각도 칩에만. 숫자까지 색칠하면 여러 줄이 붉어져 위계가 사라진다.
          ══════════════════════════════════════════════════════════ */}
      <section style={{ paddingTop: 'var(--a-s6)' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--a-s3)', marginBottom: 'var(--a-s1)' }}>
          <h2 style={{ fontSize: 'var(--a-t-xl)', fontWeight: 620, letterSpacing: '-.02em', color: 'var(--a-ink)' }}>
            손봐야 할 것
          </h2>
          <span className="a-num" style={{
            fontSize: 'var(--a-t-xl)', fontWeight: 620,
            color: taskView.count === null ? 'var(--a-warn-ink)' : 'var(--a-ink-mute)',
          }}>{taskView.count === null ? '—' : taskView.count}</span>
          <span className="a-label" style={{ marginLeft: 'auto' }}>
            {taskView.sourceReadable
              ? `심각도 순 · ${taskView.sourceCount}개 원천에서`
              : '판정 원천 없음'}
          </span>
        </div>

        {taskView.tasks.length === 0 ? (
          // 🎯 빈 상태를 백지로 두지 않는다. 0건과 모름은 다른 말을 한다.
          <div style={{
            padding: 'var(--a-s6) var(--a-s4)', borderTop: '1px solid var(--a-line-soft)',
          }}>
            <p style={{
              fontSize: 'var(--a-t-base)', fontWeight: 600,
              color: taskView.sourceReadable ? 'var(--a-ink)' : 'var(--a-warn-ink)',
            }}>
              {!taskView.sourceReadable && '⚠ '}{taskView.emptyTitle}
            </p>
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 'var(--a-s2)', lineHeight: 1.6 }}>
              {taskView.emptyDetail}
              {!taskView.sourceReadable && subsystemsSrc.error && (
                <span style={{ color: 'var(--a-ink-mute)', fontFamily: 'ui-monospace, monospace', marginLeft: 8 }}>
                  {subsystemsSrc.error}
                </span>
              )}
            </p>
          </div>
        ) : (
          taskView.tasks.map((tk) => (
            <div key={tk.id} className="a-task">
              <span className="a-num" style={{
                fontSize: 'var(--a-t-body)', color: 'var(--a-ink-faint)', fontFamily: 'ui-monospace, monospace',
              }}>{tk.index}</span>

              {/* 값은 색칠하지 않는다 — 색은 칩에만 */}
              <span className="a-num" style={{
                textAlign: 'right', fontSize: 'var(--a-t-hero)', fontWeight: 620,
                letterSpacing: '-.022em', color: 'var(--a-ink)',
              }}>{tk.value}</span>

              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--a-s3)', flexWrap: 'wrap' }}>
                  <StateChip tone={tk.tone} title={`심각도: ${tk.severityLabel}`}>{tk.kind}</StateChip>
                  <span style={{
                    fontSize: 'var(--a-t-sm)', color: 'var(--a-ink)', fontFamily: 'ui-monospace, monospace',
                    overflow: 'hidden', textOverflow: 'ellipsis',
                  }}>{tk.subject}</span>
                  {/* 이 값은 기간 선택과 무관하다는 사실을 숨기지 않는다 */}
                  <ScopeBadge label={tk.scopeBadge} note={subsystems.cumulativeNote} />
                </div>
                <p style={{
                  fontSize: 'var(--a-t-body)', lineHeight: 1.6, color: 'var(--a-ink-dim)', marginTop: 7,
                }}>{tk.reading}</p>
              </div>

              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden style={{ justifySelf: 'end' }}>
                <path d="M6 3.5L10.5 8L6 12.5" stroke="var(--a-ink-faint)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
          ))
        )}

        {/* 목록에서 빠진 것 — 관측 공백과 "결함이 아닌 것"을 조용히 버리지 않는다 */}
        {taskNotes.length > 0 && (
          <p style={{
            paddingTop: 'var(--a-s4)', borderTop: '1px solid var(--a-line-soft)',
            fontSize: 'var(--a-t-body)', lineHeight: 1.7, color: 'var(--a-ink-dim)',
          }}>{taskNotes.join(' · ')}</p>
        )}
      </section>

      {/* ══════════════════════════════════════════════════════════
          ④ 서브시스템 — 파이프라인 순서 그대로

          "다른 서비스는 어디 있나"에 대한 답. 그리고 **이 순서 자체가
          '이 결과가 나온 경로'**라서, 경로 띠를 따로 그리지 않는다.
          ══════════════════════════════════════════════════════════ */}
      <section style={{ paddingTop: 'var(--a-s10)' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 'var(--a-s3)', marginBottom: 'var(--a-s4)' }}>
          <h3 style={{ fontSize: 'var(--a-t-base)', fontWeight: 620, letterSpacing: '-.01em', color: 'var(--a-ink)' }}>
            서브시스템
          </h3>
          <span className="a-label">
            파이프라인 순서 · 실측 span 기준
            {subsystems.cumulativeCount > 0 && ` · 누적 ${subsystems.cumulativeCount}칸`}
          </span>
        </div>

        <div className="a-grid-sub">
          {subsystems.cells.map((c) => (
            <div key={c.id} className="a-subcell">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--a-s2)' }}>
                <span className="a-label">
                  {c.order} · {c.label} &nbsp;{c.id}
                </span>
                {/* 색은 상태칩에만. `unknown` 도 색을 갖는다 — 모름은 정상이 아니다 */}
                <StateChip tone={c.tone} title={c.reason ? `${c.stateLabel} — ${c.reason}` : c.stateLabel}>
                  {c.stateLabel}
                </StateChip>
              </div>

              <p className="a-num" style={{
                marginTop: 'var(--a-s3)', fontSize: 'var(--a-t-xl)', fontWeight: 620,
                letterSpacing: '-.02em',
                // 모름은 회색으로 뺀다 — 0 과 구분한다
                color: c.unknown ? 'var(--a-ink-mute)' : 'var(--a-ink)',
              }}>
                {c.value}
                {/* `/57` 은 붙고 `선택` 은 띄운다 — 단위 표기 자체는 Pulse 가 정한 문자열이다 */}
                {c.unit && (
                  <span style={{
                    fontSize: 'var(--a-t-sm)', color: 'var(--a-ink-mute)',
                    marginLeft: /^[/%]/.test(c.unit) ? 0 : 4,
                  }}>{c.unit}</span>
                )}
              </p>

              <p style={{
                marginTop: 7, fontSize: 'var(--a-t-body)', lineHeight: 1.55,
                color: c.unknown ? 'var(--a-warn-ink)' : 'var(--a-ink-dim)',
              }}>
                {c.reading}
                {c.reason && (
                  <span style={{ color: 'var(--a-ink-mute)', fontFamily: 'ui-monospace, monospace' }}> — {c.reason}</span>
                )}
              </p>

              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--a-s2)', marginTop: 6 }}>
                <ScopeBadge label={c.scopeBadge} note={subsystems.cumulativeNote} />
                {/* 출처 표기 — 어느 장부의 말인지 밝힌다 */}
                {c.source && (
                  <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', fontFamily: 'ui-monospace, monospace' }}>
                    {c.source}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>

        {subsystems.cumulativeCount > 0 && (
          <p style={{ marginTop: 'var(--a-s3)', fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>
            {subsystems.cumulativeNote}
          </p>
        )}
      </section>

      {/* ══════════════════════════════════════════════════════════
          ⑤ 규모 — 이 기간에 얼마나 돌았나
          ══════════════════════════════════════════════════════════ */}
      <section style={{ paddingTop: 'var(--a-s10)' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 'var(--a-s3)', marginBottom: 'var(--a-s4)' }}>
          <h3 style={{ fontSize: 'var(--a-t-base)', fontWeight: 620, letterSpacing: '-.01em', color: 'var(--a-ink)' }}>규모</h3>
          <span className="a-label">최근 {PERIODS.find((x) => x.id === period)?.label ?? period}</span>
        </div>

        <div className="a-grid-scale">
          {scale.map((m) => (
            <div key={m.id}>
              <p className="a-label" style={{ marginBottom: 'var(--a-s3)' }}>{m.label}</p>
              <p className="a-num" style={{
                fontSize: 'var(--a-t-hero)', fontWeight: 620, letterSpacing: '-.022em', lineHeight: 1.1,
                color: m.unknown ? 'var(--a-ink-mute)' : 'var(--a-ink)',
              }}>
                {m.value}
                {m.unit && <span style={{ fontSize: 'var(--a-t-lg)', color: 'var(--a-ink-mute)' }}>{m.unit}</span>}
              </p>
              <p style={{
                marginTop: 'var(--a-s2)', fontSize: 'var(--a-t-body)',
                color: m.unknown ? 'var(--a-warn-ink)' : 'var(--a-ink-dim)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }} title={m.sub}>{m.sub}</p>
            </div>
          ))}
          <div>
            <p className="a-label" style={{ marginBottom: 'var(--a-s3)' }}>추이</p>
            {spark ? (
              <svg width={200} height={44} viewBox="0 0 200 44" aria-hidden style={{ display: 'block', overflow: 'visible' }}>
                <path d={spark.area} fill="var(--a-info-mark)" opacity={0.12} />
                <path d={spark.path} fill="none" stroke="var(--a-info-ink)" strokeWidth={1.75}
                  strokeLinejoin="round" strokeLinecap="round" />
              </svg>
            ) : (
              // 점 1개로 선을 그으면 없는 추세를 지어낸다
              <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)' }}>추세를 그릴 구간 없음</p>
            )}
          </div>
        </div>
      </section>

      {/* ══════════════════════════════════════════════════════════
          ⑥ 배경 — 조치 대상은 아니지만 알고 있어야 하는 것
          ══════════════════════════════════════════════════════════ */}
      <div className="a-grid-backdrop" style={{
        borderTop: '1px solid var(--a-line)', marginTop: 'var(--a-s6)', paddingTop: 'var(--a-s6)',
      }}>
        {backdrop.map((b) => (
          <div key={b.id}>
            <span className="a-num" style={{
              display: 'block', fontSize: 'var(--a-t-sm)', fontWeight: 600,
              color: b.unknown ? 'var(--a-warn-ink)' : b.id === 'retired_idle' ? 'var(--a-ink-mute)' : 'var(--a-ink)',
            }}>{b.label}</span>
            <span style={{ display: 'block', marginTop: 5, fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>
              {b.detail}
            </span>
          </div>
        ))}
      </div>

      {/* ══════════════════════════════════════════════════════════
          진단 상세 — 에이전트 렌즈 · 드리프트.

          🎯 경보는 접지 않는다: 실패·critical 드리프트·응답 없는 서비스는
             위 ②·③ 에 이미 펼쳐져 있다. 여기 접는 것은 **항목별 근거**다.
          ══════════════════════════════════════════════════════════ */}
      <details className="a-fold" style={{ marginTop: 'var(--a-s6)' }}>
        <summary>
          진단 상세 — 에이전트 렌즈(느림·실패·유휴) · 드리프트 항목별 원인
          {drift !== null && drift.criticalCount > 0 && ` (critical ${drift.criticalCount}건)`}
        </summary>
        <div className="a-grid-diag" style={{ marginTop: 'var(--a-s2)' }}>

        {/* ── 에이전트 렌즈 ──
            이전엔 "호출 수 막대 + 성공률 색"이었다. 성공률이 사실상 상수라
            색은 정보가 아니었고 호출 수는 KPI 와 중복이었다. 운영자가 실제로
            묻는 세 질문을 렌즈로 나누고 렌즈마다 축을 하나만 쓴다. */}
        <section className="a-card" style={{ padding: 'var(--a-s4) var(--a-s4) var(--a-s6)', minWidth: 0 }}>
          <CardHead title="에이전트 진단" source={`pulse · ${period}`} />

          {rows === null ? (
            <Unavailable what="에이전트별 실행" error={dashboardSrc.error} />
          ) : rows.length === 0 ? (
            <div style={{ padding: 'var(--a-s6)', textAlign: 'center' }}>
              <p style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)' }}>이 기간에 호출 기록이 없습니다</p>
              {/* 🎯 빈 상태를 백지로 두지 않는다 */}
              <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 'var(--a-s2)' }}>
                Pulse 는 응답했지만 {period} 구간에 실행이 하나도 관측되지 않았습니다.
              </p>
            </div>
          ) : (
            <>
              {/* 렌즈 선택 — 질문 그대로를 탭 이름으로 쓴다 */}
              <div style={{ display: 'flex', gap: 'var(--a-s2)', marginBottom: 'var(--a-s3)', flexWrap: 'wrap', alignItems: 'center' }}>
                {(LENSES as { id: string; label: string; axis: string }[]).map((L) => {
                  const v = views[L.id as keyof typeof views];
                  const active = lens === L.id;
                  const sev = v?.severity ?? 0;
                  return (
                    <button key={L.id} onClick={() => setLensOverride(L.id)} title={`축: ${L.axis}`}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 6,
                        fontSize: 'var(--a-t-body)', fontWeight: active ? 650 : 500,
                        padding: '5px 11px', borderRadius: 999, cursor: 'pointer',
                        color: active ? 'var(--a-ink)' : 'var(--a-ink-dim)',
                        background: active ? 'var(--a-raised)' : 'transparent',
                        border: `1px solid ${active ? 'var(--a-line)' : 'transparent'}`,
                      }}>
                      {L.label}
                      {sev > 0 && (
                        <span className="a-num" style={{
                          fontSize: 'var(--a-t-micro)', fontWeight: 650, padding: '1px 6px', borderRadius: 999,
                          color: L.id === 'idle' ? 'var(--a-ink-dim)' : L.id === 'failure' ? 'var(--a-crit-ink)' : 'var(--a-warn-ink)',
                          background: L.id === 'idle' ? 'var(--a-raised)'
                            : `color-mix(in srgb, ${L.id === 'failure' ? 'var(--a-crit-mark)' : 'var(--a-warn-mark)'} 18%, transparent)`,
                        }}>{sev}</span>
                      )}
                    </button>
                  );
                })}
                {/* 자동 선택이었다는 사실을 밝힌다 — 사람이 고른 화면과 구분되어야 한다 */}
                {lensOverride === null && (view?.severity ?? 0) > 0 && (
                  <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', marginLeft: 'auto' }}>
                    문제 있는 렌즈를 자동으로 열었습니다
                  </span>
                )}
              </div>

              {/* 축 — 무엇을 재고 있는지 적지 않으면 막대는 장식이다.
                  축 이름은 남기고, 왜 그렇게 했는지(배경)만 ⓘ 로 접는다 */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--a-s2)', flexWrap: 'wrap', marginBottom: 'var(--a-s3)' }}>
                <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>
                  막대 = {(LENSES as { id: string; axis: string }[]).find((L) => L.id === lens)?.axis}
                </span>
                {lens === 'latency' && (
                  <Info label="이 축을 고른 이유">
                    호출 수는 오른쪽에 숫자로만 둡니다 — 축을 둘로 나누면 어느 쪽이 긴 건지 눈이 헷갈려 비교가 불가능해집니다.
                  </Info>
                )}
              </div>

              {view && (
                lens === 'latency' ? (
                  <LensChart view={view} unit={(v) => formatMs(v)}
                    refValue={execution?.avgDurationMs ?? null}
                    refLabel={execution?.avgDurationMs != null ? `평균 ${formatMs(execution.avgDurationMs)}` : undefined} />
                ) : lens === 'failure' ? (
                  <LensChart view={view} unit={(v) => `${v}건`} />
                ) : (
                  <LensChart view={view} unit={(v) => elapsedLabel(v)} />
                )
              )}

              {/* 렌즈별 각주 — 잘라낸 것·재지 못한 것을 조용히 버리지 않는다 */}
              <div style={{ marginTop: 'var(--a-s4)', paddingTop: 'var(--a-s3)', borderTop: '1px solid var(--a-line-soft)', display: 'flex', flexWrap: 'wrap', gap: 'var(--a-s3)' }}>
                {lens === 'latency' && (
                  <>
                    {(view?.hiddenCount ?? 0) > 0 && (
                      <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)' }}>
                        느린 순 상위 {view!.rows.length}개 · 나머지 {view!.hiddenCount}개는 더 빠릅니다
                      </span>
                    )}
                    {(view?.unmeasuredCount ?? 0) > 0 && (
                      <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)' }}
                        title="avg_duration_ms 가 0 인 행 — 0ms 실행은 존재하지 않으므로 미계측으로 본다">
                        &#x26a0; 지연이 기록되지 않은 에이전트 {view!.unmeasuredCount}개 (빠른 것이 아니라 안 잰 것)
                      </span>
                    )}
                    {/* 밴드 범례 — 색이 무엇을 뜻하는지 화면에 없으면 색은 장식이다 */}
                    <span style={{ display: 'flex', gap: 'var(--a-s3)', marginLeft: 'auto', flexWrap: 'wrap' }}>
                      {(LATENCY_BANDS as { id: string; label: string; tone: Tone; hint: string }[]).map((b) => (
                        <span key={b.id} title={b.hint} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>
                          <i style={{ width: 8, height: 8, borderRadius: 2, background: MARK[b.tone], display: 'inline-block' }} />
                          {b.label}
                        </span>
                      ))}
                    </span>
                  </>
                )}
                {lens === 'idle' && (view?.neverCalledCount ?? 0) > 0 && (
                  <div style={{ width: '100%' }}>
                    <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginBottom: 'var(--a-s2)' }}>
                      이 기간에 <strong style={{ color: 'var(--a-ink)' }}>한 번도 호출되지 않은</strong> 라이브 에이전트 {view!.neverCalledCount}개
                      <span style={{ color: 'var(--a-ink-mute)' }}> — 위 막대(오래전 호출)와는 다른 부류입니다</span>
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {(view!.neverCalled ?? []).map((id) => (
                        <span key={id} style={{
                          fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', fontFamily: 'ui-monospace, monospace',
                          background: 'var(--a-raised)', padding: '2px 7px', borderRadius: 'var(--a-radius-sm)',
                        }}>{id}</span>
                      ))}
                      {view!.neverCalledTruncated && (
                        <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', padding: '2px 4px' }}>
                          +{view!.neverCalledCount! - (view!.neverCalled?.length ?? 0)}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        {/* ── 드리프트 — Pulse 가 판정한 유령·잔재·미사용 ── */}
        <section className="a-card" style={{ minWidth: 0 }}>
          <CardHead title="시스템 드리프트" source={drift === null ? '판정 원천 없음' : `${drift.totalCount}건 · pulse`} />
          {drift === null ? (
            <Unavailable what="드리프트" error={driftSrc.error} />
          ) : drift.groups.length === 0 ? (
            <p style={{ padding: 'var(--a-s4)', textAlign: 'center', fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>
              드리프트 없음 — 선언과 실측이 일치합니다 (Pulse 판정)
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--a-s2)' }}>
              {/* 심각도 순 — critical 이 목록 아래에 묻히면 못 본다.
                  info(의도된 은퇴)는 결함이 아니므로 맨 뒤에 조용히 둔다 —
                  같은 무게로 그리면 경보 피로가 생기고 진짜 결함이 묻힌다. */}
              {[...drift.groups]
                .map((g) => ({ g, meta: describeDriftGroup(g) as { tone: Tone; rank: number; quiet: boolean } }))
                .sort((a, b) => a.meta.rank - b.meta.rank)
                .map(({ g, meta }) => {
                  const cls = meta.tone === 'crit' ? 'is-crit'
                    : meta.tone === 'warn' ? 'is-warn'
                      : meta.tone === 'info' ? 'is-info' : 'is-mute';
                  const shown = g.items.slice(0, 12);
                  const openView = shown
                    .map((it) => ({ it, key: `${g.id}::${it.id}` }))
                    .find(({ key }) => key === openDrift);
                  return (
                    <div key={g.id} style={{
                      padding: 'var(--a-s3)', borderRadius: 'var(--a-radius-sm)',
                      // 참고 그룹은 배경으로 튀지 않는다 — 위계는 결함 쪽에 남긴다
                      background: meta.quiet ? 'transparent' : 'var(--a-raised)',
                      border: meta.quiet ? '1px solid var(--a-line-soft)' : '1px solid transparent',
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--a-s2)', flexWrap: 'wrap' }}>
                        <span className={`a-badge ${cls}`}>{g.severity}</span>
                        <span style={{ fontSize: 'var(--a-t-body)', color: meta.quiet ? 'var(--a-ink-dim)' : 'var(--a-ink)' }}>{g.label}</span>
                        <span className="a-num" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', fontWeight: 650 }}>{g.count}건</span>
                        {/* 배경 설명은 ⓘ 뒤로 — 상시 노출되면 계기판이 문서가 된다.
                            (판정·경보 문구는 접지 않는다. 이건 설명일 뿐이다) */}
                        {g.explanation && <Info label={`${g.label} 설명`}>{g.explanation}</Info>}
                        <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', marginLeft: 'auto', fontFamily: 'ui-monospace, monospace' }}>{g.service}</span>
                      </div>
                      {g.items.length > 0 && (
                        <>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 'var(--a-s2)' }}>
                            {shown.map((it) => {
                              const key = `${g.id}::${it.id}`;
                              const v = describeDriftItem(it) as DriftItemView;
                              const open = openDrift === key;
                              return (
                                // 클릭 전용 div 가 아니라 button — 키보드로도 펼쳐야 한다
                                <button
                                  key={key}
                                  type="button"
                                  aria-expanded={open}
                                  {...(open ? { 'aria-controls': `drift-${g.id}-${it.id}` } : {})}
                                  title={v.unreported ? 'ACP 가 이유를 보고하지 않음 — 눌러서 확인' : v.causeLabel}
                                  onClick={() => setOpenDrift(open ? null : key)}
                                  style={{
                                    // `all: unset` 을 쓰지 않는다 — 기본 포커스 링까지
                                    // 지워져 키보드 사용자가 어디에 있는지 알 수 없다
                                    appearance: 'none', cursor: 'pointer', font: 'inherit',
                                    fontSize: 'var(--a-t-micro)', fontFamily: 'ui-monospace, monospace',
                                    // 원인이 보고된 것만 색으로 말한다. 전부 색칠하면
                                    // 아직 보고가 없다는 사실이 경보처럼 보인다.
                                    color: v.cause === 'unknown' ? 'var(--a-ink-mute)' : INK[v.tone],
                                    background: open ? 'var(--a-raised)' : 'var(--a-panel)',
                                    border: `1px solid ${open ? INK[v.tone] : 'transparent'}`,
                                    padding: '2px 7px', borderRadius: 'var(--a-radius-sm)',
                                  }}
                                >{open ? '▾' : '▸'} {it.id}</button>
                              );
                            })}
                            {g.count > Math.min(g.items.length, 12) && (
                              <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', padding: '2px 4px' }}>
                                +{g.count - Math.min(g.items.length, 12)}
                              </span>
                            )}
                          </div>
                          {openView && (
                            <DriftItemDetail
                              v={describeDriftItem(openView.it) as DriftItemView}
                              panelId={`drift-${g.id}-${openView.it.id}`}
                            />
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              {drift.unavailableSources.length > 0 && (
                <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)', paddingTop: 'var(--a-s2)' }}>
                  &#x26a0; Pulse 가 읽지 못한 하위 원천 {drift.unavailableSources.length}개 — 이 판정은 불완전합니다
                </p>
              )}
            </div>
          )}
        </section>
        </div>
      </details>

      {/* ══════════════════════════════════════════════════════════
          참조 — 자산 · 토폴로지 · 관측 공백 · 시스템. 기본 접힘.

          🎯 무엇을 접었나: 배경 자료뿐이다. 인프라 **전체 목록**(응답 없는
             서비스는 Zone A 에 이미 있다) · 원천별 자산 · 관측의 공백 ·
             ACP 시스템 정보. 경보는 여기 들어오지 않는다.
          ══════════════════════════════════════════════════════════ */}
      <details className="a-fold">
        <summary>
          참조 — 자산 · 토폴로지 · 관측 공백 · 시스템
          {gap && gap.costPct !== null && ` (비용 ${gap.costPct}% 귀속 불명)`}
        </summary>

        <div className="a-grid-ref" style={{ marginTop: 'var(--a-s2)' }}>

          {/* 인프라 — 가동 판정은 Pulse topology. 예전엔 브라우저가 포트를 직접
              찔러 스스로 판정했다 — 위치·CORS 에 따라 답이 갈리는 두 번째 장부였다 */}
          <section className="a-card" style={{ minWidth: 0 }}>
            <CardHead title="인프라" source="pulse · topology" />
            {health === null ? (
              <Unavailable what="서비스 가동" error={topologySrc.error} />
            ) : (
              <div className="a-grid-pair">
                {health.services.map((svc) => (
                  <div key={svc.id} title={svc.what} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--a-s2)',
                    padding: 'var(--a-s2) var(--a-s3)', borderRadius: 'var(--a-radius-sm)',
                    background: 'var(--a-raised)',
                  }}>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {svc.label}
                        {svc.port !== null && <span style={{ color: 'var(--a-ink-mute)', marginLeft: 5 }}>:{svc.port}</span>}
                      </span>
                      {/* 멈춘 서비스는 "언제부터"를 타일 안에서 바로 말한다.
                          경과를 모르면 지어내지 않고 그 사실을 적는다. */}
                      {svc.tone === 'crit' && (
                        <span style={{ display: 'block', fontSize: 'var(--a-t-micro)', color: 'var(--a-crit-ink)' }}>
                          {svc.outage ? `${svc.outage}째 정지` : svc.state === 'stopped' ? '정지 · 기간 불명' : '기간 내 기동 없음'}
                        </span>
                      )}
                    </span>
                    {/* 색 + 라벨을 항상 함께. 색맹 사용자에게 점만으로는 아무 말도 못 한다.
                        4-상태를 2-상태로 접지 않는다 — '확인 못 함'은 'live' 도 'down' 도 아니다. */}
                    <span className={`a-badge ${svc.tone === 'crit' ? 'is-crit' : svc.tone === 'unknown' ? 'is-warn' : 'is-mute'}`}
                      title={svc.what}>
                      {svc.badge}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 원천별 자산 + 원천 간 불일치 */}
          <section className="a-card" style={{ minWidth: 0 }}>
            <CardHead title="원천별 자산" source="pulse · assets" />
            {assetSources === null ? (
              <Unavailable what="자산 원천" error={assetsSrc.error} />
            ) : (
              <>
                <div className="a-grid-pair">
                  {assetSources.map((s) => (
                    <div key={s.id} title={s.origin} style={{
                      padding: 'var(--a-s2) var(--a-s3)', borderRadius: 'var(--a-radius-sm)', background: 'var(--a-raised)',
                    }}>
                      <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</p>
                      <p className="a-num" style={{
                        fontSize: 'var(--a-t-lg)', fontWeight: 650,
                        // 못 읽은 원천은 0 이 아니라 대시 — "자산 없음"과 구분한다
                        color: s.available ? 'var(--a-ink)' : 'var(--a-warn-ink)',
                      }}>{s.count === null ? '—' : formatCompact(s.count)}</p>
                      {!s.available && (
                        <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-warn-ink)' }} title={s.error || undefined}>읽을 수 없음</p>
                      )}
                    </div>
                  ))}
                </div>
                {discrepancies && discrepancies.length > 0 && (
                  <div style={{ marginTop: 'var(--a-s3)', paddingTop: 'var(--a-s3)', borderTop: '1px solid var(--a-line-soft)' }}>
                    <p className="a-label" style={{ marginBottom: 'var(--a-s2)' }}>원천 간 불일치 · pulse 판정</p>
                    {discrepancies.map((d) => (
                      <div key={d.id} style={{
                        display: 'flex', alignItems: 'baseline', gap: 'var(--a-s2)',
                        fontSize: 'var(--a-t-body)', padding: '3px 0', flexWrap: 'wrap',
                      }}>
                        <span style={{ color: 'var(--a-ink)' }}>{d.label}</span>
                        <span className="a-num" style={{ color: 'var(--a-ink-dim)', fontFamily: 'ui-monospace, monospace' }}>
                          {d.a.count} &harr; {d.b.count}
                        </span>
                        <span className="a-num" style={{ color: 'var(--a-warn-ink)', fontWeight: 650 }}>&Delta;{d.delta}</span>
                        {!d.certain && <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>(추정)</span>}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>

          {/* 시스템 (ACP 자신의 사실) */}
          <section className="a-card" style={{ minWidth: 0 }}>
            <CardHead title="시스템" source="acp" />
            <div>
              {[
                { k: '버전', v: serverInfo?.version || '—' },
                { k: '에이전트 (라이브)', v: acpReachable === false ? '읽을 수 없음' : String(agents.length) },
                { k: '자동 선택', v: serverInfo?.auto_agent_selection ? 'ON' : 'OFF' },
                { k: '가동 시간', v: serverInfo?.uptime?.split('.')[0] || '—' },
                // 관측된 에이전트 수는 Pulse 판정
                {
                  k: '관측된 에이전트',
                  v: execution === null ? '모름' : `${formatCompact(execution.activeAgents)} / ${agents.length}`,
                  warn: execution === null,
                },
              ].map((r) => (
                <div key={r.k} style={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
                  gap: 'var(--a-s3)', padding: '5px 0', fontSize: 'var(--a-t-body)',
                }}>
                  <span style={{ color: 'var(--a-ink-dim)' }}>{r.k}</span>
                  <span className="a-num" style={{
                    fontFamily: 'ui-monospace, monospace',
                    color: r.warn ? 'var(--a-warn-ink)' : 'var(--a-ink)',
                  }}>{r.v}</span>
                </div>
              ))}
            </div>
            <div style={{ marginTop: 'var(--a-s3)', paddingTop: 'var(--a-s3)', borderTop: '1px solid var(--a-line-soft)', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
              {[
                { label: 'Monitor', href: '/monitoring' },
                { label: 'ML', href: '/ml-dashboard' },
                { label: 'Arch', href: '/architecture' },
                { label: 'Reports', href: '/auto-reports' },
                { label: 'Pulse', href: pulseUiUrl },
              ].map((l) => (
                <a key={l.href} href={l.href}
                  {...(l.href.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                  style={{
                    fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-dim)', textAlign: 'center',
                    padding: '5px 0', borderRadius: 'var(--a-radius-sm)', background: 'var(--a-raised)',
                  }}>{l.label}</a>
              ))}
            </div>
          </section>
        </div>

        {/* 관측의 공백 — 우리가 모르는 것.
            전문가용 대시보드는 아는 것뿐 아니라 **모르는 범위**를 말해야 한다.
            실측에서 비용의 80% 가 `multi` 한 줄에 뭉쳐 있어 어느 에이전트가
            돈을 썼는지 이 화면이 답할 수 없다. 숨기면 숫자를 과신하게 된다.
            (접힘 안에 두되 요약 줄에 비율을 적어 존재 자체는 남긴다) */}
        {gap && gap.any && (
          <section className="a-card" style={{ marginTop: 'var(--a-s3)' }}>
            <CardHead title="관측의 공백" source="pulse · dashboard" />
            <div className="a-grid-pair">
              {gap.unattributedCalls > 0 && (
                <div>
                  <p className="a-num" style={{ fontSize: 'var(--a-t-lg)', fontWeight: 650, color: 'var(--a-warn-ink)' }}>
                    {gap.unattributedCalls}회{gap.callPct !== null && <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginLeft: 6 }}>전체의 {gap.callPct}%</span>}
                  </p>
                  <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 4, lineHeight: 1.5 }}>
                    어느 에이전트가 처리했는지 기록되지 않은 호출입니다 (<code>unknown</code>·<code>multi</code>).
                  </p>
                </div>
              )}
              {gap.hiddenCost.length > 0 && (
                <div>
                  <p className="a-num" style={{ fontSize: 'var(--a-t-lg)', fontWeight: 650, color: 'var(--a-warn-ink)' }}>
                    {formatCost(gap.hiddenCostUsd)}
                    {gap.costPct !== null && <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginLeft: 6 }}>비용의 {gap.costPct}%</span>}
                  </p>
                  <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 4, lineHeight: 1.5 }}>
                    실행 목록에 없는 이름 앞으로 잡힌 지출입니다 — 멀티 에이전트 실행이 하위
                    에이전트로 분해되지 않고 한 줄로 기록됩니다.
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 'var(--a-s2)' }}>
                    {gap.hiddenCost.slice(0, 6).map((c: { id: string; costUsd: number | null }) => (
                      <span key={c.id} style={{
                        fontSize: 'var(--a-t-micro)', fontFamily: 'ui-monospace, monospace',
                        color: 'var(--a-ink-dim)', background: 'var(--a-raised)',
                        padding: '2px 7px', borderRadius: 'var(--a-radius-sm)',
                      }}>{c.id} {formatCost(c.costUsd)}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        )}
      </details>
    </div>
  );
}
