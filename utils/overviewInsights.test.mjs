/**
 * overviewInsights 순수 헬퍼 테스트 — 러너 부재로 node 직접 실행.
 * 실행: node utils/overviewInsights.test.mjs
 *
 * 고정하려는 계약 (전부 2026-08-03 Pulse 실측에서 유도):
 *   - avg_duration_ms = 0 은 "가장 빠름"이 아니라 미계측 (unknown 12건)
 *   - summary.success_rate 1.0 이어도 error_count 2 면 실패는 실재한다
 *     (403/405 = 0.995 가 반올림돼 유일한 실패가 요약에서 사라졌다)
 *   - 비용 by_agent 의 `multi` 는 실행 목록에 없다 → 귀속 공백으로 드러낸다
 *   - 원천을 못 읽으면 null (0 이나 빈 배열로 뭉개지 않는다)
 *   - 실패 0 이어도 화면은 백지가 아니라 "무엇에 대해 0 인지"를 말한다
 */
import assert from 'node:assert';
import {
  classifyLatency, LATENCY_BANDS, normalizeAgentRows, summarizeCosts, selectTrend,
  reconcileSuccess, attributionGap, buildLatencyView, buildFailureView, buildIdleView,
  pickDefaultLens, leadFinding, formatMs, formatCost, formatCompact,
  elapsedLabel, sparkline,
  classifyServiceHealth, describeService, outageLabel, formatUtc, SERVICE_STATES,
  describeDriftItem, describeDriftGroup, DRIFT_CAUSES,
  buildStatusStrip,
  SUBSYSTEM_SKELETON, buildSubsystemCells, buildTaskList,
  buildStatusLine, buildScaleMetrics, peakLoad, buildBackdrop, freshnessLabel,
  buildTaskFootnote,
} from './overviewInsights.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }

const ok = (data) => ({ status: 'ok', data, error: null });
const unavailable = (e) => ({ status: 'unavailable', data: null, error: e });
const loading = () => ({ status: 'loading', data: null, error: null });

// ── 실측 샘플 (Pulse /api/v1/dashboard?period=7d 원문 형태) ──
const REAL_AGENTS = [
  { agent_id: 'TestValidatorAgent', agent_name: 'TestValidatorAgent', total_calls: 44, success_rate: 1.0, avg_duration_ms: 152.5, total_tokens: 0, total_cost_usd: 0, error_count: 0, last_called: '2026-08-02T10:12:29Z' },
  { agent_id: 'CodeAssemblerAgent', agent_name: 'CodeAssemblerAgent', total_calls: 41, success_rate: 1.0, avg_duration_ms: 2.2, total_tokens: 0, total_cost_usd: 0, error_count: 0, last_called: '2026-08-02T10:12:00Z' },
  { agent_id: 'internet_agent', agent_name: '인터넷 검색 에이전트', total_calls: 24, success_rate: 1.0, avg_duration_ms: 6828.9, total_tokens: 41091, total_cost_usd: 0.0043, error_count: 0, last_called: '2026-08-02T15:47:08Z' },
  { agent_id: 'unknown', agent_name: 'unknown', total_calls: 12, success_rate: 1.0, avg_duration_ms: 0, total_tokens: 6191, total_cost_usd: 0.0039, error_count: 0, last_called: '2026-08-02T16:05:25Z' },
  { agent_id: 'file_agent', agent_name: '파일 에이전트', total_calls: 8, success_rate: 1.0, avg_duration_ms: 31103.7, total_tokens: 7253, total_cost_usd: 0.0007, error_count: 0, last_called: '2026-08-01T19:22:00Z' },
  { agent_id: 'content_formatter_agent', agent_name: '콘텐츠 포매터', total_calls: 2, success_rate: 0.0, avg_duration_ms: 0, total_tokens: 0, total_cost_usd: 0, error_count: 2, last_called: '2026-07-30T02:00:00Z' },
  { agent_id: 'docx_generator_agent', agent_name: 'Word 문서 생성', total_calls: 2, success_rate: 1.0, avg_duration_ms: 85336.6, total_tokens: 12407, total_cost_usd: 0.0029, error_count: 0, last_called: '2026-08-01T19:25:04Z' },
];
const REAL_DASHBOARD = ok({
  summary: { period: '7d', total_calls: 405, success_rate: 1.0, avg_duration_ms: 6515.0, total_tokens: 1582924, total_cost_usd: 0.1802, active_agents: 55 },
  agents: REAL_AGENTS,
  costs: {
    total_cost_usd: 0.1802,
    by_model: [{ model: 'gemini-2.5-flash-lite', calls: 110, tokens: 264651, cost_usd: 0.0289 }],
    by_agent: [
      { agent_id: 'multi', cost_usd: 0.1445, tokens: 134515 },
      { agent_id: 'internet_agent', cost_usd: 0.0043, tokens: 41091 },
      { agent_id: 'unknown', cost_usd: 0.0039, tokens: 6191 },
    ],
  },
  trend: [
    { hour: '2026-08-01T17:00:00+00:00', calls: 1, avg_duration_ms: 6376.0, cost_usd: 0.0005 },
    { hour: '2026-08-01T18:00:00+00:00', calls: 12, avg_duration_ms: 14055.1, cost_usd: 0.0032 },
    { hour: '2026-08-01T19:00:00+00:00', calls: 7, avg_duration_ms: 38397.5, cost_usd: 0.0045 },
  ],
});
const EXECUTION = { period: '7d', totalCalls: 405, successRatePct: 100, avgDurationMs: 6515, totalTokens: 1582924, totalCostUsd: 0.1802, activeAgents: 55 };
const NOW = Date.parse('2026-08-03T00:00:00Z');
// 규모 테스트용 — 값을 지어내지 않고 위 실측 샘플에서 파생시킨다.
// (trend 의 최댓값 12회/시가 peakLoad 기대값의 근거다)
const COSTS = summarizeCosts(REAL_DASHBOARD);
const TREND3 = selectTrend(REAL_DASHBOARD);

// ══ classifyLatency ══
t('지연 밴드 경계 — 3초/10초/30초', () => {
  assert.strictEqual(classifyLatency(2999).id, 'fast');
  assert.strictEqual(classifyLatency(3000).id, 'ok');
  assert.strictEqual(classifyLatency(9999).id, 'ok');
  assert.strictEqual(classifyLatency(10000).id, 'slow');
  assert.strictEqual(classifyLatency(29999).id, 'slow');
  assert.strictEqual(classifyLatency(30000).id, 'stall');
  assert.strictEqual(classifyLatency(85336.6).id, 'stall');
});

t('정상 구간은 색을 쓰지 않는다 (색은 상태에만)', () => {
  assert.strictEqual(classifyLatency(500).tone, 'mute');
  assert.strictEqual(classifyLatency(5000).tone, 'mute');
  assert.strictEqual(classifyLatency(20000).tone, 'warn');
  assert.strictEqual(classifyLatency(60000).tone, 'crit');
});

t('null·음수·비수치는 미계측 밴드 (0 으로 뭉개지 않는다)', () => {
  for (const v of [null, undefined, NaN, -1, 'x']) {
    assert.strictEqual(classifyLatency(v).id, 'unknown', `입력 ${v}`);
  }
  assert.strictEqual(classifyLatency(null).tone, 'mute');
});

t('밴드 표는 상한 오름차순이고 마지막은 무한', () => {
  const maxes = LATENCY_BANDS.map((b) => b.maxMs);
  assert.deepStrictEqual(maxes, [...maxes].sort((a, b) => a - b));
  assert.strictEqual(maxes[maxes.length - 1], Infinity);
});

// ══ normalizeAgentRows ══
t('원천을 못 읽으면 null — 빈 배열이 아니다', () => {
  assert.strictEqual(normalizeAgentRows(unavailable('ECONNREFUSED')), null);
  assert.strictEqual(normalizeAgentRows(loading()), null);
  assert.strictEqual(normalizeAgentRows(null), null);
});

t('avg_duration_ms = 0 은 미계측(null) — "가장 빠름"으로 정렬 맨 위에 오르면 안 된다', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD);
  const unk = rows.find((r) => r.id === 'unknown');
  assert.strictEqual(unk.avgMs, null);
  // 실제로 빠른 행(2.2ms)은 0 이 아니므로 살아남는다
  assert.strictEqual(rows.find((r) => r.id === 'CodeAssemblerAgent').avgMs, 2.2);
});

t('success_rate 비율 → 퍼센트 표기 (재계산 아님)', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD);
  assert.strictEqual(rows.find((r) => r.id === 'internet_agent').successRatePct, 100);
  assert.strictEqual(rows.find((r) => r.id === 'content_formatter_agent').successRatePct, 0);
});

t('agents 가 배열이 아니면 빈 배열 (읽었지만 내용 없음 ≠ 못 읽음)', () => {
  assert.deepStrictEqual(normalizeAgentRows(ok({ agents: null })), []);
});

// ══ reconcileSuccess — 반올림이 삼킨 실패 ══
t('요약 100% 인데 실패 2건 → misleading 으로 드러낸다', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD);
  const r = reconcileSuccess(EXECUTION, rows);
  assert.strictEqual(r.observedErrors, 2);
  assert.strictEqual(r.misleading, true);
  assert.strictEqual(r.failingAgents[0].id, 'content_formatter_agent');
});

t('실패가 없으면 misleading 아님', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD).filter((r) => r.errors === 0);
  assert.strictEqual(reconcileSuccess(EXECUTION, rows).misleading, false);
});

t('rows 를 못 읽으면 실패 건수는 null — 0 이라 말하지 않는다', () => {
  const r = reconcileSuccess(EXECUTION, null);
  assert.strictEqual(r.observedErrors, null);
  assert.strictEqual(r.misleading, false);
});

// ══ attributionGap ══
t('unknown 호출은 귀속 공백으로 집계된다', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD);
  const g = attributionGap(rows, summarizeCosts(REAL_DASHBOARD), EXECUTION);
  assert.strictEqual(g.unattributedCalls, 12);
  assert.strictEqual(g.callPct, 3.0);
});

t('비용 by_agent 의 multi 는 실행 목록에 없다 → 숨은 비용 80%', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD);
  const g = attributionGap(rows, summarizeCosts(REAL_DASHBOARD), EXECUTION);
  assert.strictEqual(g.hiddenCost[0].id, 'multi');
  assert.strictEqual(g.costPct, 82.4);   // (0.1445 + 0.0039) / 0.1802 = 0.8235…
  assert.strictEqual(g.any, true);
});

t('rows 를 못 읽으면 귀속 공백도 null', () => {
  assert.strictEqual(attributionGap(null, null, EXECUTION), null);
});

// ══ buildLatencyView ══
t('느린 순 정렬, 미계측 행은 축에서 빼고 개수로만 남긴다', () => {
  const v = buildLatencyView(normalizeAgentRows(REAL_DASHBOARD));
  assert.strictEqual(v.rows[0].id, 'docx_generator_agent');
  assert.strictEqual(v.rows[1].id, 'file_agent');
  // unknown / content_formatter 는 avg 0 → 미계측
  assert.strictEqual(v.unmeasuredCount, 2);
  assert.ok(!v.rows.some((r) => r.id === 'unknown'));
});

t('30초 이상 개수가 severity — 기본 렌즈 선택 근거', () => {
  const v = buildLatencyView(normalizeAgentRows(REAL_DASHBOARD));
  assert.strictEqual(v.severity, 2);   // docx 85s, file 31s
});

t('topN 을 넘으면 잘라내고 숨긴 개수를 남긴다 (조용히 버리지 않음)', () => {
  const v = buildLatencyView(normalizeAgentRows(REAL_DASHBOARD), { topN: 2 });
  assert.strictEqual(v.rows.length, 2);
  assert.strictEqual(v.hiddenCount, 3);   // 측정된 5개 중 2개만 표시
});

t('지연이 하나도 기록 안 됐으면 백지 대신 계측 공백이라 말한다', () => {
  const rows = normalizeAgentRows(ok({ agents: [{ agent_id: 'a', total_calls: 1, avg_duration_ms: 0 }] }));
  const v = buildLatencyView(rows);
  assert.ok(v.empty);
  assert.match(v.empty.detail, /계측/);
});

// ══ buildFailureView ══
t('실패 0 이어도 empty 는 "무엇에 대해 0 인지"를 말한다', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD).filter((r) => r.errors === 0);
  const v = buildFailureView(rows, EXECUTION);
  assert.ok(v.empty);
  assert.match(v.empty.detail, /405/);
  assert.match(v.empty.detail, /기록되지 않은 실패/);
});

t('총 호출 수를 모르면 근거가 비었다고 정직하게 말한다', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD).filter((r) => r.errors === 0);
  const v = buildFailureView(rows, null);
  assert.match(v.empty.detail, /말할 수 없습니다/);
});

t('실패가 있으면 건수 내림차순', () => {
  const v = buildFailureView(normalizeAgentRows(REAL_DASHBOARD), EXECUTION);
  assert.strictEqual(v.empty, null);
  assert.strictEqual(v.rows[0].id, 'content_formatter_agent');
  assert.strictEqual(v.rows[0].value, 2);
  assert.strictEqual(v.severity, 1);
});

// ══ buildIdleView ══
t('명부에 있으나 관측 안 된 에이전트를 센다', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD);
  const agents = [{ agent_id: 'internet_agent' }, { agent_id: 'ghost_a' }, { agent_id: 'ghost_b' }];
  const v = buildIdleView(rows, agents, NOW);
  assert.strictEqual(v.neverCalledCount, 2);
  assert.deepStrictEqual(v.neverCalled, ['ghost_a', 'ghost_b']);
});

t('오래전에만 호출된 행은 경과 시간 내림차순 — 귀속 불명(unknown)은 제외', () => {
  const v = buildIdleView(normalizeAgentRows(REAL_DASHBOARD), [], NOW);
  assert.strictEqual(v.rows[0].id, 'content_formatter_agent');   // 7-30, 가장 오래됨
  assert.ok(!v.rows.some((r) => r.id === 'unknown'));
});

t('24시간 이내 호출은 유휴가 아니다', () => {
  const v = buildIdleView(normalizeAgentRows(REAL_DASHBOARD), [], NOW);
  assert.ok(!v.rows.some((r) => r.id === 'internet_agent'));   // 8-02 15:47, 8시간 전
});

// ══ pickDefaultLens — 문제가 있는 렌즈를 먼저 연다 ══
t('실패가 있으면 실패 렌즈로 연다', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD);
  assert.strictEqual(pickDefaultLens({
    latency: buildLatencyView(rows),
    failure: buildFailureView(rows, EXECUTION),
    idle: buildIdleView(rows, [], NOW),
  }), 'failure');
});

t('실패가 없고 정지 구간이 있으면 지연 렌즈', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD).filter((r) => r.errors === 0);
  assert.strictEqual(pickDefaultLens({
    latency: buildLatencyView(rows),
    failure: buildFailureView(rows, EXECUTION),
    idle: buildIdleView(rows, [], NOW),
  }), 'latency');
});

t('전부 조용하면 지연 렌즈가 기본', () => {
  const rows = normalizeAgentRows(ok({ agents: [{ agent_id: 'a', total_calls: 1, success_rate: 1, avg_duration_ms: 100, error_count: 0, last_called: '2026-08-02T23:00:00Z' }] }));
  assert.strictEqual(pickDefaultLens({
    latency: buildLatencyView(rows),
    failure: buildFailureView(rows, EXECUTION),
    idle: buildIdleView(rows, [{ agent_id: 'a' }], NOW),
  }), 'latency');
});

// ══ leadFinding — 우선순위 ══
t('판정 원천을 못 읽으면 그것이 1순위 (아래 숫자를 믿을 수 없다)', () => {
  const f = leadFinding({ deadSources: [{ name: 'dashboard' }], topology: null, drift: null, execution: null, rows: null, recon: null, gap: null });
  assert.strictEqual(f.tone, 'unknown');
  assert.match(f.title, /판정할 수 없/);
});

t('서비스 다운이 드리프트보다 위', () => {
  const f = leadFinding({
    deadSources: [],
    topology: [{ label: 'acp_server', port: 8888, live: false }],
    drift: { groups: [{ id: 'agents_registered_not_live', count: 4, items: [] }] },
    execution: EXECUTION, rows: [], recon: null, gap: null,
  });
  assert.strictEqual(f.tone, 'crit');
  assert.match(f.title, /응답하지 않/);
});

t('실패는 지연보다 위', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD);
  const f = leadFinding({
    deadSources: [], topology: [], drift: null, execution: EXECUTION,
    rows, recon: reconcileSuccess(EXECUTION, rows), gap: null,
  });
  assert.match(f.title, /실패 2건/);
  assert.match(f.detail, /반올림/);
});

t('실패가 없으면 30초 초과 지연이 헤드라인', () => {
  const rows = normalizeAgentRows(REAL_DASHBOARD).filter((r) => r.errors === 0);
  const f = leadFinding({
    deadSources: [], topology: [], drift: null, execution: EXECUTION,
    rows, recon: reconcileSuccess(EXECUTION, rows), gap: null,
  });
  assert.strictEqual(f.tone, 'warn');
  assert.match(f.title, /30초/);
  assert.match(f.detail, /docx_generator_agent/);
});

t('모두 정상이면 "이상 없음" + 근거를 함께 적는다', () => {
  const rows = [{ id: 'a', calls: 5, avgMs: 900, errors: 0, lastCalled: null }];
  const f = leadFinding({
    deadSources: [], topology: [], drift: null, execution: EXECUTION,
    rows, recon: reconcileSuccess(EXECUTION, rows), gap: null,
  });
  assert.strictEqual(f.tone, 'ok');
  assert.match(f.detail, /405/);
});

t('근거 없는 "이상 없음"은 그렇다고 밝힌다', () => {
  const f = leadFinding({ deadSources: [], topology: [], drift: null, execution: null, rows: [], recon: null, gap: null });
  assert.match(f.detail, /근거가 비어/);
});

// ══ 형식 ══
t('formatMs — 사람이 읽는 단위, null 은 대시', () => {
  assert.strictEqual(formatMs(null), '—');
  assert.strictEqual(formatMs(0.4), '<1ms');
  assert.strictEqual(formatMs(2.2), '2ms');
  assert.strictEqual(formatMs(152.5), '153ms');
  assert.strictEqual(formatMs(6828.9), '6.8초');
  assert.strictEqual(formatMs(31103.7), '31초');
  assert.strictEqual(formatMs(85336.6), '1분 25초');
});

t('formatCost — 소액도 0 으로 뭉개지 않는다', () => {
  assert.strictEqual(formatCost(null), '—');
  assert.strictEqual(formatCost(0), '$0');
  assert.strictEqual(formatCost(0.0043), '$0.0043');
  assert.strictEqual(formatCost(0.1802), '$0.180');
  assert.strictEqual(formatCost(12.5), '$12.50');
});

t('formatCompact', () => {
  assert.strictEqual(formatCompact(null), '—');
  assert.strictEqual(formatCompact(405), '405');
  assert.strictEqual(formatCompact(1582924), '1.6M');
});

t('경과 라벨', () => {
  assert.strictEqual(elapsedLabel(30_000), '방금');
  assert.strictEqual(elapsedLabel(5 * 60_000), '5분 전');
  assert.strictEqual(elapsedLabel(3 * 3600_000), '3시간 전');
  assert.strictEqual(elapsedLabel(50 * 3600_000), '2일 전');
});

// ══ sparkline ══
t('점이 1개면 null — 없는 추세를 지어내지 않는다', () => {
  assert.strictEqual(sparkline([{ calls: 5 }], 100, 20), null);
  assert.strictEqual(sparkline([], 100, 20), null);
  assert.strictEqual(sparkline(null, 100, 20), null);
});

t('추세선은 최댓값 기준 정규화, 끝점이 last', () => {
  const s = sparkline(selectTrend(REAL_DASHBOARD), 100, 20);
  assert.strictEqual(s.max, 12);
  assert.strictEqual(s.last, 7);
  assert.ok(s.path.startsWith('M0 '));
  assert.ok(s.area.endsWith('Z'));
});

// ══ 원천 선택자 ══
t('costs·trend 도 못 읽으면 null', () => {
  assert.strictEqual(summarizeCosts(unavailable('x')), null);
  assert.strictEqual(selectTrend(unavailable('x')), null);
  assert.strictEqual(summarizeCosts(ok({})), null);
});

t('costs 정규화', () => {
  const c = summarizeCosts(REAL_DASHBOARD);
  assert.strictEqual(c.totalUsd, 0.1802);
  assert.strictEqual(c.byModel[0].model, 'gemini-2.5-flash-lite');
});

// ══════════════════════════════════════════════════════════════
// 서비스 상태 판정 — FORGE 가 5일 18시간 멈춰 있어도 아무도 몰랐던 자리
//
// 화면에는 `servicesUp/total` 과 "일부 응답 없음" 뿐이었다. 이름도, 언제부터인지도,
// 무엇을 하면 되는지도 없었다. 정보는 이미 있었는데 화면이 버리고 있었다.
// (계약: scratchpad/topology_contract.md — state / last_span_at / restart_cmd / supervised)
// ══════════════════════════════════════════════════════════════

/** FORGE 마지막 관측(2026-08-11T13:49:02.114Z)에서 5일 18시간이 갓 지난 시점 */
const SVC_NOW = Date.parse('2026-08-17T07:50:00Z');
const topo = (services) => ok({ services });

const SVC_WEB = {
  id: 'logos_web', label: 'logos_web', port: 8010,
  declared: true, observed: true, live: true, span_count: 40, span_names: [],
  state: 'up', last_span_at: '2026-08-17T07:40:00+00:00',
  restart_cmd: 'logos_web/scripts/start.sh', supervised: false,
};
const SVC_FORGE = {
  id: 'forge', label: 'forge', port: 8030,
  declared: true, observed: true, live: false, span_count: 1192,
  span_names: ['agent.CodeGeneratorAgent'],
  state: 'stopped', last_span_at: '2026-08-11T13:49:02.114000+00:00',
  restart_cmd: 'forge/scripts/start_backend.sh', supervised: false,
};
const SVC_RPA = {
  id: 'logos_rpa', label: 'logos_rpa', port: 8070,
  declared: true, observed: false, live: false, span_count: 0, span_names: [],
  state: 'never_started', last_span_at: null, restart_cmd: null, supervised: false,
};
const SVC_ONTOLOGY = {
  id: 'ontology', label: 'ontology', port: null,
  declared: true, observed: true, live: null, span_count: 900, span_names: [],
  state: 'unknown', last_span_at: '2026-08-17T07:00:00+00:00',
  restart_cmd: null, supervised: false,
};
/** 포트는 있는데 확인 자체를 못 한 경우 — 확인 실패 ≠ 죽음 */
const SVC_UNCHECKED = {
  id: 'acp_server', label: 'acp_server', port: 8888,
  declared: true, observed: true, live: null, span_count: 12, span_names: [],
  state: 'unknown', last_span_at: '2026-08-17T07:30:00+00:00',
  restart_cmd: 'acp_server/scripts/start.sh', supervised: false,
};

t('원천을 못 읽으면 null — 0/정상으로 뭉개지 않는다', () => {
  assert.strictEqual(classifyServiceHealth(unavailable('ECONNREFUSED'), SVC_NOW), null);
  assert.strictEqual(classifyServiceHealth(loading(), SVC_NOW), null);
  assert.strictEqual(classifyServiceHealth(null, SVC_NOW), null);
});

t('services 가 배열이 아니면 빈 판정 (읽었지만 내용 없음 ≠ 못 읽음)', () => {
  const h = classifyServiceHealth(ok({ services: null }), SVC_NOW);
  assert.notStrictEqual(h, null);
  assert.deepStrictEqual(h.services, []);
  assert.deepStrictEqual(h.down, []);
  assert.strictEqual(h.portedCount, 0);
});

t('stopped — 이름·포트를 지목하고 경과·조치·감독 여부를 전부 말한다', () => {
  const h = classifyServiceHealth(topo([SVC_WEB, SVC_FORGE]), SVC_NOW);
  assert.strictEqual(h.down.length, 1);
  const d = h.down[0];
  assert.strictEqual(d.id, 'forge');
  assert.strictEqual(d.state, 'stopped');
  assert.match(d.title, /forge/);
  assert.match(d.title, /8030/);           // 어느 서비스인지 지목
  assert.match(d.what, /5일 18시간/);       // 언제부터인지
  assert.match(d.what, /2026-08-11 13:49 UTC/);
  assert.match(d.action, /forge\/scripts\/start_backend\.sh/);   // 무엇을 하면 되는지
  assert.match(d.supervision, /자동 재기동 없음/);                  // 아무도 안 살려준다
  assert.strictEqual(d.tone, 'crit');
});

t('never_started — 정지와 다른 문구. 창의 의미를 밝힌다', () => {
  const h = classifyServiceHealth(topo([SVC_WEB, SVC_RPA]), SVC_NOW);
  const d = h.down[0];
  assert.strictEqual(d.state, 'never_started');
  assert.match(d.what, /기동 흔적이 없/);
  assert.match(d.what, /기간/);            // 창을 넓히면 달라질 수 있다는 사실
  assert.ok(!/정지/.test(d.what), 'never_started 를 "정지"라고 말하면 안 된다');
});

t('unknown(port=null) 은 장애로 세지 않는다 — 판정 대상이 아니다', () => {
  const h = classifyServiceHealth(topo([SVC_WEB, SVC_ONTOLOGY]), SVC_NOW);
  assert.strictEqual(h.down.length, 0);
  assert.strictEqual(h.portedCount, 1);    // ontology 는 ported 에서 빠진다
  assert.strictEqual(h.upCount, 1);
  assert.strictEqual(h.allUp, true);
  const desc = describeService(h.services.find((s) => s.id === 'ontology'), SVC_NOW);
  assert.match(desc.what, /판정 대상/);
});

t('unknown(포트 있으나 확인 실패) 는 up 도 down 도 아니다 — 확인 실패 ≠ 죽음', () => {
  const h = classifyServiceHealth(topo([SVC_WEB, SVC_UNCHECKED]), SVC_NOW);
  assert.strictEqual(h.down.length, 0);
  assert.strictEqual(h.portedCount, 2);
  assert.strictEqual(h.upCount, 1);        // 2/2 라고 말하지 않는다
  assert.strictEqual(h.uncheckedCount, 1);
  assert.strictEqual(h.allUp, false);
  const d = describeService(h.services.find((s) => s.id === 'acp_server'), SVC_NOW);
  assert.strictEqual(d.tone, 'unknown');
  assert.match(d.what, /정상이라는 뜻/);
});

t('up — down 목록에 없고 조용하다', () => {
  const h = classifyServiceHealth(topo([SVC_WEB]), SVC_NOW);
  assert.deepStrictEqual(h.down, []);
  assert.strictEqual(h.allUp, true);
  assert.match(h.summary, /전부 응답/);
  const d = describeService(h.services[0], SVC_NOW);
  assert.strictEqual(d.tone, 'mute');
  assert.strictEqual(d.action, null);      // 조치할 것이 없다
});

t('다운이 여러 개면 전부 나열한다 — 하나로 뭉개지 않는다', () => {
  const h = classifyServiceHealth(topo([SVC_WEB, SVC_FORGE, SVC_RPA]), SVC_NOW);
  assert.strictEqual(h.down.length, 2);
  assert.deepStrictEqual(h.down.map((d) => d.id), ['forge', 'logos_rpa']);  // 오래 멈춘 것 먼저
  assert.match(h.summary, /forge/);
  assert.match(h.summary, /logos_rpa/);
  assert.strictEqual(h.upCount, 1);
  assert.strictEqual(h.portedCount, 3);
});

t('오래 멈춘 순 정렬 — 마지막 관측 없는 것이 맨 뒤', () => {
  const recent = { ...SVC_FORGE, id: 'recent', label: 'recent', port: 9001, last_span_at: '2026-08-17T07:00:00+00:00' };
  const h = classifyServiceHealth(topo([recent, SVC_RPA, SVC_FORGE]), SVC_NOW);
  assert.deepStrictEqual(h.down.map((d) => d.id), ['forge', 'recent', 'logos_rpa']);
});

t('전부 정상이면 조용해야 한다 (down 없음)', () => {
  const h = classifyServiceHealth(topo([SVC_WEB, { ...SVC_WEB, id: 'logos_api', label: 'logos_api', port: 8090 }]), SVC_NOW);
  assert.deepStrictEqual(h.down, []);
  assert.strictEqual(h.upCount, 2);
  assert.strictEqual(h.portedCount, 2);
  assert.strictEqual(h.allUp, true);
});

t('last_span_at 이 null 이면 기간을 지어내지 않는다', () => {
  const h = classifyServiceHealth(topo([{ ...SVC_FORGE, last_span_at: null }]), SVC_NOW);
  const d = h.down[0];
  assert.strictEqual(d.lastSpanAt, null);
  assert.strictEqual(d.outage, null);
  assert.match(d.what, /마지막 관측 없음/);
  assert.ok(!/\d+일/.test(d.what), '없는 기간을 숫자로 지어내면 안 된다');
});

t('last_span_at 이 파싱 불가여도 지어내지 않는다', () => {
  const h = classifyServiceHealth(topo([{ ...SVC_FORGE, last_span_at: '말도 안 되는 값' }]), SVC_NOW);
  assert.strictEqual(h.down[0].outage, null);
  assert.match(h.down[0].what, /마지막 관측 없음/);
});

t('restart_cmd 가 null 이면 없다고 말한다 (빈칸 금지)', () => {
  const h = classifyServiceHealth(topo([SVC_RPA]), SVC_NOW);
  assert.strictEqual(h.down[0].restartCmd, null);
  assert.match(h.down[0].action, /재기동 명령이 정의되지 않/);
});

t('supervised=false 는 "자동 재기동 없음"을 드러낸다', () => {
  const h = classifyServiceHealth(topo([SVC_FORGE]), SVC_NOW);
  assert.strictEqual(h.down[0].supervised, false);
  assert.match(h.down[0].supervision, /자동 재기동 없음/);
});

t('supervised=true 면 감독됨을 밝힌다', () => {
  const h = classifyServiceHealth(topo([{ ...SVC_FORGE, supervised: true }]), SVC_NOW);
  assert.strictEqual(h.down[0].supervised, true);
  assert.match(h.down[0].supervision, /자동 재기동/);
  assert.ok(!/없음/.test(h.down[0].supervision));
});

t('supervised 가 빠져 있으면 false — 모르면 감독 안 되는 것으로 본다', () => {
  const { supervised, ...noFlag } = SVC_FORGE;
  const h = classifyServiceHealth(topo([noFlag]), SVC_NOW);
  assert.strictEqual(h.down[0].supervised, false);
});

t('기존 servicesUp/portedServices 계산과 모순되지 않는다', () => {
  const all = [SVC_WEB, SVC_FORGE, SVC_RPA, SVC_ONTOLOGY, SVC_UNCHECKED];
  const h = classifyServiceHealth(topo(all), SVC_NOW);
  // 예전 계산: port !== null 인 것 중 live === true
  const legacyPorted = all.filter((s) => s.port !== null);
  const legacyUp = legacyPorted.filter((s) => s.live === true).length;
  assert.strictEqual(h.portedCount, legacyPorted.length);
  assert.strictEqual(h.upCount, legacyUp);
  assert.strictEqual(h.ported.length, legacyPorted.length);
});

t('state 가 아직 없으면 계약 판정표로 유도하고, 유도했다고 표시한다', () => {
  // Track B 배포 전 구간. 필드가 없다고 화면이 조용해지면 장애가 다시 숨는다.
  const legacy = [
    { id: 'forge', label: 'forge', port: 8030, declared: true, observed: true, live: false },
    { id: 'logos_rpa', label: 'logos_rpa', port: 8070, declared: true, observed: false, live: false },
    { id: 'logos_web', label: 'logos_web', port: 8010, declared: true, observed: true, live: true },
    { id: 'ontology', label: 'ontology', port: null, declared: true, observed: true, live: null },
  ];
  const h = classifyServiceHealth(topo(legacy), SVC_NOW);
  assert.deepStrictEqual(h.services.map((s) => s.state), ['stopped', 'stopped', 'up', 'unknown']);
  assert.strictEqual(h.services[0].stateFromSource, false);
  assert.strictEqual(h.derivedStateCount, 4);
  // 유도해도 판정은 같은 표를 쓰므로 Pulse 와 어긋날 수 없다
  assert.strictEqual(h.down.length, 2);
});

t('폴백은 never_started 를 만들지 않는다 — 증거(emits_spans)가 여기 없다', () => {
  // 계약 개정 2026-08-17. logos_web·logos_pulse 는 span 을 방출하지 않아
  // observed 가 늘 false 다. 폴백이 observed=false 를 "한 번도 안 뜸"으로
  // 읽으면, 이 둘이 멈췄을 때 화면이 거짓말을 하고 운영자를 "설정이 안 됐나?"
  // 하는 엉뚱한 길로 보낸다. 그 판정에 필요한 emits_spans 는 Pulse 선언에만 있다.
  const h = classifyServiceHealth(topo([
    { id: 'logos_web', label: 'logos_web', port: 8010, declared: true, observed: false, live: false },
    { id: 'logos_pulse', label: 'logos_pulse', port: 8095, declared: true, observed: false, live: false },
  ]), SVC_NOW);
  assert.deepStrictEqual(h.services.map((s) => s.state), ['stopped', 'stopped']);
  assert.ok(h.services.every((s) => s.state !== 'never_started'));
  // 약한 주장으로 낙착해도 화면이 말할 핵심(응답 없음)은 그대로 남아야 한다
  assert.strictEqual(h.down.length, 2);
});

t('Pulse 가 never_started 를 보내면 그대로 존중한다 — 증거는 백엔드에 있다', () => {
  // 폴백이 만들지 않을 뿐, 원천이 판정해 보낸 값은 믿는다.
  const h = classifyServiceHealth(topo([
    { ...SVC_FORGE, state: 'never_started', observed: false, live: false },
  ]), SVC_NOW);
  assert.strictEqual(h.services[0].state, 'never_started');
  assert.strictEqual(h.services[0].stateFromSource, true);
});

t('계약 밖 철자는 믿지 않고 판정표로 되돌린다', () => {
  const h = classifyServiceHealth(topo([{ ...SVC_FORGE, state: 'DOWN' }]), SVC_NOW);
  assert.strictEqual(h.services[0].state, 'stopped');
  assert.strictEqual(h.services[0].stateFromSource, false);
  assert.ok(SERVICE_STATES.includes(h.services[0].state));
});

t('outageLabel — 없는 기간은 null, 있는 기간은 사람 단위', () => {
  assert.strictEqual(outageLabel(null), null);
  assert.strictEqual(outageLabel(-5), null);
  assert.strictEqual(outageLabel(NaN), null);
  assert.strictEqual(outageLabel(30_000), '1분 미만');
  assert.strictEqual(outageLabel(42 * 60_000), '42분');
  assert.strictEqual(outageLabel(3 * 3600_000), '3시간');
  assert.strictEqual(outageLabel(5 * 24 * 3600_000 + 18 * 3600_000), '5일 18시간');
  assert.strictEqual(outageLabel(2 * 24 * 3600_000), '2일');
});

t('formatUtc — 지역 시간대에 흔들리지 않는다', () => {
  assert.strictEqual(formatUtc('2026-08-11T13:49:02.114000+00:00'), '2026-08-11 13:49 UTC');
  assert.strictEqual(formatUtc(null), null);
  assert.strictEqual(formatUtc('말도 안 되는 값'), null);
});

// ══ leadFinding — 서비스 다운을 이름·경과·조치로 말한다 ══
t('다운 1개면 이름과 재기동 명령이 헤드라인에 온다', () => {
  const health = classifyServiceHealth(topo([SVC_WEB, SVC_FORGE]), SVC_NOW);
  const f = leadFinding({
    deadSources: [], topology: null, serviceHealth: health,
    drift: null, execution: EXECUTION, rows: [], recon: null, gap: null,
  });
  assert.strictEqual(f.tone, 'crit');
  assert.match(f.title, /forge/);
  assert.match(f.title, /응답하지 않/);
  assert.match(f.detail, /5일 18시간/);
  assert.match(f.detail, /자동 재기동 없음/);
  assert.match(f.evidence, /forge\/scripts\/start_backend\.sh/);
});

t('다운 2개면 둘 다 이름이 남는다', () => {
  const health = classifyServiceHealth(topo([SVC_WEB, SVC_FORGE, SVC_RPA]), SVC_NOW);
  const f = leadFinding({
    deadSources: [], topology: null, serviceHealth: health,
    drift: null, execution: EXECUTION, rows: [], recon: null, gap: null,
  });
  assert.match(f.title, /2개/);
  assert.match(f.evidence, /forge/);
  assert.match(f.evidence, /logos_rpa/);
});

t('다운이 없으면 서비스 헤드라인을 만들지 않는다', () => {
  const health = classifyServiceHealth(topo([SVC_WEB, SVC_ONTOLOGY]), SVC_NOW);
  const rows = [{ id: 'a', calls: 5, avgMs: 900, errors: 0, lastCalled: null }];
  const f = leadFinding({
    deadSources: [], topology: null, serviceHealth: health,
    drift: null, execution: EXECUTION, rows, recon: reconcileSuccess(EXECUTION, rows), gap: null,
  });
  assert.strictEqual(f.tone, 'ok');
});

t('판정 원천을 못 읽으면 서비스 판정보다 그것이 먼저다', () => {
  const health = classifyServiceHealth(topo([SVC_FORGE]), SVC_NOW);
  const f = leadFinding({
    deadSources: [{ name: 'topology' }], topology: null, serviceHealth: health,
    drift: null, execution: null, rows: null, recon: null, gap: null,
  });
  assert.strictEqual(f.tone, 'unknown');
});

// ══════════════════════════════════════════════════════════════
// 드리프트 항목 상세 — describeDriftItem / describeDriftGroup
//
// 고정하려는 계약 (load_report_contract.md ③):
//   화면이 에이전트 이름만 보여주던 자리에 원인·근거·조치·코드 위치를 놓는다.
//   ⚠️ 모르면 지어내지 않는다. 빈 패널은 "문제 없음"으로 오독된다.
//   ⚠️ remedy 는 Pulse 가 만든 문장을 **그대로** 쓴다 — 프론트가 만들지 않는다.
//
// 실측 배경(2026-08-17): "부를 수 없는 에이전트 4개" 중 3개는 status=retired
// (의도된 은퇴, 결함 아님), 1개만 진짜 결함(클래스명 불일치)이었다.
// ══════════════════════════════════════════════════════════════

// 계약의 예시 항목 원문 그대로
const ITEM_CLASS_MISMATCH = {
  id: 'forge_generated_387dc0b3',
  detail: 'forge_v6_generated · 2026-08-08 등록',
  cause: 'failed_class_not_found',
  reason: '에이전트 클래스를 찾을 수 없습니다: ForgeGenerated387dc0b3',
  evidence: {
    expected_class: 'ForgeGenerated387dc0b3',
    actual_classes: ['ConvertToBrailleAgent'],
    file_path: '/Users/x/acp_server/agents/forge_generated_387dc0b3.py',
    status: null,
  },
  remedy: '레지스트리의 metadata.class_name 을 파일의 실제 클래스명으로 맞춘다',
};

t('cause 6종이 각각 다른 사람 문장을 갖는다 (뭉치면 할 일이 안 생긴다)', () => {
  const labels = ['loaded', 'skipped_retired', 'failed_class_not_found',
    'failed_module_missing', 'failed_other', 'unknown']
    .map((c) => describeDriftItem({ id: 'a', cause: c }).causeLabel);
  assert.strictEqual(new Set(labels).size, 6, `문구가 겹친다: ${labels.join(' / ')}`);
  labels.forEach((l) => assert.ok(l && l.length > 1));
});

t('결함(failed_*)과 의도된 은퇴는 tone 이 다르다 — 같은 무게로 그리면 경보 피로', () => {
  assert.strictEqual(describeDriftItem({ id: 'a', cause: 'failed_class_not_found' }).tone, 'crit');
  assert.strictEqual(describeDriftItem({ id: 'a', cause: 'failed_module_missing' }).tone, 'crit');
  assert.strictEqual(describeDriftItem({ id: 'a', cause: 'failed_other' }).tone, 'crit');
  assert.strictEqual(describeDriftItem({ id: 'a', cause: 'skipped_retired' }).tone, 'mute');
  assert.strictEqual(describeDriftItem({ id: 'a', cause: 'loaded' }).tone, 'mute');
  // 모름은 '괜찮음'이 아니다 — 별도 tone
  assert.strictEqual(describeDriftItem({ id: 'a', cause: 'unknown' }).tone, 'unknown');
});

t('계약의 결함 항목 — 원인·근거·조치·코드 위치 4가지가 전부 나온다', () => {
  const d = describeDriftItem(ITEM_CLASS_MISMATCH);
  assert.strictEqual(d.cause, 'failed_class_not_found');
  assert.match(d.causeLabel, /클래스를 찾을 수 없/);
  assert.strictEqual(d.reason, '에이전트 클래스를 찾을 수 없습니다: ForgeGenerated387dc0b3');
  assert.match(d.evidence.comparison, /기대 ForgeGenerated387dc0b3/);
  assert.match(d.evidence.comparison, /실제 ConvertToBrailleAgent/);
  assert.strictEqual(d.remedy, '레지스트리의 metadata.class_name 을 파일의 실제 클래스명으로 맞춘다');
  assert.strictEqual(d.filePath, '/Users/x/acp_server/agents/forge_generated_387dc0b3.py');
  // 전부 보고됐으므로 "보고하지 않음" 문구는 없다
  assert.strictEqual(d.unreported, false);
  assert.strictEqual(d.note, null);
  assert.strictEqual(d.evidenceNote, null);
  assert.strictEqual(d.filePathNote, null);
  assert.strictEqual(d.remedyNote, null);
});

t('evidence === null → "ACP 가 이유를 보고하지 않음"을 명시한다 (빈 패널 금지)', () => {
  const d = describeDriftItem({ id: 'a', cause: 'failed_other', reason: '무언가 터짐', evidence: null });
  assert.strictEqual(d.evidence, null);
  assert.match(d.evidenceNote, /ACP 가 이유를 보고하지 않음/);
  assert.strictEqual(d.unreported, true);
  assert.match(d.note, /ACP 가 이유를 보고하지 않음/);
});

t('actual_classes: [] 는 "클래스가 없다"가 아니라 "확인 안 됨" — 추측 금지', () => {
  const d = describeDriftItem({
    id: 'a', cause: 'failed_class_not_found',
    evidence: { expected_class: 'FooAgent', actual_classes: [], file_path: null, status: null },
  });
  assert.strictEqual(d.evidence.actual.length, 0);
  assert.strictEqual(d.evidence.actualUnknown, true);
  assert.match(d.evidence.comparison, /기대 FooAgent/);
  assert.doesNotMatch(d.evidence.comparison, /없음/); // "실제 클래스가 없다"고 말하지 않는다
  assert.match(d.evidence.actualLabel, /확인/);
});

t('expected_class === null — 레지스트리에 class_name 이 없다는 사실을 말한다', () => {
  const d = describeDriftItem({
    id: 'a', cause: 'failed_class_not_found',
    evidence: { expected_class: null, actual_classes: ['RealAgent'], file_path: null, status: null },
  });
  assert.strictEqual(d.evidence.expected, null);
  assert.match(d.evidence.expectedLabel, /class_name/);
  assert.match(d.evidence.comparison, /RealAgent/);
});

t('file_path === null → 코드 위치를 지어내지 않고 모른다고 적는다', () => {
  const d = describeDriftItem({
    id: 'a', cause: 'failed_module_missing',
    evidence: { expected_class: 'FooAgent', actual_classes: [], file_path: null, status: null },
  });
  assert.strictEqual(d.filePath, null);
  assert.match(d.filePathNote, /특정/);
});

t('remedy === "" → 프론트가 조치를 만들어내지 않는다', () => {
  const d = describeDriftItem({ id: 'a', cause: 'failed_other', reason: 'x', remedy: '', evidence: null });
  assert.strictEqual(d.remedy, null);
  assert.ok(d.remedyNote && d.remedyNote.length > 1);
});

t('remedy 는 Pulse 문장을 그대로 통과시킨다 (프론트 판정 금지)', () => {
  const d = describeDriftItem({ id: 'a', cause: 'skipped_retired', remedy: '조치 불필요 — 의도된 은퇴다', evidence: { status: 'retired', actual_classes: [] } });
  assert.strictEqual(d.remedy, '조치 불필요 — 의도된 은퇴다');
  assert.strictEqual(d.evidence.status, 'retired');
});

t('계약 밖 철자의 cause 는 unknown 으로 취급하되 원문을 버리지 않는다', () => {
  const d = describeDriftItem({ id: 'a', cause: 'FAILED_CLASS_NOT_FOUND' });
  assert.strictEqual(d.cause, 'unknown');
  assert.strictEqual(d.rawCause, 'FAILED_CLASS_NOT_FOUND');
  assert.strictEqual(d.tone, 'unknown');
  assert.match(d.causeLabel, /ACP 가 이유를 보고하지 않음/);
});

t('회귀 — 신규 필드가 없는 기존 항목({id, detail})도 깨지지 않는다', () => {
  const d = describeDriftItem({ id: 'forge_generated_ae83152c', detail: 'forge_v6_generated · 등록' });
  assert.strictEqual(d.id, 'forge_generated_ae83152c');
  assert.strictEqual(d.detail, 'forge_v6_generated · 등록');
  assert.strictEqual(d.cause, 'unknown');
  assert.strictEqual(d.rawCause, null);
  assert.strictEqual(d.evidence, null);
  assert.strictEqual(d.remedy, null);
  assert.strictEqual(d.filePath, null);
  assert.strictEqual(d.unreported, true);
  assert.match(d.note, /ACP 가 이유를 보고하지 않음/);
});

t('reason === "" 는 문구 없음 — 빈 문자열을 화면에 흘리지 않는다', () => {
  assert.strictEqual(describeDriftItem({ id: 'a', cause: 'loaded', reason: '' }).reason, null);
});

t('describeDriftGroup — info(의도된 은퇴)는 critical 과 다른 무게·순서', () => {
  const crit = describeDriftGroup({ id: 'agents_registered_not_live', severity: 'critical' });
  const info = describeDriftGroup({ id: 'agents_retired_by_design', severity: 'info' });
  assert.strictEqual(crit.tone, 'crit');
  assert.strictEqual(info.tone, 'info');
  assert.strictEqual(crit.quiet, false);
  assert.strictEqual(info.quiet, true);
  assert.ok(crit.rank < info.rank, 'critical 이 먼저 와야 한다');
});

t('describeDriftGroup — 모르는 severity 를 "괜찮음"으로 접지 않는다', () => {
  const g = describeDriftGroup({ id: 'x', severity: '아무거나' });
  assert.strictEqual(g.quiet, false);
  assert.strictEqual(g.tone, 'unknown');
  const warn = describeDriftGroup({ id: 'y', severity: 'warning' });
  assert.strictEqual(warn.tone, 'warn');
  assert.ok(warn.rank > describeDriftGroup({ severity: 'critical' }).rank);
});

// ══ 은퇴 행의 읽기 결함 2개 (2026-08-17 라이브 관통에서 발견) ══
//
// 라이브 출력이 이랬다:
//   원인  수명주기 상태로 건너뜀 — 의도된 은퇴 — 수명주기 상태로 건너뜀 (status=retired)
//   근거  기대 RgbAgent ↔ 실제 확인되지 않음
//
// ① 라벨과 사유가 같은 말이라 한 줄에 두 번 나왔다.
// ② 더 중요 — 은퇴 항목은 **로드를 시도조차 하지 않았다.** 클래스 대조는
//    일어난 적이 없는데 "기대 ↔ 실제 확인되지 않음"이라고 쓰면 멀쩡한 은퇴를
//    두고 "클래스에 문제가 있나?" 하고 파고들게 만든다. 이 작업이 없애려던
//    바로 그 낭비다.
const ITEM_RETIRED = {
  id: 'forge_generated_ae83152c',
  detail: 'forge_v6_generated · 등록',
  cause: 'skipped_retired',
  reason: '수명주기 상태로 건너뜀 (status=retired)',
  evidence: { expected_class: 'RgbAgent', actual_classes: [], file_path: null, status: 'retired' },
  remedy: '조치 불필요 — 의도된 은퇴다',
};

t('은퇴 행 — 라벨과 같은 말인 사유를 한 번 더 붙이지 않는다', () => {
  const d = describeDriftItem(ITEM_RETIRED);
  assert.strictEqual(d.reasonRedundant, true);
  // 화면이 실제로 쓰는 문자열(라벨 + 표시할 사유)에 같은 어구가 두 번 없어야 한다
  const line = d.causeLabel + (d.reasonRedundant ? '' : ` — ${d.reason}`);
  assert.strictEqual((line.match(/수명주기 상태로 건너뜀/g) || []).length, 1, line);
});

t('은퇴 행 — 근거는 클래스 대조가 아니라 수명주기 상태다', () => {
  const d = describeDriftItem(ITEM_RETIRED);
  assert.strictEqual(d.evidence.kind, 'lifecycle');
  assert.strictEqual(d.evidence.comparison, null);
  assert.match(d.evidence.statement, /retired/);
  assert.match(d.evidence.statement, /로드를 시도하지 않았/);
  assert.strictEqual(d.unreported, false);
});

t('은퇴 행 — expected_class 가 와도 화면에 노출하지 않는다 (RgbAgent 오독)', () => {
  const d = describeDriftItem(ITEM_RETIRED);
  const shown = JSON.stringify(d.evidence);
  assert.doesNotMatch(shown, /RgbAgent/, '시도한 적 없는 대조를 보여주면 안 된다');
  assert.doesNotMatch(shown, /확인되지 않음/);
});

t('은퇴 행 — status 가 없으면 근거를 지어내지 않는다', () => {
  const d = describeDriftItem({
    id: 'a', cause: 'skipped_retired',
    evidence: { expected_class: 'RgbAgent', actual_classes: [], file_path: null, status: null },
  });
  assert.strictEqual(d.evidence, null);
  assert.match(d.evidenceNote, /ACP 가 이유를 보고하지 않음/);
});

t('불변 — failed_class_not_found 의 문구와 근거는 그대로다', () => {
  const d = describeDriftItem(ITEM_CLASS_MISMATCH);
  // 사유는 ACP 원문이라 라벨이 주지 않는 정보를 준다 → 계속 보여준다
  assert.strictEqual(d.reasonRedundant, false);
  assert.strictEqual(d.reason, '에이전트 클래스를 찾을 수 없습니다: ForgeGenerated387dc0b3');
  assert.strictEqual(d.evidence.kind, 'class');
  assert.match(d.evidence.comparison, /기대 ForgeGenerated387dc0b3/);
  assert.match(d.evidence.comparison, /실제 ConvertToBrailleAgent/);
  assert.strictEqual(d.filePath, '/Users/x/acp_server/agents/forge_generated_387dc0b3.py');
});

t('중복 판정은 원인 enum 이 아니라 내용으로 한다 — 새 정보가 있으면 남긴다', () => {
  const d = describeDriftItem({
    ...ITEM_RETIRED,
    reason: '2026-08-01 운영 승인 A-12 로 비활성화',
  });
  assert.strictEqual(d.reasonRedundant, false);
  assert.match(d.reason, /A-12/);
});

// ══════════════════════════════════════════════════════════════
// Zone A — 상태 스트립 (buildStatusStrip)
//
// 화면이 세로 스택 9개라 "지금 괜찮은가"를 알려면 스크롤해야 했다.
// 한 줄로 답하되, 조용해지는 대가로 사실을 잃으면 안 된다:
//   · 원천을 못 읽으면 0 이 아니라 '—' 이고 quiet 가 아니다
//   · 이상이 둘 이상이면 전부 나열한다 (하나로 뭉개면 두 번째를 못 본다)
// ══════════════════════════════════════════════════════════════

const HEALTH_OK = classifyServiceHealth(topo([SVC_WEB]), SVC_NOW);
const HEALTH_DOWN2 = classifyServiceHealth(topo([SVC_WEB, SVC_FORGE, SVC_RPA]), SVC_NOW);
const DRIFT_CLEAN = { groups: [], totalCount: 0, criticalCount: 0, unavailableSources: [], period: '7d' };
const DRIFT_DIRTY = {
  groups: [
    { id: 'agents_registered_not_live', label: '등록됐지만 부를 수 없음', service: 'acp', severity: 'critical', certain: true, count: 4, shown: 4, truncated: false, items: [] },
    { id: 'kg_agents_not_registered', label: 'KG 잔재', service: 'ontology', severity: 'warning', certain: true, count: 73, shown: 12, truncated: true, items: [] },
  ],
  totalCount: 77, criticalCount: 4, unavailableSources: [], period: '7d',
};
const RECON_CLEAN = { summaryPct: 100, observedErrors: 0, failingAgents: [], misleading: false };
const RECON_FAIL = {
  summaryPct: 100, observedErrors: 2, misleading: true,
  failingAgents: [{ id: 'content_formatter_agent', errors: 2 }],
};

t('스트립 — 전부 정상이면 quiet=true, tone ok, 이상 목록은 비어 있다', () => {
  const s = buildStatusStrip({
    serviceHealth: HEALTH_OK, drift: DRIFT_CLEAN, deadSources: [],
    execution: EXECUTION, recon: RECON_CLEAN,
  });
  assert.strictEqual(s.quiet, true);
  assert.strictEqual(s.tone, 'ok');
  assert.strictEqual(s.anomalies.length, 0);
  // 조용해도 근거는 남긴다 — "무엇을 봤길래 정상인가"
  assert.match(s.basis, /405/);
});

t('스트립 — 원천을 못 읽으면 0 이 아니라 —, quiet 아님', () => {
  const s = buildStatusStrip({
    serviceHealth: null, drift: null, deadSources: [{ name: 'dashboard', src: unavailable('ECONNREFUSED') }],
    execution: null, recon: { summaryPct: null, observedErrors: null, failingAgents: [], misleading: false },
  });
  assert.strictEqual(s.quiet, false);
  assert.strictEqual(s.tone, 'unknown');
  const byId = Object.fromEntries(s.chips.map((c) => [c.id, c]));
  assert.strictEqual(byId.services.value, '—');
  assert.strictEqual(byId.critical.value, '—');
  assert.strictEqual(byId.ghost.value, '—');
  // 원천이 죽었다는 사실 자체가 칩으로 보여야 한다
  assert.ok(byId.sources, '판정 원천 칩이 있어야 한다');
  // 근거를 지어내지 않는다
  assert.strictEqual(s.basis, null);
  assert.ok(s.anomalies.some((a) => a.id === 'sources'));
});

t('스트립 — 이상이 여럿이면 전부 나열한다 (서비스는 개별 항목으로)', () => {
  const s = buildStatusStrip({
    serviceHealth: HEALTH_DOWN2, drift: DRIFT_DIRTY, deadSources: [],
    execution: EXECUTION, recon: RECON_FAIL,
  });
  assert.strictEqual(s.quiet, false);
  assert.strictEqual(s.tone, 'crit');
  const ids = s.anomalies.map((a) => a.id);
  // 다운 2개가 하나로 뭉개지면 두 번째(logos_rpa)가 화면에서 사라진다
  assert.ok(ids.includes('service:forge'), ids.join(','));
  assert.ok(ids.includes('service:logos_rpa'), ids.join(','));
  assert.ok(ids.includes('drift_critical'));
  assert.ok(ids.includes('failures'));
  assert.ok(s.anomalies.length >= 4);
  // 가장 심각한 것이 앞 — 접었을 때 잘려도 crit 이 먼저 남는다
  assert.strictEqual(s.anomalies[0].tone, 'crit');
});

t('스트립 — 유령/critical 은 드리프트 판정을 그대로 읽는다 (프론트 재계산 없음)', () => {
  const s = buildStatusStrip({
    serviceHealth: HEALTH_OK, drift: DRIFT_DIRTY, deadSources: [],
    execution: EXECUTION, recon: RECON_CLEAN,
  });
  const byId = Object.fromEntries(s.chips.map((c) => [c.id, c]));
  assert.strictEqual(byId.critical.value, '4');
  assert.strictEqual(byId.ghost.value, '4');   // agents_registered_not_live 그룹의 count
  assert.strictEqual(byId.critical.tone, 'crit');
});

t('스트립 — 확인 못 한 서비스는 정상으로 접지 않는다', () => {
  const health = classifyServiceHealth(topo([SVC_WEB, SVC_UNCHECKED]), SVC_NOW);
  const s = buildStatusStrip({
    serviceHealth: health, drift: DRIFT_CLEAN, deadSources: [],
    execution: EXECUTION, recon: RECON_CLEAN,
  });
  assert.strictEqual(s.quiet, false);
  assert.strictEqual(s.tone, 'unknown');
  assert.ok(s.anomalies.some((a) => a.id === 'services_unchecked'));
});

t('스트립 — 요약이 삼킨 실패도 이상으로 센다', () => {
  const s = buildStatusStrip({
    serviceHealth: HEALTH_OK, drift: DRIFT_CLEAN, deadSources: [],
    execution: EXECUTION, recon: RECON_FAIL,
  });
  assert.strictEqual(s.quiet, false);
  const f = s.anomalies.find((a) => a.id === 'failures');
  assert.ok(f);
  assert.match(f.detail, /반올림/);
});

// ══════════════════════════════════════════════════════════════
// 서브시스템 8칸 · 손봐야 할 것 (GET /api/v1/system/subsystems)
//
// 🎯 왜 (2026-08-18, subsystems_contract.md)
//   Overview 가 dashboard·drift 두 원천만 읽고 있었다. 나머지 6개를 올려보니
//   기존 1위(실행 실패 6건)보다 큰 문제가 둘 있었다 — GNN+RL 채택률 0%,
//   병렬 검증 5/10 실패. 화면에 아예 없던 사실이다.
//
// 🎯 이 블록이 고정하는 계약
//   · 8칸은 파이프라인 순서(order 1~8) 고정 — 원천이 섞어 보내도 화면은 안 섞인다
//   · `unknown` = 원천을 못 읽음. `ok` 도 0 도 아니다 (값은 '—')
//   · 원천 자체가 죽으면 8칸 **전부** 모름 — 빈 화면이나 정상으로 접지 않는다
//   · `cumulative` 는 기간 선택과 무관하다 — 화면에 눈에 보이게 표시한다
//   · tasks 정렬은 Pulse 가 한 것을 그대로 쓴다 (프론트가 다시 정렬하지 않는다)
// ══════════════════════════════════════════════════════════════

/** 계약 예시 그대로. 일부러 order 를 섞어 보낸다 — 화면이 다시 세우는지 본다 */
const SUBSYS_RAW = [
  { id: 'harness', label: '하네스', order: 7, state: 'ok', value: '15.8초', unit: 'p99', reading: '한도 120초 · 차단 0건', scope: 'period', source: 'harness' },
  { id: 'ontology', label: '계획', order: 1, state: 'critical', value: '1,028', unit: '선택', reading: 'GNN+RL 채택 0% · span 60', scope: 'cumulative', source: 'decisions' },
  { id: 'federation', label: '연합', order: 8, state: 'idle', value: '0', unit: '기관', reading: '외부 노드 연결 없음', scope: 'period', source: 'federation' },
  { id: 'acp_server', label: '실행', order: 2, state: 'warning', value: '102', unit: '에이전트', reading: '호출 56 · 실패 6 · span 320', scope: 'period', source: 'dashboard' },
  { id: 'llm', label: '모델', order: 3, state: 'ok', value: '$0.040', unit: null, reading: '토큰 383K · span 288', scope: 'period', source: 'dashboard' },
  { id: 'forge', label: '생성', order: 4, state: 'unknown', value: null, unit: null, reading: null, scope: 'period', source: 'forge' },
  { id: 'test_runs', label: '검증', order: 5, state: 'critical', value: '42', unit: '/57', reading: '73.7% · parallel 5/10 실패', scope: 'cumulative', source: 'test_runs' },
  { id: 'learning', label: '학습', order: 6, state: 'warning', value: '0', unit: '개선 적용', reading: '만족도 0.57 · 7건 중 3건 부정', scope: 'cumulative', source: 'learning' },
];
const SUBSYS_TASKS = [
  { id: 'gnn_rl_unused', severity: 'critical', kind: '학습 미사용', value: '0%', subject: 'ontology · GNN+RL 선택기', reading: '1,028번 선택하는 동안 학습 가중치를 한 번도 쓰지 않았습니다 — 전부 fallback(685)', scope: 'cumulative', source: 'decisions' },
  { id: 'parallel_fail', severity: 'critical', kind: '검증 실패', value: '5/10', subject: 'parallel 시나리오', reading: '병렬 패턴이 절반 실패합니다', scope: 'cumulative', source: 'test_runs' },
  { id: 'exec_fail', severity: 'critical', kind: '실행 실패', value: '6건', subject: 'content_formatter_agent', reading: '56건 중 6건이 전부 이 에이전트에서', scope: 'period', source: 'dashboard' },
  { id: 'learning_sat', severity: 'warning', kind: '만족도 낮음', value: '0.57', subject: 'learning · 사용자 피드백', reading: '7건 중 3건이 부정입니다', scope: 'cumulative', source: 'learning' },
];
const SUBSYS_OK = ok({
  period: '7d', since: '2026-08-11T00:00:00+00:00',
  subsystems: SUBSYS_RAW, tasks: SUBSYS_TASKS,
  unavailable: [{ source: 'forge', reason: 'HTTP 500' }],
});

t('서브시스템 — 원천이 섞어 보내도 화면은 파이프라인 순서 8칸', () => {
  const v = buildSubsystemCells(SUBSYS_OK);
  assert.strictEqual(v.cells.length, 8);
  assert.deepStrictEqual(v.cells.map((c) => c.id), SUBSYSTEM_SKELETON.map((s) => s.id));
  assert.deepStrictEqual(v.cells.map((c) => c.order), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.strictEqual(v.sourceReadable, true);
});

t('서브시스템 — 상태칩만 색을 갖는다 (critical/warning/ok/idle/unknown)', () => {
  const v = buildSubsystemCells(SUBSYS_OK);
  const by = Object.fromEntries(v.cells.map((c) => [c.id, c]));
  assert.strictEqual(by.ontology.tone, 'crit');
  assert.strictEqual(by.acp_server.tone, 'warn');
  assert.strictEqual(by.llm.tone, 'mute');       // 정상까지 색칠하지 않는다
  assert.strictEqual(by.federation.tone, 'mute');
  assert.strictEqual(by.forge.tone, 'unknown');
  assert.strictEqual(by.ontology.stateLabel, '이상');
  assert.strictEqual(by.llm.stateLabel, '정상');
  // 연합의 유휴는 "연결이 없다"는 뜻이라 다른 말을 쓴다 (시안 그대로)
  assert.strictEqual(by.federation.stateLabel, '미연결');
});

t('서브시스템 — unknown 은 값 자리에 — 와 "원천을 읽지 못했습니다"', () => {
  const v = buildSubsystemCells(SUBSYS_OK);
  const forge = v.cells.find((c) => c.id === 'forge');
  assert.strictEqual(forge.unknown, true);
  assert.strictEqual(forge.value, '—');
  assert.strictEqual(forge.reading, '원천을 읽지 못했습니다');
  // 사유는 버리지 않는다 — unavailable 에 실려온 것을 그대로 붙인다
  assert.strictEqual(forge.reason, 'HTTP 500');
  assert.strictEqual(v.unknownCount, 1);
});

t('서브시스템 — cumulative 는 기간과 무관하다는 표시를 갖는다', () => {
  const v = buildSubsystemCells(SUBSYS_OK);
  const by = Object.fromEntries(v.cells.map((c) => [c.id, c]));
  assert.strictEqual(by.ontology.cumulative, true);
  assert.strictEqual(by.test_runs.cumulative, true);
  assert.strictEqual(by.learning.cumulative, true);
  assert.strictEqual(by.acp_server.cumulative, false);
  assert.strictEqual(v.cumulativeCount, 3);
  // 화면이 붙일 배지 문구도 여기서 고정한다 (두 곳에 쓰지 않기 위해)
  assert.strictEqual(by.ontology.scopeBadge, '누적');
  assert.strictEqual(by.acp_server.scopeBadge, null);
  assert.match(v.cumulativeNote, /기간/);
});

t('서브시스템 — 원천 자체를 못 읽으면 8칸 전부 모름 (0 도 정상도 아니다)', () => {
  const v = buildSubsystemCells(unavailable('fetch failed'));
  assert.strictEqual(v.sourceReadable, false);
  assert.strictEqual(v.cells.length, 8);
  assert.ok(v.cells.every((c) => c.state === 'unknown' && c.value === '—'));
  assert.ok(v.cells.every((c) => c.reading === '원천을 읽지 못했습니다'));
  assert.strictEqual(v.unknownCount, 8);
  // 라벨은 계약이 고정한 것이라 원천이 죽어도 남는다 (빈 화면 금지)
  assert.strictEqual(v.cells[0].label, '계획');
  assert.strictEqual(v.cells[0].id, 'ontology');
});

t('서브시스템 — 로딩 중도 모름이다 (0 으로 뭉개지 않는다)', () => {
  const v = buildSubsystemCells(loading());
  assert.strictEqual(v.sourceReadable, false);
  assert.strictEqual(v.unknownCount, 8);
});

t('서브시스템 — 계약 밖 id 가 와도 버리지 않고 뒤에 붙인다', () => {
  const v = buildSubsystemCells(ok({
    period: '7d', since: null, tasks: [],
    subsystems: [...SUBSYS_RAW, { id: 'mystery', label: '???', order: 9, state: 'ok', value: '1', reading: 'x', scope: 'period', source: 'x' }],
  }));
  assert.strictEqual(v.cells.length, 9);
  assert.strictEqual(v.cells[8].id, 'mystery');
});

t('서브시스템 — 계약 밖 state 철자는 믿지 않고 모름으로 둔다', () => {
  const v = buildSubsystemCells(ok({
    period: '7d', since: null, tasks: [],
    subsystems: [{ id: 'ontology', label: '계획', order: 1, state: 'DEGRADED', value: '9', reading: 'x', scope: 'period', source: 'decisions' }],
  }));
  const c = v.cells.find((x) => x.id === 'ontology');
  assert.strictEqual(c.state, 'unknown');
  assert.strictEqual(c.value, '—');
});

t('손봐야 할 것 — Pulse 가 준 순서를 프론트가 다시 정렬하지 않는다', () => {
  // 일부러 severity 가 뒤섞인 순서로 준다. 그대로 나와야 한다.
  const shuffled = [SUBSYS_TASKS[3], SUBSYS_TASKS[0], SUBSYS_TASKS[2], SUBSYS_TASKS[1]];
  const v = buildTaskList(ok({ period: '7d', since: null, subsystems: [], tasks: shuffled }));
  assert.deepStrictEqual(v.tasks.map((x) => x.id), shuffled.map((x) => x.id));
  assert.deepStrictEqual(v.tasks.map((x) => x.index), ['01', '02', '03', '04']);
});

t('손봐야 할 것 — 번호·심각도·누적 표시', () => {
  const v = buildTaskList(SUBSYS_OK);
  assert.strictEqual(v.count, 4);
  assert.strictEqual(v.quiet, false);
  const first = v.tasks[0];
  assert.strictEqual(first.index, '01');
  assert.strictEqual(first.value, '0%');            // Pulse 가 정한 형식 그대로
  assert.strictEqual(first.tone, 'crit');
  assert.strictEqual(first.severityLabel, '심각');
  assert.strictEqual(first.kind, '학습 미사용');
  assert.strictEqual(first.scopeBadge, '누적');
  assert.strictEqual(v.tasks[3].tone, 'warn');
  assert.strictEqual(v.tasks[2].scopeBadge, null);  // period 항목엔 배지가 없다
  // 시안 머리말 "심각도 순 · N개 원천에서" — decisions·test_runs·dashboard·learning
  assert.strictEqual(v.sourceCount, 4);
});

t('손봐야 할 것 — 빈 배열이면 조용한 상태 (백지가 아니라 근거를 남긴다)', () => {
  const v = buildTaskList(ok({ period: '7d', since: null, subsystems: SUBSYS_RAW, tasks: [] }));
  assert.strictEqual(v.count, 0);
  assert.strictEqual(v.quiet, true);
  assert.strictEqual(v.sourceReadable, true);
  assert.match(v.emptyTitle, /손봐야 할 것이 없습니다/);
  // 백지가 아니라 "무엇을 근거로 없는지"
  assert.match(v.emptyDetail, /8개 서브시스템/);
});

t('손봐야 할 것 — 원천을 못 읽으면 조용한 상태가 아니라 모름이다', () => {
  const v = buildTaskList(unavailable('boom'));
  assert.strictEqual(v.sourceReadable, false);
  assert.strictEqual(v.quiet, false);       // 0건과 모름을 같은 화면으로 접지 않는다
  assert.strictEqual(v.count, null);
  assert.match(v.emptyDetail, /읽지 못/);
});

t('손봐야 할 것 — 계약 밖 severity 는 색을 지어내지 않는다', () => {
  const v = buildTaskList(ok({
    period: '7d', since: null, subsystems: [],
    tasks: [{ id: 'x', severity: 'blocker', kind: 'k', value: '1', subject: 's', reading: 'r', scope: 'period', source: 'q' }],
  }));
  assert.strictEqual(v.tasks[0].tone, 'unknown');
  assert.strictEqual(v.tasks[0].severityLabel, '알 수 없음');
});

t('손봐야 할 것 — 목록에 없는 것을 각주로 적는다 (미계측 · 의도된 은퇴)', () => {
  const latencyView = buildLatencyView(normalizeAgentRows(REAL_DASHBOARD));
  const drift = {
    groups: [
      { id: 'agents_retired_by_design', label: '은퇴', service: 'acp', severity: 'info', certain: true, count: 3, shown: 3, truncated: false, items: [] },
      { id: 'agents_live_not_observed', label: '미사용', service: 'acp', severity: 'info', certain: true, count: 13, shown: 12, truncated: true, items: [] },
    ],
    totalCount: 16, criticalCount: 0, unavailableSources: [], period: '7d',
  };
  const notes = buildTaskFootnote({ latencyView, drift });
  assert.ok(notes.some((n) => /안 잰 것/.test(n)));      // 미계측을 "빠름"으로 두지 않는다
  assert.ok(notes.some((n) => /은퇴 3건/.test(n)));
  assert.ok(notes.some((n) => /13개/.test(n)));
  // 근거가 없으면 각주도 없다 — 문장을 지어내지 않는다
  assert.deepStrictEqual(buildTaskFootnote({ latencyView: null, drift: null }), []);
});

// ══ 상태 한 줄 (시안 2번 블록) ══

const EVENTS_OK = ok({
  period: '24h', total: 28,
  by_type: [
    { event_type: 'circuit_breaker.opened', severity: 'warning', count: 10, last_seen: '2026-08-18T00:00:00Z' },
    { event_type: 'auto_restarted', severity: 'warning', count: 7, last_seen: '2026-08-18T00:00:00Z' },
    { event_type: 'restart_throttled', severity: 'critical', count: 1, last_seen: '2026-08-18T00:00:00Z' },
  ],
});

t('상태 한 줄 — 전부 응답이면 조용한 한 문장', () => {
  const v = buildStatusLine({ serviceHealth: HEALTH_OK, agentCount: 102, events: EVENTS_OK, eventPeriod: '24h' });
  assert.strictEqual(v.tone, 'ok');
  assert.match(v.label, /전부 응답/);
  assert.match(v.detail, /에이전트 102개/);
  assert.match(v.detail, /이벤트 28건/);
});

t('상태 한 줄 — 다운은 이름을 전부 말한다 (뭉개면 두 번째가 사라진다)', () => {
  const v = buildStatusLine({ serviceHealth: HEALTH_DOWN2, agentCount: 102, events: EVENTS_OK, eventPeriod: '24h' });
  assert.strictEqual(v.tone, 'crit');
  assert.match(v.label, /응답 없음/);
  assert.ok(HEALTH_DOWN2.down.every((s) => v.label.includes(s.label)));
});

t('상태 한 줄 — 가동 판정 원천이 없으면 "정상"이라 말하지 않는다', () => {
  const v = buildStatusLine({ serviceHealth: null, agentCount: 102, events: null, eventPeriod: '24h' });
  assert.strictEqual(v.tone, 'unknown');
  assert.match(v.label, /판정할 수 없|알 수 없/);
  assert.match(v.detail, /이벤트 원천/);   // 이벤트 0건이라 말하지 않는다
});

t('상태 한 줄 — 이벤트 원천이 200 으로 error 를 실어 보내도 모름으로 읽는다', () => {
  // Pulse events/stats 는 실패해도 200 + {"error": ...} 를 낸다 (총 0 건으로 보인다)
  const v = buildStatusLine({
    serviceHealth: HEALTH_OK, agentCount: 102, eventPeriod: '24h',
    events: ok({ period: '24h', by_type: [], total: 0, error: 'db down' }),
  });
  assert.match(v.detail, /이벤트 원천/);
});

// ══ 규모 (시안 4번 블록) ══

t('규모 — 4개 수치와 추이. 형식은 Pulse 값을 옮기기만 한다', () => {
  const m = buildScaleMetrics({ execution: EXECUTION, costs: COSTS, gap: { costPct: 80, callPct: 3, hiddenCost: [], any: true }, trend: TREND3 });
  assert.strictEqual(m.length, 4);
  assert.deepStrictEqual(m.map((x) => x.id), ['calls', 'cost', 'latency', 'peak']);
  assert.strictEqual(m[0].value, '405');
  assert.match(m[1].sub, /80% 귀속 불명/);
  assert.strictEqual(m[2].value, formatMs(EXECUTION.avgDurationMs));
});

t('규모 — 판정 원천이 없으면 0 이 아니라 —', () => {
  const m = buildScaleMetrics({ execution: null, costs: null, gap: null, trend: null });
  assert.ok(m.every((x) => x.value === '—'));
  assert.ok(m.every((x) => x.unknown === true));
});

t('규모 — 최고 부하는 추이에서 고른다 (없으면 지어내지 않는다)', () => {
  const p = peakLoad(TREND3);
  assert.strictEqual(p.calls, 12);
  assert.strictEqual(peakLoad(null), null);
  assert.strictEqual(peakLoad([]), null);
});

// ══ 배경 (시안 5번 블록) ══

t('배경 — 이벤트·KG 잔재·은퇴/미사용 세 줄', () => {
  const drift = {
    groups: [
      { id: 'agents_kg_only', label: 'KG 에만 남은 잔재', service: 'ontology', severity: 'warning', certain: true, count: 73, shown: 12, truncated: true, items: [] },
      { id: 'agents_retired_by_design', label: '의도적으로 은퇴됨', service: 'acp_server', severity: 'info', certain: true, count: 3, shown: 3, truncated: false, items: [] },
      { id: 'agents_live_not_observed', label: '살아있으나 호출 없음', service: 'acp_server', severity: 'info', certain: true, count: 13, shown: 12, truncated: true, items: [] },
    ],
    totalCount: 89, criticalCount: 0, unavailableSources: [], period: '7d',
  };
  const b = buildBackdrop({ events: EVENTS_OK, drift, eventPeriod: '24h' });
  assert.strictEqual(b.length, 3);
  assert.match(b[0].label, /런타임 이벤트 28건/);
  assert.match(b[0].detail, /회로 차단 10/);     // 원문 event_type 이 아니라 사람 말
  assert.match(b[1].label, /KG 잔재 73/);
  assert.match(b[2].label, /은퇴 3/);
  assert.match(b[2].label, /미사용 13/);
  assert.strictEqual(b[2].tone, 'mute');         // 결함이 아니다 — 색을 쓰지 않는다
});

t('배경 — 원천이 없으면 0 이라 말하지 않는다', () => {
  const b = buildBackdrop({ events: null, drift: null, eventPeriod: '24h' });
  assert.strictEqual(b.length, 3);
  assert.ok(b.every((x) => x.unknown === true));
  assert.match(b[0].detail, /읽지 못/);
});

t('갱신 신선도 — 초 단위까지 말한다 (모르면 null)', () => {
  assert.strictEqual(freshnessLabel(12000), '12초 전 갱신');
  assert.strictEqual(freshnessLabel(90 * 1000), '1분 전 갱신');
  assert.strictEqual(freshnessLabel(3 * 3600 * 1000), '3시간 전 갱신');
  assert.strictEqual(freshnessLabel(null), null);   // '—초 전' 같은 문장을 만들지 않는다
});

// ══ 회귀 — 기존 서비스·드리프트 판정은 그대로다 ══

t('회귀 — 서비스 다운 판정과 드리프트 상세는 이번 개편으로 바뀌지 않았다', () => {
  assert.strictEqual(HEALTH_DOWN2.down.length, 2);
  assert.strictEqual(HEALTH_DOWN2.allUp, false);
  const strip = buildStatusStrip({
    serviceHealth: HEALTH_DOWN2, drift: DRIFT_DIRTY, deadSources: [],
    execution: EXECUTION, recon: RECON_FAIL,
  });
  assert.strictEqual(strip.quiet, false);
  assert.ok(strip.anomalies.some((a) => a.id.startsWith('service:')));
  const v = describeDriftItem(ITEM_CLASS_MISMATCH);
  assert.strictEqual(v.cause, 'failed_class_not_found');
  assert.ok(v.remedy);
});

// ── 결과 ──
console.log(`\n  overviewInsights: ${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach((f) => console.error(`  ✗ ${f}`)); process.exit(1); }
console.log('  ✓ 전부 통과\n');
