/**
 * /admin → Overview 의 판정 헬퍼 (순수 함수 — fetch 없음).
 *
 * 🎯 왜 이 파일이 생겼나 — 차트가 아무것도 말하지 않고 있었다
 *
 *   기존 "Agent Performance" 차트는 막대 길이 = 호출 수, 막대 색 = 성공률이었다.
 *   그런데 실측(2026-08-03, Pulse 7d)에서 성공률은 **57개 에이전트 중 56개가
 *   정확히 1.0** 이다. 즉 색은 상수였다. 상수를 색으로 칠하면 잉크만 쓰고
 *   정보는 0 이다. 그리고 호출 수는 바로 옆 KPI 에 이미 숫자로 있었다.
 *   같은 사실을 두 번 그린 셈이다.
 *
 *   실제로 변하는 축은 **지연**이다: 2.2ms(CodeAssembler) ~ 85,336ms(docx).
 *   4 자릿수 차이다. 운영자가 묻는 세 질문 —
 *       무엇이 느린가 / 무엇이 실패하는가 / 무엇이 안 쓰이는가
 *   — 에 각각 답하는 렌즈를 만들고, **축은 렌즈마다 하나**로 둔다.
 *
 * 🎯 판정은 여기서 만들지 않는다
 *   adminSources.mjs 와 같은 규약이다. 성공률·유령·불일치는 LogosPulse 가
 *   판정하고 여기서는 고르고 정렬하고 형식만 맞춘다. 다만 **원천끼리 서로
 *   모순될 때 그 모순을 드러내는 것**은 여기서 한다 (reconcileSuccess).
 *   모순을 감추는 것도 거짓말이기 때문이다.
 *
 * 🎯 모름 ≠ 0
 *   읽을 수 없으면 null. 0 으로 뭉개면 장애가 정상으로 보인다.
 */

// ══════════════════════════════════════════════════════════════
// 원천 읽기 — adminSources 의 3-상태 계약을 그대로 따른다
// ══════════════════════════════════════════════════════════════

/** ok 이면서 본문이 있어야 읽을 수 있다 (adminSources.isReadable 과 동일 계약) */
function readable(state) {
  return !!state && state.status === 'ok' && state.data != null;
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

// ══════════════════════════════════════════════════════════════
// 지연 밴드
//
// ⚠️ 이 경계는 **측정된 SLO 가 아니라 휴리스틱**이다. 근거를 적어둔다:
//   3초  — 사람이 "즉답"으로 느끼는 상한. LLM 1회 호출이 대체로 이 언저리.
//   10초 — 진행 표시 없이 기다릴 수 있는 상한.
//   30초 — 이 위는 사용자가 창을 떠난다. 실측상 file/desktop/docx 가 여기.
// 진짜 SLO 가 생기면 이 표를 그것으로 갈아끼운다.
// ══════════════════════════════════════════════════════════════

export const LATENCY_BANDS = [
  { id: 'fast', maxMs: 3000, label: '즉답', tone: 'mute', hint: '3초 미만 — 사람이 즉답으로 느끼는 구간' },
  { id: 'ok', maxMs: 10000, label: '보통', tone: 'mute', hint: '3~10초 — 기다릴 수 있는 구간' },
  { id: 'slow', maxMs: 30000, label: '느림', tone: 'warn', hint: '10~30초 — 진행 표시가 없으면 고장으로 오인된다' },
  { id: 'stall', maxMs: Infinity, label: '매우 느림', tone: 'crit', hint: '30초 이상 — 사용자가 창을 떠나는 구간' },
];

const UNMEASURED_BAND = { id: 'unknown', label: '미계측', tone: 'mute', hint: '지연이 기록되지 않았다 — 빠르다는 뜻이 아니다' };

/** @returns LATENCY_BANDS 의 한 원소, 또는 미계측 밴드 */
export function classifyLatency(ms) {
  if (ms === null || ms === undefined) return UNMEASURED_BAND;
  const v = num(ms);
  if (v === null || v < 0) return UNMEASURED_BAND;
  return LATENCY_BANDS.find((b) => v < b.maxMs) ?? LATENCY_BANDS[LATENCY_BANDS.length - 1];
}

// ══════════════════════════════════════════════════════════════
// 에이전트 행 정규화 — Pulse GET /api/v1/dashboard 의 agents[]
// ══════════════════════════════════════════════════════════════

/**
 * ⚠️ avg_duration_ms === 0 을 "가장 빠름"으로 읽으면 안 된다.
 *    실행에 0ms 가 걸리는 일은 없다. 실측에서 0 인 것은 `unknown`(12건)처럼
 *    **지연이 기록되지 않은** 행이다. 정렬 맨 위에 올려 "가장 빠른 에이전트"로
 *    표시하면 관측 공백을 성과로 둔갑시킨다. 그래서 null(미계측)로 바꾼다.
 *    실제로 빠른 행(CodeAssembler 2.2ms)은 0 이 아니므로 영향받지 않는다.
 *
 * @returns {null | Array} null = 판정 원천을 읽을 수 없음
 */
export function normalizeAgentRows(dashboardState) {
  if (!readable(dashboardState)) return null;
  const raw = dashboardState.data.agents;
  if (!Array.isArray(raw)) return [];
  return raw.map((a) => {
    const avg = num(a.avg_duration_ms);
    const sr = num(a.success_rate);
    return {
      id: String(a.agent_id ?? ''),
      name: a.agent_name ? String(a.agent_name) : null,
      calls: num(a.total_calls),
      // 0 은 "빠름"이 아니라 "미계측"
      avgMs: avg === null || avg === 0 ? null : avg,
      errors: num(a.error_count),
      successRatePct: sr === null ? null : Math.round(sr * 1000) / 10,
      tokens: num(a.total_tokens),
      costUsd: num(a.total_cost_usd),
      lastCalled: a.last_called ? String(a.last_called) : null,
    };
  });
}

/** Pulse dashboard.costs — 비용 귀속. 실행 행과 키가 어긋날 수 있어 따로 읽는다. */
export function summarizeCosts(dashboardState) {
  if (!readable(dashboardState)) return null;
  const c = dashboardState.data.costs;
  if (!c) return null;
  return {
    totalUsd: num(c.total_cost_usd),
    byAgent: (Array.isArray(c.by_agent) ? c.by_agent : []).map((x) => ({
      id: String(x.agent_id ?? ''), costUsd: num(x.cost_usd), tokens: num(x.tokens),
    })),
    byModel: (Array.isArray(c.by_model) ? c.by_model : []).map((x) => ({
      model: String(x.model ?? ''), calls: num(x.calls), tokens: num(x.tokens), costUsd: num(x.cost_usd),
    })),
  };
}

/** 시간당 추이 — "지금 나쁜가"가 아니라 "나빠지고 있는가"에 답한다. */
export function selectTrend(dashboardState) {
  if (!readable(dashboardState)) return null;
  const t = dashboardState.data.trend;
  if (!Array.isArray(t)) return null;
  return t.map((p) => ({
    hour: p.hour ? String(p.hour) : null,
    calls: num(p.calls),
    avgMs: num(p.avg_duration_ms),
    costUsd: num(p.cost_usd),
  }));
}

// ══════════════════════════════════════════════════════════════
// 원천 간 모순 드러내기
// ══════════════════════════════════════════════════════════════

/**
 * 요약 성공률과 에이전트별 실패 건수가 어긋나는지 본다.
 *
 * 실측(7d): summary.success_rate = 1.0 인데 content_formatter_agent 가
 * error_count=2, success_rate=0.0 이었다. 403/405 = 0.995 가 소수 1자리에서
 * 1.0 으로 반올림돼 **유일한 실패가 요약에서 사라진** 것이다.
 * "성공률 100%" 를 그대로 크게 띄우면 실패를 없는 일로 만든다.
 */
export function reconcileSuccess(execution, rows) {
  const summaryPct = execution ? execution.successRatePct : null;
  if (rows === null) {
    return { summaryPct, observedErrors: null, failingAgents: [], misleading: false };
  }
  const failingAgents = rows
    .filter((r) => (r.errors ?? 0) > 0)
    .sort((a, b) => (b.errors ?? 0) - (a.errors ?? 0));
  const observedErrors = failingAgents.reduce((s, r) => s + (r.errors ?? 0), 0);
  // 실패가 실제로 있는데 요약은 100% 라고 말한다 → 반올림이 삼킨 경우
  const misleading = observedErrors > 0 && summaryPct !== null && summaryPct >= 100;
  return { summaryPct, observedErrors, failingAgents, misleading };
}

/**
 * 귀속 공백 — 우리가 **모르는 것**을 말한다.
 *
 * 실측(7d): 405 호출 중 `unknown` 12건. 비용은 더 심하다 —
 * $0.1802 중 $0.1445(80%)가 `multi` 앞으로 잡히는데 `multi` 는 실행 목록에
 * 없다(멀티 에이전트 실행이 하위 에이전트로 분해되지 않은 채 한 줄로 기록된다).
 * 어느 에이전트가 돈을 쓰는지 화면이 답할 수 없다는 뜻이고, 이건 대시보드가
 * 반드시 말해야 하는 한계다.
 */
const UNATTRIBUTED_IDS = new Set(['unknown', 'multi', '']);

export function attributionGap(rows, costs, execution) {
  if (rows === null) return null;
  const totalCalls = execution ? execution.totalCalls : null;
  const unattributedCalls = rows
    .filter((r) => UNATTRIBUTED_IDS.has(r.id))
    .reduce((s, r) => s + (r.calls ?? 0), 0);
  const callPct = totalCalls && totalCalls > 0
    ? Math.round((unattributedCalls / totalCalls) * 1000) / 10 : null;

  // 비용은 있는데 실행 행이 없는 id — 어느 에이전트인지 되짚을 수 없는 지출
  const known = new Set(rows.map((r) => r.id));
  const hiddenCost = (costs?.byAgent ?? [])
    .filter((c) => UNATTRIBUTED_IDS.has(c.id) || !known.has(c.id))
    .filter((c) => (c.costUsd ?? 0) > 0)
    .sort((a, b) => (b.costUsd ?? 0) - (a.costUsd ?? 0));
  const hiddenCostUsd = hiddenCost.reduce((s, c) => s + (c.costUsd ?? 0), 0);
  const totalCost = costs?.totalUsd ?? null;
  const costPct = totalCost && totalCost > 0
    ? Math.round((hiddenCostUsd / totalCost) * 1000) / 10 : null;

  return {
    unattributedCalls, callPct,
    hiddenCost, hiddenCostUsd, costPct,
    any: unattributedCalls > 0 || hiddenCost.length > 0,
  };
}

// ══════════════════════════════════════════════════════════════
// 서비스 상태 — 어느 서비스가 · 언제부터 · 무엇을 하면 되는가
//
// 🎯 왜 이 블록이 생겼나
//   FORGE(:8030)가 2026-08-11 22:49 에 멈춘 뒤 **5일 18시간** 아무도 몰랐다.
//   화면에는 `servicesUp/total` 과 "일부 응답 없음" 이라는 문구뿐이었다 —
//   어느 서비스인지·언제부터인지·무엇을 하면 되는지가 전부 빠져 있었다.
//   판정에 필요한 정보는 이미 Pulse 가 갖고 있었고, **화면이 버리고 있었다.**
//
// 🎯 판정은 여기서 만들지 않는다
//   `state` 는 Pulse 가 계약(topology_contract.md)대로 붙여 보낸다. 여기서는
//   고르고·정렬하고·문장으로 옮긴다.
//   다만 `state` 가 아직 안 오는 구간(백엔드 배포 전)에는 계약에 명시된 판정표를
//   그대로 적용해 유도한다. 그 표는 이미 발행된 `port`/`live`/`observed` 만으로
//   결정되는 순수 함수라 Pulse 의 답과 어긋날 수 없고, 필드가 없다는 이유로
//   화면이 조용해지면 우리가 고치려는 그 장애가 다시 숨는다.
//   유도한 경우 `stateFromSource:false` 로 표시해 근거의 출처를 남긴다.
// ══════════════════════════════════════════════════════════════

/** 계약 enum. 이 넷 밖의 철자는 믿지 않는다. */
export const SERVICE_STATES = ['up', 'stopped', 'never_started', 'unknown'];

/** 계약의 판정표 — 이 순서대로 평가한다
 *
 *  ⚠️ 폴백은 `never_started` 를 **절대 만들지 않는다** (2026-08-17 계약 개정).
 *  "한 번도 안 뜸"은 강한 주장이고, 그러려면 "이 서비스는 span 을 방출해야
 *  한다"(`emits_spans`)는 증거가 필요하다. 그 값은 Pulse 의 선언에만 있고
 *  여기로 오지 않는다. 증거 없이 단정하면 span 을 방출하지 않는 서비스
 *  (logos_web·logos_pulse)가 멈췄을 때 "한 번도 안 뜸"이라고 거짓말하게 되고,
 *  운영자를 "설정이 안 됐나?" 하는 엉뚱한 길로 보낸다. 약한 주장(`stopped`)
 *  으로 낙착시킨다 — 어느 쪽이든 화면이 말할 핵심은 "응답 없음"으로 같다.
 */
function deriveServiceState(port, live, observed) {
  if (port === null) return 'unknown';   // liveness 를 확인하지 않는 논리 계층
  if (live === null) return 'unknown';   // 확인 못 함 (확인 실패 ≠ 죽음)
  if (live === true) return 'up';
  return 'stopped';
}

function normalizeService(s) {
  const port = num(s.port);
  const live = typeof s.live === 'boolean' ? s.live : null;
  const observed = typeof s.observed === 'boolean' ? s.observed : null;
  const given = typeof s.state === 'string' && SERVICE_STATES.includes(s.state) ? s.state : null;
  return {
    id: String(s.id ?? ''),
    label: String(s.label || s.id || ''),
    port, live, observed,
    declared: !!s.declared,
    spanCount: num(s.span_count),
    spanNames: Array.isArray(s.span_names) ? s.span_names : [],
    state: given ?? deriveServiceState(port, live, observed),
    stateFromSource: given !== null,
    lastSpanAt: s.last_span_at ? String(s.last_span_at) : null,
    // 재기동 명령이 없는 논리 서비스(ontology/llm)가 있다 — 빈 문자열로 뭉개지 않는다
    restartCmd: s.restart_cmd ? String(s.restart_cmd) : null,
    // 계약상 null 없음. 모르면 false — "감독됨"이라 거짓말하는 쪽이 더 위험하다
    supervised: s.supervised === true,
  };
}

function serviceName(svc) {
  return svc.port !== null ? `${svc.label} (:${svc.port})` : svc.label;
}

/**
 * 서비스 하나를 문장으로 옮긴다. 4개 state 각각 다른 말을 해야 한다 —
 * "일부 응답 없음" 한 문장으로 뭉개면 읽어도 할 일이 생기지 않는다.
 *
 * @returns {{tone, badge, title, what, action, supervision, lastSeen, outage}}
 */
export function describeService(svc, nowMs) {
  const lastSeen = formatUtc(svc.lastSpanAt);
  const t = svc.lastSpanAt ? Date.parse(svc.lastSpanAt) : NaN;
  // 🎯 숫자를 지어내지 않는다 — 마지막 관측이 없으면 경과도 없다
  const outage = Number.isFinite(t) ? outageLabel(nowMs - t) : null;

  if (svc.state === 'up') {
    return {
      tone: 'mute', badge: 'live', title: `${serviceName(svc)} 가동`,
      what: lastSeen ? `마지막 관측 ${lastSeen}` : '이 기간에 귀속된 관측이 없습니다',
      action: null, supervision: null, lastSeen, outage,
    };
  }
  if (svc.state === 'unknown') {
    return svc.port === null
      ? {
        tone: 'mute', badge: 'n/a', title: `${svc.label} — 가동 판정 대상 아님`,
        what: '포트가 없는 논리 구성요소입니다 — 가동 판정 대상이 아닙니다',
        action: null, supervision: null, lastSeen, outage,
      }
      : {
        tone: 'unknown', badge: '확인 못 함', title: `${serviceName(svc)} 가동 여부 확인 실패`,
        // 확인 실패를 정상으로 접으면 장애가 조용히 숨는다
        what: '확인하지 못했습니다 — 정상이라는 뜻도, 죽었다는 뜻도 아닙니다',
        action: svc.restartCmd ? `확인 후 재기동: ${svc.restartCmd}` : null,
        supervision: null, lastSeen, outage,
      };
  }

  // stopped / never_started — 둘 다 down 이지만 사람이 할 판단이 다르다
  const what = svc.state === 'stopped'
    ? (outage
      ? `${outage}째 정지 — 마지막 관측 ${lastSeen}`
      : '정지 — 마지막 관측 없음, 언제부터인지 알 수 없습니다')
    : `선택한 기간 안에 기동 흔적이 없습니다 — 기간을 넓히면 그 전에 돌았을 수 있습니다`;

  return {
    tone: 'crit',
    badge: 'down',
    title: `${serviceName(svc)} 응답 없음`,
    what,
    action: svc.restartCmd
      ? `재기동: ${svc.restartCmd}`
      : '재기동 명령이 정의되지 않았습니다 — 사람이 경로를 찾아야 합니다',
    supervision: svc.supervised
      ? '감독됨 — 감독자(launchd)가 자동 재기동합니다'
      : '자동 재기동 없음 — 직접 띄우지 않으면 계속 멈춰 있습니다',
    lastSeen, outage,
  };
}

/**
 * 토폴로지 원문 → 서비스 상태 판정 묶음.
 *
 * ⚠️ 원문(source state)을 받는다. `adminSources.deriveServices` 는 계약의 신규
 *    4필드를 떨어뜨리기 때문에 그 출력으로는 이 판정을 만들 수 없다.
 *    `upCount`/`ported` 는 기존 계산(`port!==null` 중 `live===true`)과 정확히
 *    같은 집합이라 두 화면의 숫자가 갈릴 수 없다.
 *
 * @returns {null | {services, ported, portedCount, upCount, uncheckedCount,
 *                   down, allUp, summary, derivedStateCount}}
 *   null = 판정 원천을 읽을 수 없음 (0 도 "정상"도 아니다)
 */
export function classifyServiceHealth(topologyState, nowMs = Date.now()) {
  if (!readable(topologyState)) return null;
  const raw = Array.isArray(topologyState.data.services) ? topologyState.data.services : [];
  const services = raw.map(normalizeService).map((s) => ({ ...s, ...describeService(s, nowMs) }));

  const ported = services.filter((s) => s.port !== null);
  const upCount = ported.filter((s) => s.state === 'up').length;
  const uncheckedCount = ported.filter((s) => s.state === 'unknown').length;

  const down = services
    .filter((s) => s.state === 'stopped' || s.state === 'never_started')
    // 오래 멈춘 것부터. 마지막 관측이 없는 것(기간 불명)은 맨 뒤 — 없는 순위를 지어내지 않는다
    .sort((a, b) => {
      const ta = a.lastSpanAt ? Date.parse(a.lastSpanAt) : NaN;
      const tb = b.lastSpanAt ? Date.parse(b.lastSpanAt) : NaN;
      const va = Number.isFinite(ta), vb = Number.isFinite(tb);
      if (va && vb && ta !== tb) return ta - tb;
      if (va !== vb) return va ? -1 : 1;
      return a.id.localeCompare(b.id);
    });

  return {
    services, ported,
    portedCount: ported.length,
    upCount, uncheckedCount,
    down,
    allUp: down.length === 0 && uncheckedCount === 0,
    // 다운이 여러 개면 전부 나열한다 — 하나로 뭉개면 두 번째가 안 보인다
    summary: down.length === 0
      ? (uncheckedCount > 0 ? `${uncheckedCount}개는 확인하지 못했습니다` : '전부 응답')
      : `${down.map((s) => s.label).join(' · ')} 응답 없음`,
    // 백엔드가 아직 state 를 안 보내 유도한 개수 — 근거의 출처를 숨기지 않는다
    derivedStateCount: services.filter((s) => !s.stateFromSource).length,
  };
}

// ══════════════════════════════════════════════════════════════
// 드리프트 항목 — "왜 못 부르는가"를 사람 문장으로
//
// 🎯 왜 이 블록이 생겼나 (2026-08-17)
//   화면은 "등록됐지만 부를 수 없는 에이전트 4개" 라고만 말하고 이름 4개를
//   나열했다. 클릭해도 아무 일이 없었다. 왜 못 부르는지·무엇을 고쳐야 하는지·
//   코드가 어디 있는지가 전부 빠져 있어서 읽어도 할 일이 생기지 않았다.
//   실제로 조사해 보니 4개 중 3개는 `status=retired`(의도된 은퇴 — 결함이
//   아니다)였고 1개만 진짜 결함(레지스트리 class_name ↔ 파일 실제 클래스
//   불일치)이었다. **의도된 은퇴를 critical 로 계속 띄우면 경보 피로가 생기고
//   진짜 결함 1건이 묻힌다.** FORGE 를 5일 18시간 놓쳤던 것과 같은 실패 방식이다.
//
// 🎯 판정은 여기서 만들지 않는다
//   `cause`·`reason`·`evidence`·`remedy` 는 ACP 가 로드 시점에 기록하고 Pulse 가
//   결정론적으로 붙여 보낸다(load_report_contract.md). 여기서는 고르고·문장으로
//   옮긴다. 특히 **remedy 를 프론트에서 지어내지 않는다** — 조치는 판정이다.
//
// 🎯 모르면 지어내지 않는다
//   `cause == "unknown"` 이거나 `evidence == null` 이면 그렇다고 적는다.
//   빈 패널을 띄우면 "문제 없음"으로 오독된다 (모름 ≠ 없음).
// ══════════════════════════════════════════════════════════════

/** ACP `outcome` 5개 + 보고되지 않음. 이 밖의 철자는 믿지 않는다. */
export const DRIFT_CAUSES = [
  'loaded', 'skipped_retired', 'failed_class_not_found', 'failed_module_missing',
  'failed_other', 'unknown',
];

/** 계약 ③의 요구 문구 — 원인도 근거도 없을 때 화면이 반드시 말해야 하는 말 */
const UNREPORTED = 'ACP 가 이유를 보고하지 않음';

const CAUSE_META = {
  loaded: { label: '정상 등록됨', tone: 'mute' },
  // 결함이 아니다 — 이 문장이 없으면 은퇴 3건이 장애로 읽힌다
  skipped_retired: { label: '수명주기 상태로 건너뜀 — 의도된 은퇴', tone: 'mute' },
  failed_class_not_found: { label: '클래스를 찾을 수 없음', tone: 'crit' },
  failed_module_missing: { label: '모듈 파일이 없음', tone: 'crit' },
  failed_other: { label: '그 밖의 로드 실패', tone: 'crit' },
  // 모름은 '괜찮음'이 아니다 — tone 을 crit 도 mute 도 아닌 것으로 둔다
  unknown: { label: UNREPORTED, tone: 'unknown' },
};

function text(v) {
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/** 비교용 정규화 — 공백·괄호·구두점을 지운다 (같은 말인지만 보면 된다) */
function strip(s) {
  return String(s ?? '').replace(/[\s()[\]·,.:;—–\-_/]/g, '').toLowerCase();
}

/**
 * 사유가 라벨이 이미 한 말을 되풀이할 뿐인가.
 *
 * 라이브에서 은퇴 행이 이렇게 나왔다:
 *   `수명주기 상태로 건너뜀 — 의도된 은퇴 — 수명주기 상태로 건너뜀 (status=retired)`
 * 라벨과 사유가 같은 말이라 한 줄에 두 번 찍힌 것이다.
 *
 * ⚠️ 원인 enum 으로 끄지 않는다. 사유가 실제로 새 정보를 담고 있으면
 *    (예: 승인번호) 은퇴 행이라도 남겨야 한다. **내용으로 판정한다** —
 *    사유에서 라벨의 앞 어구와 상태 원문을 지우고 남는 게 없으면 되풀이다.
 *    `failed_class_not_found` 의 사유는 ACP 원문이라 지워지지 않고 그대로 남는다.
 */
function reasonRepeatsLabel(label, reason, status) {
  if (!reason) return false;
  const head = strip(String(label).split(/[—–(]/)[0]);
  let rest = strip(reason);
  if (head && rest.includes(head)) rest = rest.replace(head, '');
  else return false;                       // 라벨의 어구가 아예 없으면 다른 말이다
  if (status) rest = rest.replace(`status=${strip(status)}`, '').replace(strip(status), '');
  return rest === '';
}

/**
 * evidence 원문 → 대조 가능한 형태. `actual_classes: []` 는 "없음"이 아니라 "확인 안 됨".
 *
 * ⚠️ `skipped_retired` 는 **로드를 시도조차 하지 않았다.** 클래스 대조는 일어난
 *    적이 없으므로 `기대 X ↔ 실제 확인되지 않음` 을 쓰면 "검사했는데 확인이
 *    안 됐다"로 읽히고, 멀쩡한 은퇴 에이전트를 두고 클래스를 파고들게 만든다.
 *    이 원인에서 근거는 **수명주기 상태**여야 한다.
 */
function normalizeEvidence(ev, cause) {
  if (!ev || typeof ev !== 'object') return null;

  if (cause === 'skipped_retired') {
    const filePath = text(ev.file_path);
    const status = text(ev.status);
    return {
      kind: 'lifecycle',
      // 시도한 적 없는 대조는 데이터에 있어도 내보내지 않는다
      expected: null, actual: [], expectedLabel: null, actualLabel: null,
      actualUnknown: false, comparison: null,
      filePath, status,
      statement: status ? `레지스트리 상태 ${status} — 로드를 시도하지 않았다` : null,
      // 상태를 모르면 근거로 말할 것이 없다 (없는 사실을 지어내지 않는다)
      empty: status === null,
    };
  }

  const expected = text(ev.expected_class);
  const actual = (Array.isArray(ev.actual_classes) ? ev.actual_classes : [])
    .filter((c) => typeof c === 'string' && c.trim() !== '');
  const filePath = text(ev.file_path);
  const status = text(ev.status);

  // ⚠️ `[]` 를 "실제 클래스가 없다"로 옮기면 ACP 가 확인하지 못한 것을 사실로
  //    둔갑시킨다. 계약이 명시한 대로 "확인 안 함/못 함"으로 적는다.
  const actualLabel = actual.length ? actual.join(', ') : '확인되지 않음';
  const expectedLabel = expected ?? '레지스트리에 class_name 이 없음';
  const comparison = expected || actual.length
    ? `기대 ${expectedLabel} ↔ 실제 ${actualLabel}`
    : null;

  return {
    kind: 'class',
    expected, actual, filePath, status,
    expectedLabel, actualLabel,
    actualUnknown: actual.length === 0,
    comparison,
    statement: null,
    // 대조할 것이 하나도 없으면 객체만 있고 내용은 빈 것이다
    empty: comparison === null && filePath === null && status === null,
  };
}

/**
 * 드리프트 항목 하나를 펼침 패널의 4가지(원인·근거·조치·코드 위치)로 옮긴다.
 *
 * @returns {{id, detail, cause, rawCause, causeLabel, tone, reason, reasonRedundant,
 *            evidence, evidenceNote, remedy, remedyNote,
 *            filePath, filePathNote, unreported, note}}
 */
export function describeDriftItem(item) {
  const it = item && typeof item === 'object' ? item : {};
  const rawCause = text(it.cause);
  // 계약 밖 철자를 그대로 믿으면 없는 원인을 화면이 단언하게 된다
  const cause = rawCause && DRIFT_CAUSES.includes(rawCause) ? rawCause : 'unknown';
  const meta = CAUSE_META[cause];

  const evidence = normalizeEvidence(it.evidence, cause);
  const reason = text(it.reason);
  // remedy 는 Pulse 가 cause 별로 만든 결정론적 문장이다. 없으면 없는 대로 둔다.
  const remedy = text(it.remedy);
  const filePath = evidence ? evidence.filePath : null;

  const evidenceNote = evidence === null
    ? `${UNREPORTED} — 대조할 근거가 없습니다`
    : (evidence.empty ? `${UNREPORTED} — 근거가 비어 있습니다` : null);

  const unreported = cause === 'unknown' || evidence === null || evidence.empty;

  return {
    id: String(it.id ?? ''),
    detail: text(it.detail),
    cause,
    rawCause: rawCause && rawCause !== cause ? rawCause : null,
    causeLabel: meta.label,
    tone: meta.tone,
    reason,
    // 라벨이 이미 한 말이면 화면에서 한 번 더 찍지 않는다 (버리지는 않는다)
    reasonRedundant: reasonRepeatsLabel(meta.label, reason, evidence ? evidence.status : null),
    evidence: evidence && !evidence.empty ? evidence : null,
    evidenceNote,
    remedy,
    remedyNote: remedy
      ? null
      : (cause === 'failed_other'
        ? '원인이 특정되지 않아 조치가 제시되지 않았습니다'
        : '권고 조치가 보고되지 않았습니다'),
    filePath,
    filePathNote: filePath ? null : '코드 위치를 특정하지 못했습니다',
    unreported,
    note: unreported ? UNREPORTED : null,
  };
}

/**
 * 그룹의 심각도 → 표시 무게와 순서.
 *
 * ⚠️ `info`(의도적으로 은퇴됨)를 critical 과 같은 무게로 그리면 이 작업의
 *    목적(경보 피로 제거)이 사라진다. 반대로 **모르는 severity 를 조용히
 *    접어서도 안 된다** — 모름은 '괜찮음'이 아니다.
 */
const GROUP_SEVERITY = {
  critical: { tone: 'crit', rank: 0 },
  warning: { tone: 'warn', rank: 1 },
  info: { tone: 'info', rank: 2 },
};

export function describeDriftGroup(group) {
  const severity = text(group?.severity) ?? 'unknown';
  const meta = GROUP_SEVERITY[severity] ?? { tone: 'unknown', rank: 1.5 };
  return {
    severity,
    tone: meta.tone,
    rank: meta.rank,
    // 조용히 그려도 되는 것은 "결함이 아니다"가 판정된 경우뿐이다
    quiet: severity === 'info',
  };
}

// ══════════════════════════════════════════════════════════════
// 렌즈 — 운영자의 세 질문. 렌즈 하나당 축 하나.
// ══════════════════════════════════════════════════════════════

/** 렌즈 정의는 표시 쪽과 공유한다 (라벨을 두 곳에 쓰지 않기 위해) */
export const LENSES = [
  { id: 'latency', label: '무엇이 느린가', axis: '평균 응답 시간' },
  { id: 'failure', label: '무엇이 실패하는가', axis: '실패 건수' },
  { id: 'idle', label: '무엇이 안 쓰이는가', axis: '마지막 호출 이후 경과' },
];

const TOP_N = 12;

/**
 * 느린 순 — 축은 평균 응답 시간 하나.
 * 호출 수는 **막대로 그리지 않고 숫자로만** 둔다. 축을 두 개 쓰면
 * 어느 쪽이 긴 건지 눈이 헷갈린다.
 */
export function buildLatencyView(rows, { topN = TOP_N } = {}) {
  if (rows === null) return null;
  const measured = rows.filter((r) => r.avgMs !== null);
  const unmeasured = rows.filter((r) => r.avgMs === null);
  const sorted = [...measured].sort((a, b) => b.avgMs - a.avgMs);
  const shown = sorted.slice(0, topN);
  return {
    id: 'latency',
    rows: shown.map((r) => ({ ...r, band: classifyLatency(r.avgMs), value: r.avgMs })),
    max: shown.length ? shown[0].avgMs : null,
    hiddenCount: Math.max(0, sorted.length - shown.length),
    unmeasuredCount: unmeasured.length,
    // 얼마나 심각한가 — 기본 렌즈 선택에 쓴다
    severity: sorted.filter((r) => classifyLatency(r.avgMs).tone === 'crit').length,
    empty: measured.length === 0
      ? { title: '지연이 기록된 에이전트가 없습니다', detail: '호출은 있었지만 소요 시간이 남지 않았습니다 — 계측 공백입니다.' }
      : null,
  };
}

/**
 * 실패 — 축은 실패 건수 하나.
 * 실패가 0 일 때 백지로 두지 않는다. "무엇을 근거로 0 이라 말하는지"를 적는다.
 */
export function buildFailureView(rows, execution) {
  if (rows === null) return null;
  const failing = rows.filter((r) => (r.errors ?? 0) > 0)
    .sort((a, b) => (b.errors ?? 0) - (a.errors ?? 0));
  const observedCalls = execution?.totalCalls ?? null;
  return {
    id: 'failure',
    rows: failing.map((r) => ({
      ...r, band: { id: 'fail', tone: 'crit', label: '실패' }, value: r.errors,
    })),
    max: failing.length ? (failing[0].errors ?? 0) : null,
    hiddenCount: 0,
    severity: failing.length,
    empty: failing.length === 0
      ? {
        title: '관측된 실패 없음',
        detail: observedCalls === null
          ? '다만 총 호출 수를 읽을 수 없어 "무엇에 대해 0 인지" 말할 수 없습니다.'
          : `관측된 ${observedCalls}건 중 실패로 기록된 호출이 없습니다. 기록되지 않은 실패까지 없다는 뜻은 아닙니다.`,
      }
      : null,
  };
}

/**
 * 유휴 — 축은 마지막 호출 이후 경과 시간 하나.
 *
 * 두 종류를 구분한다. 뭉치면 둘 다 안 보인다:
 *   ① 한 번도 관측 안 됨 — ACP 명부에 있는데 이 기간 호출 0.
 *      (Pulse drift `agents_live_not_observed` 와 같은 판정. 명부가 있으면 쓴다)
 *   ② 오래전에만 호출됨 — 관측은 됐지만 마지막 호출이 오래됐다.
 */
export function buildIdleView(rows, agents, nowMs, { topN = TOP_N, staleAfterMs = 24 * 3600 * 1000 } = {}) {
  if (rows === null) return null;
  const observed = new Set(rows.map((r) => r.id));
  const neverCalled = (Array.isArray(agents) ? agents : [])
    .map((a) => a.agent_id)
    .filter((id) => id && !observed.has(id));

  const stale = rows
    .filter((r) => r.lastCalled && !UNATTRIBUTED_IDS.has(r.id))
    .map((r) => ({ ...r, sinceMs: nowMs - Date.parse(r.lastCalled) }))
    .filter((r) => Number.isFinite(r.sinceMs) && r.sinceMs >= staleAfterMs)
    .sort((a, b) => b.sinceMs - a.sinceMs);
  const shown = stale.slice(0, topN);

  return {
    id: 'idle',
    rows: shown.map((r) => ({ ...r, band: { id: 'idle', tone: 'mute', label: '유휴' }, value: r.sinceMs })),
    max: shown.length ? shown[0].sinceMs : null,
    hiddenCount: Math.max(0, stale.length - shown.length),
    neverCalledCount: neverCalled.length,
    neverCalled: neverCalled.slice(0, 40),
    neverCalledTruncated: neverCalled.length > 40,
    severity: neverCalled.length,
    empty: stale.length === 0 && neverCalled.length === 0
      ? { title: '유휴 에이전트 없음', detail: '명부의 모든 에이전트가 이 기간에 호출됐습니다.' }
      : null,
  };
}

/**
 * 기본 렌즈 — 문제가 있는 쪽을 먼저 연다.
 * 대시보드가 매번 같은 화면으로 열리면 사람이 탭을 안 바꾼다.
 * 우선순위: 실패 > 매우 느림 > 유휴.
 */
export function pickDefaultLens(views) {
  if (views.failure && views.failure.severity > 0) return 'failure';
  if (views.latency && views.latency.severity > 0) return 'latency';
  if (views.idle && views.idle.severity > 0) return 'idle';
  return 'latency';
}

// ══════════════════════════════════════════════════════════════
// 헤드라인 — 화면에서 가장 큰 글자 하나
//
// 카드 12개를 같은 크기로 늘어놓으면 위계가 없다. 무엇부터 볼지
// 사람이 매번 스스로 정해야 한다. 가장 심각한 사실 하나를 먼저 말한다.
// ══════════════════════════════════════════════════════════════

export function leadFinding({ deadSources, topology, serviceHealth, drift, execution, rows, recon, gap }) {
  // ① 판정 자체를 못 하는 상태가 가장 위. 아래 모든 숫자를 믿을 수 없다.
  if (deadSources && deadSources.length > 0) {
    return {
      tone: 'unknown',
      title: '시스템 상태를 판정할 수 없습니다',
      detail: `LogosPulse 판정 원천 ${deadSources.length}개를 읽지 못했습니다 — 아래 수치는 불완전합니다.`,
      evidence: deadSources.map((d) => d.name).join(', '),
    };
  }
  // ② 서비스가 죽었다 — 이름·경과·조치를 함께 말한다
  //
  // 🎯 여기가 FORGE 를 5일 18시간 놓쳤던 자리다. 예전 문구는 "서비스 1개가
  //    응답하지 않습니다" 뿐이었다 — 어느 서비스인지·언제부터인지·무엇을 하면
  //    되는지가 전부 빠져 있어서 읽어도 할 일이 생기지 않았다.
  if (serviceHealth && serviceHealth.down.length > 0) {
    const d = serviceHealth.down;
    const first = d[0];
    const single = d.length === 1;
    return {
      tone: 'crit',
      title: single
        ? `${first.title.replace(/\s*응답 없음$/, '')} 가 응답하지 않습니다`
        : `서비스 ${d.length}개가 응답하지 않습니다 — ${d.map((s) => s.label).join(', ')}`,
      detail: single
        ? `${first.what} · ${first.supervision}`
        : `가장 오래 멈춘 것은 ${first.label} — ${first.what}. 이 서비스를 거치는 요청은 전부 실패합니다.`,
      // evidence 는 화면에서 등폭으로 그려진다 — 그대로 복사해 실행할 수 있는 명령을 둔다
      evidence: d.map((s) => `${s.label}: ${s.restartCmd ?? '재기동 명령 없음'}`).join('  ·  '),
    };
  }
  // ②' serviceHealth 를 못 받은 호출자 — 최소한 죽었다는 사실은 말한다
  const down = (topology ?? []).filter((s) => s.live === false);
  if (down.length > 0) {
    return {
      tone: 'crit',
      title: `서비스 ${down.length}개가 응답하지 않습니다`,
      detail: '포트가 열려 있지 않습니다. 이 서비스를 거치는 요청은 전부 실패합니다.',
      evidence: down.map((s) => `${s.label}:${s.port}`).join(', '),
    };
  }
  // ③ 레지스트리에 있는데 런타임에 없는 에이전트 — 고르면 부를 수 없다
  const ghost = drift?.groups?.find((g) => g.id === 'agents_registered_not_live' && g.count > 0);
  if (ghost) {
    return {
      tone: 'crit',
      title: `등록됐지만 부를 수 없는 에이전트 ${ghost.count}개`,
      detail: '오케스트레이터가 고르더라도 ACP 런타임에 없어 실행되지 않습니다.',
      evidence: (ghost.items ?? []).slice(0, 4).map((i) => i.id).join(', '),
    };
  }
  // ④ 실패
  if (recon && recon.observedErrors > 0) {
    const worst = recon.failingAgents[0];
    return {
      tone: 'crit',
      title: `실패 ${recon.observedErrors}건 — ${worst.id}`,
      detail: recon.misleading
        ? '요약 성공률은 100% 로 보이지만 반올림이 삼킨 것입니다. 실패는 실재합니다.'
        : '실패로 기록된 호출이 있습니다.',
      evidence: recon.failingAgents.map((r) => `${r.id} ${r.errors}건`).join(', '),
    };
  }
  // ⑤ 사용자를 떠나게 하는 지연
  const stalled = (rows ?? []).filter((r) => classifyLatency(r.avgMs).id === 'stall')
    .sort((a, b) => b.avgMs - a.avgMs);
  if (stalled.length > 0) {
    return {
      tone: 'warn',
      title: `30초 넘게 걸리는 에이전트 ${stalled.length}개`,
      detail: `가장 느린 것은 ${stalled[0].id} — 평균 ${formatMs(stalled[0].avgMs)}. 이 구간에서 사용자는 창을 떠납니다.`,
      evidence: stalled.slice(0, 4).map((r) => `${r.id} ${formatMs(r.avgMs)}`).join(', '),
    };
  }
  // ⑥ 비용의 대부분이 어느 에이전트 것인지 모른다
  if (gap && gap.costPct !== null && gap.costPct >= 50) {
    return {
      tone: 'warn',
      title: `비용의 ${gap.costPct}% 가 어느 에이전트 것인지 알 수 없습니다`,
      detail: '멀티 에이전트 실행이 하위 에이전트로 분해되지 않고 한 줄로 기록됩니다.',
      evidence: gap.hiddenCost.slice(0, 3).map((c) => `${c.id} ${formatCost(c.costUsd)}`).join(', '),
    };
  }
  // ⑦ 이상 없음 — 다만 무엇을 근거로 그렇게 말하는지 붙인다
  return {
    tone: 'ok',
    title: '두드러진 이상 없음',
    detail: execution
      ? `관측된 ${formatCompact(execution.totalCalls)}건에서 실패·정지·서비스 중단이 발견되지 않았습니다.`
      : '다만 실행 판정을 읽지 못해 근거가 비어 있습니다.',
    evidence: null,
  };
}

// ══════════════════════════════════════════════════════════════
// 형식
// ══════════════════════════════════════════════════════════════

/** 시간은 자릿수가 아니라 사람이 읽는 단위로. null → '—' (모름) */
export function formatMs(ms) {
  const v = num(ms);
  if (v === null) return '—';
  if (v < 1) return '<1ms';
  if (v < 1000) return `${Math.round(v)}ms`;
  if (v < 60000) return `${(v / 1000).toFixed(v < 10000 ? 1 : 0)}초`;
  const m = Math.floor(v / 60000);
  const s = Math.round((v % 60000) / 1000);
  return s ? `${m}분 ${s}초` : `${m}분`;
}

export function formatCost(usd) {
  const v = num(usd);
  if (v === null) return '—';
  if (v === 0) return '$0';
  if (v < 0.01) return `$${v.toFixed(4)}`;
  if (v < 1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

export function formatCompact(n) {
  const v = num(n);
  if (v === null) return '—';
  if (v < 1000) return String(v);
  if (v < 1000000) return `${(v / 1000).toFixed(v < 10000 ? 1 : 0)}K`;
  return `${(v / 1000000).toFixed(1)}M`;
}

/**
 * 장애 지속 시간. `elapsedLabel` 과 달리 **모르면 null 을 돌려준다** —
 * '—' 를 문장에 끼워 넣으면 "— 째 정지" 같은 말이 만들어지고,
 * 0 을 돌려주면 없는 기간을 지어내게 된다.
 */
export function outageLabel(deltaMs) {
  const v = num(deltaMs);
  if (v === null || v < 0) return null;
  const min = Math.floor(v / 60000);
  if (min < 1) return '1분 미만';
  if (min < 60) return `${min}분`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}시간`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `${d}일 ${rh}시간` : `${d}일`;
}

/** ISO → `YYYY-MM-DD HH:MM UTC`. 지역 시간대로 옮기면 로그와 대조가 안 된다. */
export function formatUtc(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

/**
 * 갱신 신선도 — 화면 머리에 붙는 "언제 본 화면인가".
 *
 * `elapsedLabel` 과 달리 **초 단위까지 말한다.** 30초 주기 갱신을 "방금"으로
 * 뭉개면 멈춘 화면과 살아 있는 화면이 같은 말을 하게 된다.
 * 모르면 null — '—초 전' 같은 문장을 만들지 않는다.
 */
export function freshnessLabel(deltaMs) {
  const v = num(deltaMs);
  if (v === null || v < 0) return null;
  const sec = Math.floor(v / 1000);
  if (sec < 60) return `${sec}초 전 갱신`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}분 전 갱신`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}시간 전 갱신`;
  return `${Math.floor(h / 24)}일 전 갱신`;
}

export function elapsedLabel(deltaMs) {
  const v = num(deltaMs);
  if (v === null) return '—';
  if (v < 0) return '방금';
  const min = Math.floor(v / 60000);
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}시간 전`;
  const d = Math.floor(h / 24);
  return `${d}일 전`;
}

// ══════════════════════════════════════════════════════════════
// 스파크라인 — "나빠지고 있는가"
//
// 축은 하나(호출 수). 지연을 같은 그림에 겹치면 이중 축이 되고,
// 두 선의 높낮이를 비교할 수 없게 된다.
// ══════════════════════════════════════════════════════════════

/**
 * @returns {null | {path, area, max, last, points}} 점이 2개 미만이면 null
 *   (선은 최소 두 점이 있어야 추세다. 한 점을 선으로 그리면 없는 추세를 지어낸다)
 */
export function sparkline(points, w, h, key = 'calls') {
  if (!Array.isArray(points)) return null;
  const vals = points.map((p) => num(p[key])).filter((v) => v !== null);
  if (vals.length < 2) return null;
  const max = Math.max(...vals, 1);
  const step = w / (vals.length - 1);
  const y = (v) => h - (v / max) * h;
  const coords = vals.map((v, i) => [Math.round(i * step * 10) / 10, Math.round(y(v) * 10) / 10]);
  const path = coords.map(([x, yy], i) => `${i === 0 ? 'M' : 'L'}${x} ${yy}`).join(' ');
  const area = `${path} L${coords[coords.length - 1][0]} ${h} L0 ${h} Z`;
  return { path, area, max, last: vals[vals.length - 1], points: coords };
}

// ══════════════════════════════════════════════════════════════
// Zone A — 상태 스트립
//
// 🎯 왜 (2026-08-18)
//   섹션 9개가 전부 같은 무게로 세로로 쌓여 있어 "지금 괜찮은가"에 답하려면
//   스크롤해야 했다. 한 줄로 답하게 만든다. 다만 **조용해지는 대가로 사실을
//   잃으면 안 된다** — 그래서 이 함수는 두 가지를 함께 돌려준다:
//     · chips    — 한 줄 요약용 칩 목록
//     · anomalies— 이상 하나하나. 화면은 이걸 접지 않고 펼쳐서 보여준다
//
// ⚠️ `chips` 는 **현재 어느 화면도 렌더하지 않는다** (2026-08-18 서브시스템
//    확장 때 상태 줄이 buildStatusLine 으로 넘어갔다). 지우지 않은 이유는
//    이 필드를 만드는 push 가 tone·anomalies 를 정하는 분기 9곳에 얽혀 있어,
//    필드 하나를 없애자고 현역 판정 로직을 재작성하는 것이 위험 대비 이득이
//    나쁘기 때문이다. **살아있다고 오해하지 말 것** — 쓰려면 배선부터 확인하라.
//
// 🎯 뭉개지 않는다
//   다운이 2개면 항목도 2개다. "서비스 일부 응답 없음" 한 줄로 합치면
//   두 번째 서비스가 화면에서 사라진다 (FORGE 를 5일 놓쳤던 실패 방식).
//
// 🎯 판정을 새로 만들지 않는다
//   critical·유령 수는 Pulse drift 판정을 그대로 읽는다. 여기서 세면
//   같은 사실에 대한 두 번째 장부가 생긴다.
// ══════════════════════════════════════════════════════════════

const TONE_RANK = { crit: 0, unknown: 1, warn: 2, info: 3, mute: 4, ok: 5 };

export function buildStatusStrip({ serviceHealth, drift, deadSources, execution, recon }) {
  const dead = Array.isArray(deadSources) ? deadSources : [];
  const chips = [];
  const anomalies = [];

  // ① 판정 원천 자체가 죽었다 — 아래 모든 숫자를 믿을 수 없다
  if (dead.length > 0) {
    chips.push({
      id: 'sources', label: '판정 원천', value: `${dead.length}개 없음`, tone: 'unknown',
      detail: dead.map((d) => d.name).join(', '),
    });
    anomalies.push({
      id: 'sources', tone: 'unknown',
      label: `판정 원천 ${dead.length}개를 읽을 수 없습니다`,
      detail: '해당 영역은 모름으로 표시됩니다 — 0 이나 "이상 없음"이 아닙니다',
      evidence: dead.map((d) => d.name).join(', '),
    });
  }

  // ② 서비스 가동
  if (!serviceHealth) {
    chips.push({ id: 'services', label: '서비스', value: '—', tone: 'unknown', detail: '가동 판정 원천 없음' });
    anomalies.push({
      id: 'services_unknown', tone: 'unknown',
      label: '서비스 가동 여부를 판정할 수 없습니다',
      detail: 'Pulse topology 를 읽지 못했습니다 — 전부 정상이라는 뜻이 아닙니다',
      evidence: null,
    });
  } else {
    const downCount = serviceHealth.down.length;
    chips.push({
      id: 'services', label: '서비스',
      value: `${serviceHealth.upCount}/${serviceHealth.portedCount}`,
      tone: downCount > 0 ? 'crit' : serviceHealth.uncheckedCount > 0 ? 'unknown' : 'mute',
      detail: serviceHealth.summary,
    });
    // 다운은 개별 항목. 화면은 이 항목마다 이름·경과·조치·감독 여부를 그린다
    for (const svc of serviceHealth.down) {
      anomalies.push({
        id: `service:${svc.id}`, tone: 'crit',
        label: svc.title, detail: svc.what, evidence: svc.action, service: svc,
      });
    }
    if (serviceHealth.uncheckedCount > 0) {
      anomalies.push({
        id: 'services_unchecked', tone: 'unknown',
        label: `서비스 ${serviceHealth.uncheckedCount}개는 확인하지 못했습니다`,
        detail: '확인 실패는 정상도 장애도 아닙니다 — 접어두면 장애가 조용히 숨습니다',
        evidence: null,
      });
    }
  }

  // ③ 드리프트 — critical 과 유령(등록됐지만 부를 수 없음)
  if (!drift) {
    chips.push({ id: 'critical', label: 'critical', value: '—', tone: 'unknown', detail: '드리프트 판정 원천 없음' });
    chips.push({ id: 'ghost', label: '유령', value: '—', tone: 'unknown', detail: '드리프트 판정 원천 없음' });
    anomalies.push({
      id: 'drift_unknown', tone: 'unknown',
      label: '드리프트를 판정할 수 없습니다',
      detail: '선언과 실측이 일치하는지 알 수 없습니다',
      evidence: null,
    });
  } else {
    const ghost = (drift.groups ?? []).find((g) => g.id === 'agents_registered_not_live');
    const ghostCount = ghost ? ghost.count : 0;
    chips.push({
      id: 'critical', label: 'critical', value: String(drift.criticalCount),
      tone: drift.criticalCount > 0 ? 'crit' : 'mute',
      detail: `드리프트 전체 ${drift.totalCount}건`,
    });
    chips.push({
      id: 'ghost', label: '유령', value: String(ghostCount),
      tone: ghostCount > 0 ? 'crit' : 'mute',
      detail: '등록됐지만 ACP 런타임에 없어 부를 수 없는 에이전트',
    });
    if (drift.criticalCount > 0) {
      anomalies.push({
        id: 'drift_critical', tone: 'crit',
        label: `critical 드리프트 ${drift.criticalCount}건`,
        detail: '오케스트레이터가 고르더라도 실행되지 않습니다 — 아래 드리프트에서 항목별 원인을 펼칠 수 있습니다',
        evidence: null,
      });
    }
    if ((drift.unavailableSources ?? []).length > 0) {
      anomalies.push({
        id: 'drift_partial', tone: 'unknown',
        label: `드리프트 하위 원천 ${drift.unavailableSources.length}개를 읽지 못했습니다`,
        detail: '이 판정은 불완전합니다',
        evidence: null,
      });
    }
  }

  // ④ 실패 — 요약 성공률이 반올림으로 삼킨 경우를 여기서 드러낸다
  if (recon) {
    if (recon.observedErrors === null) {
      anomalies.push({
        id: 'failures_unknown', tone: 'unknown',
        label: '실패 건수를 판정할 수 없습니다',
        detail: '에이전트별 실행 기록을 읽지 못했습니다 — 실패 0 이라는 뜻이 아닙니다',
        evidence: null,
      });
    } else if (recon.observedErrors > 0) {
      anomalies.push({
        id: 'failures', tone: 'crit',
        label: `실패 ${recon.observedErrors}건`,
        detail: recon.misleading
          ? `요약 성공률은 ${recon.summaryPct}% 로 보이지만 반올림이 삼킨 것입니다 — 실패는 실재합니다`
          : '실패로 기록된 호출이 있습니다',
        evidence: (recon.failingAgents ?? []).map((r) => `${r.id} ${r.errors}건`).join(', ') || null,
      });
    }
  }

  anomalies.sort((a, b) => (TONE_RANK[a.tone] ?? 9) - (TONE_RANK[b.tone] ?? 9));

  const tone = anomalies.length === 0
    ? 'ok'
    : anomalies.reduce((worst, a) => ((TONE_RANK[a.tone] ?? 9) < (TONE_RANK[worst] ?? 9) ? a.tone : worst), 'ok');

  return {
    chips,
    tone,
    quiet: anomalies.length === 0,
    anomalies,
    // 조용할 때도 "무엇을 봤길래 정상인가"를 남긴다. 근거는 지어내지 않는다.
    basis: execution ? `관측 ${formatCompact(execution.totalCalls)}건 기준` : null,
  };
}

// ══════════════════════════════════════════════════════════════
// 서브시스템 8칸 · 손봐야 할 것 — GET /api/v1/system/subsystems
//
// 🎯 왜 (2026-08-18, subsystems_contract.md)
//   Overview 가 Pulse 의 **dashboard·drift 두 원천만** 읽고 있었다. 나머지
//   6개를 올려보니 기존 1위(실행 실패 6건)보다 큰 문제가 둘 있었다:
//   GNN+RL 채택률 0%(1,028 선택 전부 fallback), 병렬 검증 5/10 실패.
//   둘 다 화면에 **아예 없던** 사실이다. FORGE 가 5일 18시간 멈췄을 때
//   화면이 침묵한 이유도 같다 — 생성 원천을 읽지 않았다.
//
// 🎯 판정은 여기서 만들지 않는다
//   state·value·reading·정렬은 전부 Pulse 가 정해 보낸다. 숫자 포맷(천단위
//   쉼표·퍼센트)도 Pulse 가 정한다 — 프론트가 다시 계산하면 두 번째 장부가 된다.
//   여기서 하는 일은 셋뿐이다: **파이프라인 순서로 세우고 · 모름을 모름이라
//   적고 · 누적을 누적이라 적는다.**
//
// 🎯 시간 창이 섞인다 (이 블록의 핵심 주의)
//   8개 원천 중 `decisions`·`test_runs`·`learning` 셋은 기간 파라미터가 없다.
//   상단에 "7일"이라 써두고 그대로 놓으면 24시간으로 바꿔도 그 셋은 안 변한다.
//   `scope: "cumulative"` 를 화면에 **눈에 보이게** 표시하지 않으면 화면이 거짓말한다.
// ══════════════════════════════════════════════════════════════

/**
 * 파이프라인 순서 — 계약이 고정한 8칸. **원천이 죽어도 이 골격은 남는다.**
 * (빈 화면은 "이상 없음"으로 오독된다. 8칸을 모름으로 세워 둔다.)
 *
 * `idleLabel` — 같은 `idle` 이라도 사람이 읽을 말이 다르다. 생성 0건은
 * "유휴"지만 연합 기관 0은 "미연결"이다 (승인된 시안 그대로).
 */
export const SUBSYSTEM_SKELETON = [
  { id: 'ontology', label: '계획', order: 1 },
  { id: 'acp_server', label: '실행', order: 2 },
  { id: 'llm', label: '모델', order: 3 },
  { id: 'forge', label: '생성', order: 4 },
  { id: 'test_runs', label: '검증', order: 5 },
  { id: 'learning', label: '학습', order: 6 },
  { id: 'harness', label: '하네스', order: 7 },
  { id: 'federation', label: '연합', order: 8, idleLabel: '미연결' },
];

/** 계약 enum. 이 다섯 밖의 철자는 믿지 않는다 — 모르는 상태를 정상으로 접지 않는다. */
export const SUBSYSTEM_STATES = ['critical', 'warning', 'ok', 'idle', 'unknown'];

const SUBSYSTEM_STATE_META = {
  critical: { tone: 'crit', label: '이상' },
  warning: { tone: 'warn', label: '주의' },
  // 정상·유휴는 색을 쓰지 않는다. 정상까지 색칠하면 어긋난 곳이 묻힌다.
  ok: { tone: 'mute', label: '정상' },
  idle: { tone: 'mute', label: '유휴' },
  unknown: { tone: 'unknown', label: '모름' },
};

const UNKNOWN_VALUE = '—';
const UNKNOWN_READING = '원천을 읽지 못했습니다';
const CUMULATIVE_BADGE = '누적';
const CUMULATIVE_NOTE = '누적 표시는 기간 선택과 무관합니다 — 이 원천에는 기간 파라미터가 없습니다';

function isCumulative(scope) {
  return scope === 'cumulative';
}

/** 원천 하나 → 한 칸. `unknown` 은 값도 읽기도 만들지 않는다 (0 으로 낙착 금지) */
function toCell(spec, raw, reasonBySource) {
  const given = raw && typeof raw === 'object' ? raw : null;
  const rawState = given ? text(given.state) : null;
  const state = rawState && SUBSYSTEM_STATES.includes(rawState) ? rawState : 'unknown';
  const meta = SUBSYSTEM_STATE_META[state];
  const unknown = state === 'unknown';
  const scope = given ? text(given.scope) : null;
  const source = given ? text(given.source) : null;
  const cumulative = isCumulative(scope);

  return {
    id: spec.id,
    // 라벨은 계약이 고정한 것이라 원천이 죽어도 남는다
    label: (given && text(given.label)) || spec.label,
    order: spec.order,
    state,
    stateLabel: state === 'idle' && spec.idleLabel ? spec.idleLabel : meta.label,
    tone: meta.tone,
    unknown,
    value: unknown ? UNKNOWN_VALUE : (text(given.value) ?? UNKNOWN_VALUE),
    unit: unknown ? null : text(given.unit),
    reading: unknown ? UNKNOWN_READING : text(given.reading),
    scope,
    cumulative,
    scopeBadge: cumulative ? CUMULATIVE_BADGE : null,
    source,
    // 왜 못 읽었는지는 API 가 `unavailable` 에 실어 보낸다. 버리지 않는다.
    reason: unknown && source ? (reasonBySource.get(source) ?? null) : null,
    // 계약 밖 철자를 받았다는 사실도 숨기지 않는다
    rawState: rawState && rawState !== state ? rawState : null,
  };
}

/**
 * 8칸 조립.
 *
 * @returns {{sourceReadable, period, since, cells, unknownCount, cumulativeCount,
 *            cumulativeNote, unavailable}}
 *   ⚠️ null 을 돌려주지 않는다. 원천이 죽으면 **8칸 전부 모름**이다 —
 *   화면이 비면 사람은 "이상 없음"으로 읽는다.
 */
export function buildSubsystemCells(subsystemsState) {
  const live = readable(subsystemsState) ? subsystemsState.data : null;
  const raw = live && Array.isArray(live.subsystems) ? live.subsystems : [];
  const unavailable = live && Array.isArray(live.unavailable) ? live.unavailable : [];
  const reasonBySource = new Map(
    unavailable
      .filter((u) => u && typeof u === 'object')
      .map((u) => [text(u.source), text(u.reason)]),
  );

  const byId = new Map(raw.filter((s) => s && text(s.id)).map((s) => [String(s.id), s]));
  const cells = SUBSYSTEM_SKELETON.map((spec) => toCell(spec, byId.get(spec.id) ?? null, reasonBySource));

  // 계약 밖 id 가 와도 버리지 않는다 — 모르는 것을 지우면 다음 원천이 조용히 사라진다
  const known = new Set(SUBSYSTEM_SKELETON.map((s) => s.id));
  let extraOrder = SUBSYSTEM_SKELETON.length;
  for (const s of raw) {
    const id = text(s?.id);
    if (!id || known.has(id)) continue;
    extraOrder += 1;
    cells.push(toCell({ id, label: text(s.label) ?? id, order: extraOrder }, s, reasonBySource));
  }

  return {
    sourceReadable: live !== null,
    period: live ? text(live.period) : null,
    since: live ? text(live.since) : null,
    cells,
    unknownCount: cells.filter((c) => c.unknown).length,
    cumulativeCount: cells.filter((c) => c.cumulative).length,
    cumulativeNote: CUMULATIVE_NOTE,
    unavailable: unavailable.map((u) => ({ source: text(u?.source), reason: text(u?.reason) })),
  };
}

/** 계약: `critical` · `warning` 두 값만. 그 밖의 철자에 색을 지어내지 않는다. */
const TASK_SEVERITY_META = {
  critical: { tone: 'crit', label: '심각' },
  warning: { tone: 'warn', label: '주의' },
};

/**
 * 손봐야 할 것 — 심각도 순.
 *
 * ⚠️ **프론트가 다시 정렬하지 않는다.** 정렬은 Pulse 가 결정론적으로 한 것이고
 *    (critical 먼저, 그 안에서 파이프라인 순서), 여기서 또 정렬하면 두 규칙이
 *    갈릴 때 어느 쪽이 맞는지 아무도 모르게 된다.
 *
 * @returns {{tasks, count, quiet, sourceReadable, sourceCount, emptyTitle, emptyDetail}}
 *   `count: null` = 원천을 못 읽음. 0건(조용함)과 구분한다.
 */
export function buildTaskList(subsystemsState) {
  const live = readable(subsystemsState) ? subsystemsState.data : null;
  if (live === null) {
    return {
      tasks: [], count: null,
      // 모름은 조용함이 아니다 — 접으면 그 순간 "손볼 것 없음"으로 읽힌다
      quiet: false, sourceReadable: false, sourceCount: null,
      emptyTitle: '손봐야 할 것을 판정할 수 없습니다',
      emptyDetail: '서브시스템 판정 원천을 읽지 못했습니다 — 손볼 것이 없다는 뜻이 아닙니다',
    };
  }

  const raw = Array.isArray(live.tasks) ? live.tasks : [];
  const tasks = raw.map((it, i) => {
    const severity = text(it?.severity);
    const meta = TASK_SEVERITY_META[severity] ?? { tone: 'unknown', label: '알 수 없음' };
    const scope = text(it?.scope);
    const cumulative = isCumulative(scope);
    return {
      id: text(it?.id) ?? `task-${i}`,
      // 시안의 01·02… — 목록에서 몇 번째 문제인지가 곧 우선순위다
      index: String(i + 1).padStart(2, '0'),
      severity: severity ?? 'unknown',
      severityLabel: meta.label,
      tone: meta.tone,
      kind: text(it?.kind) ?? '분류 없음',
      // 값·문장은 Pulse 가 정한 형식 그대로 옮긴다 (다시 계산하지 않는다)
      value: text(it?.value) ?? UNKNOWN_VALUE,
      subject: text(it?.subject) ?? '',
      reading: text(it?.reading) ?? '',
      scope, cumulative,
      scopeBadge: cumulative ? CUMULATIVE_BADGE : null,
      source: text(it?.source),
    };
  });

  return {
    tasks,
    count: tasks.length,
    quiet: tasks.length === 0,
    sourceReadable: true,
    sourceCount: new Set(tasks.map((t) => t.source).filter(Boolean)).size,
    emptyTitle: '지금 손봐야 할 것이 없습니다',
    // 빈 상태를 백지로 두지 않는다 — "무엇을 근거로 없는지"가 정보다
    emptyDetail: '8개 서브시스템 전부에서 critical·warning 판정이 나오지 않았습니다',
  };
}

/**
 * 목록에 **없는 것**을 적는다 (시안의 각주 줄).
 *
 * 🎯 왜 필요한가: 목록이 짧아지면 사람은 "이게 전부"라고 읽는다. 실제로는
 *    잰 적이 없어 빠진 것(미계측)과 결함이 아니라서 뺀 것(의도된 은퇴)이 섞여
 *    있다. 둘을 말하지 않으면 조용한 화면이 곧 거짓말이 된다.
 * @returns {string[]} 없으면 빈 배열 (없는 각주를 지어내지 않는다)
 */
export function buildTaskFootnote({ latencyView, drift }) {
  const notes = [];
  const unmeasured = latencyView ? (latencyView.unmeasuredCount ?? 0) : 0;
  if (unmeasured > 0) {
    notes.push(`지연이 기록되지 않은 에이전트 ${unmeasured}개는 이 목록에서 빠졌습니다 — 빠른 것이 아니라 안 잰 것입니다`);
  }
  const retired = groupCount(drift, 'agents_retired_by_design');
  if (retired) notes.push(`은퇴 ${retired}건은 의도된 것이라 조치가 필요 없습니다`);
  const idleAgents = groupCount(drift, 'agents_live_not_observed');
  if (idleAgents) notes.push(`이 기간에 호출되지 않은 에이전트 ${idleAgents}개는 결함이 아닙니다`);
  return notes;
}

// ══════════════════════════════════════════════════════════════
// 상태 한 줄 (시안 2번) — "지금 괜찮은가"에 한 문장으로 답한다
//
// 🎯 뭉개지 않는다: 다운이 둘이면 이름 둘을 다 쓴다.
// 🎯 이벤트 원천은 실패해도 200 + {"error"} 를 낸다 (총 0건처럼 보인다).
//    그 0 을 사실로 읽으면 "이벤트 없음"이 되어 장애 신호가 사라진다.
// ══════════════════════════════════════════════════════════════

/** 200 인데 본문에 error 를 실어 보내는 원천이 있다 — 그건 읽힌 게 아니다 */
function readableBody(state) {
  if (!readable(state)) return null;
  const d = state.data;
  if (d && typeof d === 'object' && text(d.error)) return null;
  return d;
}

export function buildStatusLine({ serviceHealth, agentCount, events, eventPeriod }) {
  let tone = 'ok';
  let label;
  if (!serviceHealth) {
    tone = 'unknown';
    label = '서비스 가동 여부를 판정할 수 없습니다';
  } else if (serviceHealth.down.length > 0) {
    tone = 'crit';
    label = `${serviceHealth.down.map((s) => s.label).join(' · ')} 응답 없음`;
  } else if (serviceHealth.uncheckedCount > 0) {
    tone = 'unknown';
    label = `${serviceHealth.upCount}/${serviceHealth.portedCount} 응답 · ${serviceHealth.uncheckedCount}개 확인 못 함`;
  } else {
    label = `${serviceHealth.portedCount}개 서비스 전부 응답`;
  }

  const ev = readableBody(events);
  const evTotal = ev ? num(ev.total) : null;
  const parts = [
    typeof agentCount === 'number' ? `에이전트 ${agentCount}개` : '에이전트 수 모름',
    evTotal === null
      ? '이벤트 원천을 읽지 못했습니다'
      : `${eventPeriod ?? ''} 이벤트 ${evTotal}건`.trim(),
  ];

  return { tone, label, detail: parts.join(' · '), eventsReadable: ev !== null };
}

// ══════════════════════════════════════════════════════════════
// 규모 (시안 4번) — 네 수치 + 추이. 축은 하나씩.
// ══════════════════════════════════════════════════════════════

/** 추이에서 가장 바쁜 시각을 **고른다**(계산이 아니다). 없으면 null */
export function peakLoad(trend) {
  if (!Array.isArray(trend) || trend.length === 0) return null;
  let best = null;
  for (const p of trend) {
    const c = num(p?.calls);
    if (c === null) continue;
    if (best === null || c > best.calls) best = { calls: c, hour: p.hour ?? null };
  }
  return best;
}

/** `2026-08-16T14:00:00+00:00` → `08-16 14시`. 파싱 못 하면 null (지어내지 않는다) */
function hourLabel(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}시`;
}

export function buildScaleMetrics({ execution, costs, gap, trend }) {
  const calls = execution ? formatCompact(execution.totalCalls) : UNKNOWN_VALUE;
  const execCost = execution ? execution.totalCostUsd : null;
  const ledgerCost = costs ? costs.totalUsd : null;
  const costVal = execCost ?? ledgerCost;
  const ms = execution ? execution.avgDurationMs : null;
  const band = classifyLatency(ms);
  const measured = num(ms) !== null;
  const peak = peakLoad(trend);

  return [
    {
      id: 'calls', label: '호출', value: calls, unit: null,
      sub: execution ? `에이전트 ${formatCompact(execution.activeAgents)}개 관측` : '판정 원천 없음',
      unknown: calls === UNKNOWN_VALUE,
    },
    {
      id: 'cost', label: '비용',
      value: costVal === null || costVal === undefined ? UNKNOWN_VALUE : formatCost(costVal),
      unit: null,
      sub: gap && gap.costPct !== null && gap.costPct !== undefined
        ? `${gap.costPct}% 귀속 불명`
        : (execution ? `토큰 ${formatCompact(execution.totalTokens)}` : '판정 원천 없음'),
      unknown: costVal === null || costVal === undefined,
    },
    {
      id: 'latency', label: '평균 응답',
      value: measured ? formatMs(ms) : UNKNOWN_VALUE, unit: null,
      sub: measured ? `${band.label} · ${band.hint}` : '판정 원천 없음',
      unknown: !measured,
    },
    {
      id: 'peak', label: '최고 부하',
      value: peak ? String(peak.calls) : UNKNOWN_VALUE,
      unit: peak ? '회/시' : null,
      // 없는 시각을 지어내지 않는다
      sub: peak ? (hourLabel(peak.hour) ?? '시각 불명') : '추이 원천 없음',
      unknown: peak === null,
    },
  ];
}

// ══════════════════════════════════════════════════════════════
// 배경 (시안 5번) — 조치 대상은 아니지만 알고 있어야 하는 것
// ══════════════════════════════════════════════════════════════

/** 원문 event_type 을 그대로 띄우면 사람이 읽고도 무슨 일인지 모른다 */
const EVENT_LABELS = {
  'auto_restarted': '자동 재기동',
  'restart_throttled': '크래시 루프',
  'circuit_breaker.opened': '회로 차단',
  'circuit_breaker.closed': '회로 복구',
  'evolution.degraded': '성능 저하',
  'evolution.rollback': '자동 롤백',
  'interaction.requested': '인터랙션 요청',
  'interaction.answered': '인터랙션 응답',
  'interaction.timeout': '인터랙션 시간초과',
};

function eventLabel(type) {
  return EVENT_LABELS[type] ?? type;
}

function groupCount(drift, id) {
  const g = (drift?.groups ?? []).find((x) => x.id === id);
  return g ? num(g.count) : null;
}

/**
 * 세 줄. 각각 "모름"을 0 으로 접지 않는다.
 * @returns {Array<{id, label, detail, tone, unknown}>}
 */
export function buildBackdrop({ events, drift, eventPeriod }) {
  const ev = readableBody(events);
  const evTotal = ev ? num(ev.total) : null;
  const byType = ev && Array.isArray(ev.by_type) ? ev.by_type : [];
  const top = byType
    .filter((r) => r && num(r.count) !== null)
    .slice(0, 3)
    .map((r) => `${eventLabel(String(r.event_type ?? ''))} ${r.count}`);

  const kg = groupCount(drift, 'agents_kg_only');
  const retired = groupCount(drift, 'agents_retired_by_design');
  const idleAgents = groupCount(drift, 'agents_live_not_observed');

  return [
    {
      id: 'events',
      label: evTotal === null ? '런타임 이벤트 —' : `런타임 이벤트 ${evTotal}건`,
      detail: evTotal === null
        ? '이벤트 원천을 읽지 못했습니다 — 0건이라는 뜻이 아닙니다'
        : (top.length ? top.join(' · ') : `${eventPeriod ?? ''} 구간에 기록된 이벤트가 없습니다`.trim()),
      // 이벤트 자체는 배경이다. 심각한 것은 위(손봐야 할 것)에서 말한다.
      tone: evTotal === null ? 'unknown' : 'mute',
      unknown: evTotal === null,
    },
    {
      id: 'kg_residue',
      label: kg === null ? 'KG 잔재 —' : `KG 잔재 ${kg}`,
      detail: kg === null
        ? '드리프트 판정 원천을 읽지 못했습니다'
        : '지워진 에이전트가 계획 후보로 남습니다',
      tone: kg === null ? 'unknown' : 'mute',
      unknown: kg === null,
    },
    {
      id: 'retired_idle',
      label: retired === null && idleAgents === null
        ? '은퇴 · 미사용 —'
        : `은퇴 ${retired ?? '—'} · 미사용 ${idleAgents ?? '—'}`,
      detail: retired === null && idleAgents === null
        ? '드리프트 판정 원천을 읽지 못했습니다'
        : '결함이 아닙니다 — 조치 불필요',
      tone: 'mute',
      unknown: retired === null && idleAgents === null,
    },
  ];
}
