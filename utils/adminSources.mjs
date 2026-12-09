/**
 * /admin 이 읽는 판정 원천의 정규화 헬퍼 (순수 함수 — fetch 없음).
 *
 * 🎯 이 파일이 존재하는 이유
 *   판정은 한 곳에서만 나온다. LogosPulse(:8095) 가 판정하고 /admin 은 읽는다.
 *   과거 /admin 은 ACP 를 직접 불러 성공률·유휴 에이전트를 **자체 계산**했다.
 *   같은 사실을 Pulse 도 판정하므로 숫자가 갈렸고, 어느 쪽을 믿을지 알 수 없었다
 *   (레지스트리 100 ↔ 라이브 95 ↔ KG 168 이 서로 다른 말을 하던 문제와 같은 부류).
 *   따라서 아래 어떤 함수도 성공률·유령·불일치를 스스로 계산하지 않는다.
 *   하는 일은 Pulse 판정을 화면 형태로 고르는 것뿐이다.
 *
 * 🎯 "모름"과 "없음"은 다르다
 *   원천을 못 읽으면 null 을 돌려준다. 0 이나 빈 배열("이상 없음")로 뭉개면
 *   장애를 정상으로 오독하게 만든다 — 관측 시스템에서 가장 위험한 거짓말이다.
 *   readable 이 아닌 상태에서 파생된 모든 값은 null 이고, 화면은 이를
 *   "판정 원천을 읽을 수 없음" 으로 렌더해야 한다.
 */

// ══════════════════════════════════════════════════════════════
// 원천 상태 — loading / ok / unavailable 3-상태
//   불리언 하나(loading)로는 "아직 안 왔다"와 "못 읽는다"를 구분할 수 없다.
// ══════════════════════════════════════════════════════════════

export const LOADING = 'loading';
export const OK = 'ok';
export const UNAVAILABLE = 'unavailable';

export function loading() {
  return { status: LOADING, data: null, error: null };
}

export function ok(data) {
  return { status: OK, data: data ?? null, error: null };
}

/** @param {string} error 사유 — 화면이 "왜 못 읽는지"를 말할 수 있어야 한다 */
export function unavailable(error) {
  return { status: UNAVAILABLE, data: null, error: error || 'unknown' };
}

/** ok 이면서 실제 본문이 있어야 읽을 수 있다 (빈 응답을 판정으로 오인 금지) */
export function isReadable(state) {
  return !!state && state.status === OK && state.data != null;
}

// ── 내부 유틸 ─────────────────────────────────────────────────

/** 숫자가 아니면 null — 미제공을 0 으로 날조하지 않기 위한 관문 */
function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Pulse 는 성공률을 0..1 비율로 준다. 표기 변환만 하고 재계산은 하지 않는다. */
function toPct(ratio) {
  const r = num(ratio);
  return r === null ? null : Math.round(r * 1000) / 10;
}

const SEVERITY_RANK = { critical: 0, warning: 1, info: 2 };

// ══════════════════════════════════════════════════════════════
// 실행 요약 — Pulse GET /api/v1/dashboard
// ══════════════════════════════════════════════════════════════

/**
 * @returns {null | {totalCalls, successRatePct, avgDurationMs, totalTokens,
 *                   totalCostUsd, activeAgents, period}}
 *   null = 판정 원천을 읽을 수 없음
 */
export function summarizeExecution(state) {
  if (!isReadable(state)) return null;
  const s = state.data.summary || {};
  return {
    period: s.period ?? null,
    totalCalls: num(s.total_calls),
    successRatePct: toPct(s.success_rate),
    avgDurationMs: num(s.avg_duration_ms),
    totalTokens: num(s.total_tokens),
    totalCostUsd: num(s.total_cost_usd),
    activeAgents: num(s.active_agents),
  };
}

/**
 * 에이전트별 판정을 agent_id 로 색인.
 * @returns {null | Record<string, object>} null = 판정 원천을 읽을 수 없음
 */
export function indexAgentStats(state) {
  if (!isReadable(state)) return null;
  const out = {};
  for (const a of state.data.agents || []) {
    if (!a || !a.agent_id) continue;
    out[a.agent_id] = {
      ...a,
      successRatePct: toPct(a.success_rate),
      total_calls: num(a.total_calls),
      error_count: num(a.error_count),
      avg_duration_ms: num(a.avg_duration_ms),
      total_cost_usd: num(a.total_cost_usd),
    };
  }
  return out;
}

// ══════════════════════════════════════════════════════════════
// 명부(ACP) × 판정(Pulse) 결합
//   명부는 ACP 직접 조회로 남긴다 — "지금 이 순간 살아있는 에이전트가 무엇인가"는
//   판정이 아니라 정체성이고, Pulse 는 개수만 알 뿐 설명·타입을 갖고 있지 않다.
//   대신 그 에이전트가 잘 도는지에 대한 **수치는 전부 Pulse** 것이다.
// ══════════════════════════════════════════════════════════════

/**
 * @param {Array} agents ACP list_agents 결과 (명부)
 * @param {Record<string,object>|null} statsIndex indexAgentStats 결과
 * @returns {Array<{agent, stats: object|null, statsKnown: boolean}>}
 *   statsKnown=false → Pulse 를 못 읽음 ("모름")
 *   statsKnown=true && stats=null → Pulse 는 읽혔고 이 기간 관측이 없음 ("없음")
 */
export function joinRoster(agents, statsIndex) {
  if (!Array.isArray(agents)) return [];
  const known = statsIndex !== null && statsIndex !== undefined;
  return agents.map((agent) => ({
    agent,
    stats: known ? (statsIndex[agent.agent_id] ?? null) : null,
    statsKnown: known,
  }));
}

// ══════════════════════════════════════════════════════════════
// Drift — Pulse GET /api/v1/system/drift
//   유령(등록됐으나 런타임에 없음)·미사용·잔재 판정. 과거 /admin 이
//   "idle agents = 명부 − 통계키" 로 자체 계산하던 것을 여기로 넘겼다.
// ══════════════════════════════════════════════════════════════

/**
 * @returns {null | {groups, totalCount, criticalCount, unavailableSources, period}}
 */
export function summarizeDrift(state) {
  if (!isReadable(state)) return null;
  const raw = Array.isArray(state.data.groups) ? state.data.groups : [];
  const groups = [...raw].sort(
    (a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9)
  );
  return {
    period: state.data.window?.period ?? null,
    groups,
    // 건수는 Pulse 의 count 를 합할 뿐 — items 를 세면 truncated 때문에 틀린다
    totalCount: groups.reduce((sum, g) => sum + (num(g.count) ?? 0), 0),
    criticalCount: groups
      .filter((g) => g.severity === 'critical')
      .reduce((sum, g) => sum + (num(g.count) ?? 0), 0),
    // Pulse 가 못 읽은 하위 원천 — 이것도 "모름" 이므로 화면에 드러내야 한다
    unavailableSources: Array.isArray(state.data.unavailable) ? state.data.unavailable : [],
  };
}

// ══════════════════════════════════════════════════════════════
// Assets — Pulse GET /api/v1/system/assets
//   원천별 자산 수 + 원천 간 불일치. 불일치(discrepancies)도 Pulse 가 이미
//   판정해서 내려주므로 프론트는 절대 다시 빼기 계산을 하지 않는다.
// ══════════════════════════════════════════════════════════════

/** @returns {null | Array} 원천 목록 (available=false 는 count 가 null 로 유지된다) */
export function summarizeAssetSources(state) {
  if (!isReadable(state)) return null;
  const sources = Array.isArray(state.data.sources) ? state.data.sources : [];
  return sources.map((s) => ({
    id: s.id,
    label: s.label,
    origin: s.origin,
    kind: s.kind,
    // 못 읽은 원천은 0 이 아니라 null — "자산이 없다"와 구분해야 한다
    count: s.available ? num(s.count) : null,
    available: !!s.available,
    error: s.error ?? null,
  }));
}

/**
 * 표시할 불일치 목록.
 * drift 그룹이 `covers` 로 흡수한 항목은 뺀다 — 같은 사실을 화면에서 두 번
 * 말하면, 판정을 한 곳으로 모은 의미가 없어진다. 무엇이 흡수됐는지도
 * 프론트가 추측하지 않고 Pulse 의 covers 를 그대로 따른다.
 *
 * @returns {null | Array} null = assets 원천을 읽을 수 없음
 */
export function selectDiscrepancies(assetsState, driftState) {
  if (!isReadable(assetsState)) return null;
  const all = Array.isArray(assetsState.data.discrepancies)
    ? assetsState.data.discrepancies
    : [];
  // drift 를 못 읽으면 무엇이 흡수됐는지 알 수 없다. 이때 drift 는 아무것도
  // 렌더하지 않으므로 중복이 생기지 않는다 → 전부 표시하는 쪽이 안전하다.
  if (!isReadable(driftState)) return all;
  const covered = new Set(
    (driftState.data.groups || []).flatMap((g) => (Array.isArray(g.covers) ? g.covers : []))
  );
  return all.filter((d) => !covered.has(d.id));
}

// ══════════════════════════════════════════════════════════════
// Topology — Pulse GET /api/v1/system/topology
//   서비스 가동 여부. 과거 /admin 은 브라우저에서 5개 포트를 직접 찔러
//   자체 판정했다 — 브라우저 위치·CORS 에 따라 결과가 갈리는 두 번째 장부였다.
// ══════════════════════════════════════════════════════════════

/**
 * @returns {null | Array<{id,label,port,live,observed,declared,spanCount,spanNames}>}
 *   live 는 3-상태: true=가동 / false=응답 없음 / null=포트 없는 논리 구성요소(판정 대상 아님)
 */
export function deriveServices(state) {
  if (!isReadable(state)) return null;
  const services = Array.isArray(state.data.services) ? state.data.services : [];
  return services.map((s) => ({
    id: s.id,
    label: s.label || s.id,
    port: num(s.port),
    live: typeof s.live === 'boolean' ? s.live : null,
    observed: typeof s.observed === 'boolean' ? s.observed : null,
    declared: !!s.declared,
    spanCount: num(s.span_count),
    spanNames: Array.isArray(s.span_names) ? s.span_names : [],
  }));
}

// ══════════════════════════════════════════════════════════════
// 표기
// ══════════════════════════════════════════════════════════════

/** 모르는 값은 대시로. 0 은 진짜 0 이므로 '0' 으로 찍는다. */
export function fmtCount(v, unknownLabel = '—') {
  return num(v) === null ? unknownLabel : String(v);
}
