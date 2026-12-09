/**
 * adminSources 순수 헬퍼 테스트 — 러너 부재로 node 직접 실행.
 * 실행: node utils/adminSources.test.mjs
 *
 * 계약의 핵심 (이 파일이 지키는 것):
 *   1. 판정은 Pulse 가 한다 — 프론트는 읽어서 형태만 고른다. 여기 어떤 함수도
 *      성공률·유령·불일치를 스스로 계산하지 않는다.
 *   2. "모름"과 "없음"은 다르다 — 원천을 못 읽으면 null 을 돌려주고,
 *      절대 0 이나 빈 배열("이상 없음")으로 뭉개지 않는다.
 */
import assert from 'node:assert';
import {
  loading, ok, unavailable, isReadable,
  summarizeExecution, indexAgentStats, joinRoster,
  summarizeDrift, summarizeAssetSources, selectDiscrepancies,
  deriveServices, fmtCount,
} from './adminSources.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }

// ── 원천 상태 3-상태 ──────────────────────────────────────────

t('isReadable — ok 만 읽을 수 있다', () => {
  assert.strictEqual(isReadable(ok({ a: 1 })), true);
  assert.strictEqual(isReadable(loading()), false);
  assert.strictEqual(isReadable(unavailable('ECONNREFUSED')), false);
  assert.strictEqual(isReadable(undefined), false);
});

t('unavailable 은 사유를 보존한다 (화면이 이유를 말할 수 있어야 한다)', () => {
  const s = unavailable('timeout');
  assert.strictEqual(s.status, 'unavailable');
  assert.strictEqual(s.error, 'timeout');
  assert.strictEqual(s.data, null);
});

t('ok(null) 은 읽을 수 없음 — 빈 응답을 판정으로 오인하지 않는다', () => {
  assert.strictEqual(isReadable(ok(null)), false);
});

// ── 실행 요약 (Pulse /dashboard) ──────────────────────────────

const DASH = {
  summary: {
    period: '7d', total_calls: 338, success_rate: 1.0, avg_duration_ms: 5427.3,
    total_tokens: 1264288, total_cost_usd: 0.1431, active_agents: 44,
  },
  agents: [
    { agent_id: 'internet_agent', total_calls: 16, success_rate: 1.0, error_count: 0, total_cost_usd: 0.0003, avg_duration_ms: 7570.6, last_called: '2026-07-31T06:00:31Z' },
    { agent_id: 'weather_agent', total_calls: 12, success_rate: 0.5, error_count: 6, total_cost_usd: 0.0022, avg_duration_ms: 9284.4, last_called: '2026-07-31T08:22:09Z' },
  ],
};

t('summarizeExecution — Pulse 요약을 그대로 옮긴다 (재계산 없음)', () => {
  const s = summarizeExecution(ok(DASH));
  assert.strictEqual(s.totalCalls, 338);
  assert.strictEqual(s.activeAgents, 44);
  assert.strictEqual(s.totalCostUsd, 0.1431);
  // Pulse 는 0..1 비율, 화면은 % — 표기 변환만 허용
  assert.strictEqual(s.successRatePct, 100);
});

t('summarizeExecution — 원천 못 읽으면 null (0 아님)', () => {
  assert.strictEqual(summarizeExecution(unavailable('down')), null);
  assert.strictEqual(summarizeExecution(loading()), null);
});

t('summarizeExecution — summary 필드가 비면 그 값만 null', () => {
  const s = summarizeExecution(ok({ summary: { total_calls: 5 }, agents: [] }));
  assert.strictEqual(s.totalCalls, 5);
  assert.strictEqual(s.successRatePct, null, '성공률 미제공 → 100% 로 날조 금지');
  assert.strictEqual(s.activeAgents, null);
});

t('indexAgentStats — agent_id 로 색인', () => {
  const idx = indexAgentStats(ok(DASH));
  assert.strictEqual(idx.weather_agent.total_calls, 12);
  assert.strictEqual(idx.weather_agent.error_count, 6);
  assert.strictEqual(idx.internet_agent.successRatePct, 100);
  assert.strictEqual(idx.weather_agent.successRatePct, 50);
});

t('indexAgentStats — 원천 못 읽으면 null', () => {
  assert.strictEqual(indexAgentStats(unavailable('x')), null);
});

// ── 명부(ACP) × 판정(Pulse) 결합 ──────────────────────────────

const ROSTER = [
  { agent_id: 'internet_agent', name: '인터넷', type: 'llm', description: '' },
  { agent_id: 'idle_agent', name: '유휴', type: 'llm', description: '' },
];

t('joinRoster — 명부는 ACP, 수치는 Pulse', () => {
  const rows = joinRoster(ROSTER, indexAgentStats(ok(DASH)));
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].stats.total_calls, 16);
  assert.strictEqual(rows[0].statsKnown, true);
});

t('joinRoster — Pulse 에 없는 에이전트 = 관측 0회 (판정 원천은 읽혔다)', () => {
  const rows = joinRoster(ROSTER, indexAgentStats(ok(DASH)));
  const idle = rows.find(r => r.agent.agent_id === 'idle_agent');
  assert.strictEqual(idle.stats, null);
  assert.strictEqual(idle.statsKnown, true, '원천은 읽혔으므로 "관측 없음"이 맞다');
});

t('joinRoster — Pulse 자체를 못 읽으면 statsKnown=false ("모름")', () => {
  const rows = joinRoster(ROSTER, null);
  assert.deepStrictEqual(rows.map(r => r.statsKnown), [false, false]);
  assert.deepStrictEqual(rows.map(r => r.stats), [null, null]);
});

t('joinRoster — 명부가 비어도 터지지 않는다', () => {
  assert.deepStrictEqual(joinRoster(null, null), []);
  assert.deepStrictEqual(joinRoster([], {}), []);
});

// ── Drift (Pulse 가 판정한 유령·미사용) ────────────────────────

const DRIFT = {
  window: { period: '7d' },
  groups: [
    { id: 'agents_live_not_observed', label: '살아있으나 호출 안 됨', service: 'acp_server', severity: 'info', certain: true, count: 63, shown: 50, truncated: true, covers: [], items: [{ id: 'a', detail: '' }] },
    { id: 'agents_registered_not_live', label: '등록됐으나 런타임에 없음', service: 'acp_server', severity: 'critical', certain: true, count: 5, shown: 5, truncated: false, covers: ['agents_registered_vs_live'], items: [] },
    { id: 'grown_slices_never_reused', label: '재사용 0', service: 'forge', severity: 'warning', certain: true, count: 9, shown: 9, truncated: false, covers: [], items: [] },
  ],
  unavailable: [],
};

t('summarizeDrift — 심각도 순 정렬 (critical → warning → info)', () => {
  const s = summarizeDrift(ok(DRIFT));
  assert.deepStrictEqual(s.groups.map(g => g.severity), ['critical', 'warning', 'info']);
});

t('summarizeDrift — 건수는 Pulse count 합, 스스로 세지 않는다', () => {
  const s = summarizeDrift(ok(DRIFT));
  assert.strictEqual(s.totalCount, 77); // 63 + 5 + 9
  assert.strictEqual(s.criticalCount, 5);
});

t('summarizeDrift — 원천 못 읽으면 null ("이상 없음" 으로 렌더 금지)', () => {
  assert.strictEqual(summarizeDrift(unavailable('down')), null);
  assert.strictEqual(summarizeDrift(loading()), null);
});

t('summarizeDrift — groups 빈 배열은 진짜 "이상 없음"', () => {
  const s = summarizeDrift(ok({ groups: [], unavailable: [] }));
  assert.deepStrictEqual(s.groups, []);
  assert.strictEqual(s.totalCount, 0);
});

t('summarizeDrift — Pulse 가 못 읽은 하위 원천을 그대로 전달', () => {
  const s = summarizeDrift(ok({ groups: [], unavailable: [{ id: 'ontology_kg', error: 'no file' }] }));
  assert.strictEqual(s.unavailableSources.length, 1);
});

// ── Assets (원천별 자산 수 + Pulse 가 판정한 불일치) ────────────

const ASSETS = {
  sources: [
    { id: 'acp_registry', label: 'ACP 레지스트리', origin: 'agents.json', kind: 'file', count: 102, available: true, error: null },
    { id: 'acp_live', label: 'ACP 라이브', origin: 'list_agents', kind: 'service', count: 97, available: true, error: null },
    { id: 'ontology_kg', label: '온톨로지 KG', origin: 'kg.json', kind: 'file', count: null, available: false, error: 'not found' },
  ],
  discrepancies: [
    { id: 'agents_registered_vs_live', label: '등록 ↔ 라이브', a: { source: 'acp_registry', count: 102 }, b: { source: 'acp_live', count: 97 }, delta: 5, certain: true, examples: [] },
    { id: 'agents_registry_vs_kg', label: '등록 ↔ KG', a: { source: 'acp_registry', count: 102 }, b: { source: 'ontology_kg', count: 170 }, delta: 68, certain: true, examples: [] },
  ],
};

t('summarizeAssetSources — 못 읽은 원천을 count 0 으로 바꾸지 않는다', () => {
  const src = summarizeAssetSources(ok(ASSETS));
  const kg = src.find(s => s.id === 'ontology_kg');
  assert.strictEqual(kg.count, null);
  assert.strictEqual(kg.available, false);
  assert.strictEqual(kg.error, 'not found');
});

t('selectDiscrepancies — drift 가 covers 로 흡수한 항목은 빼서 두 번 말하지 않는다', () => {
  const list = selectDiscrepancies(ok(ASSETS), ok(DRIFT));
  assert.deepStrictEqual(list.map(d => d.id), ['agents_registry_vs_kg']);
});

t('selectDiscrepancies — drift 를 못 읽으면 흡수 판단 불가 → 전부 표시', () => {
  const list = selectDiscrepancies(ok(ASSETS), unavailable('down'));
  assert.strictEqual(list.length, 2);
});

t('selectDiscrepancies — assets 를 못 읽으면 null', () => {
  assert.strictEqual(selectDiscrepancies(unavailable('x'), ok(DRIFT)), null);
});

// ── 서비스 토폴로지 (Pulse 가 판정한 가동 여부) ─────────────────

const TOPO = {
  services: [
    { id: 'logos_api', label: 'logos_api', port: 8090, declared: true, observed: true, live: true, span_count: 32 },
    { id: 'acp_server', label: 'acp_server', port: 8888, declared: true, observed: true, live: false, span_count: 379 },
    { id: 'ontology', label: 'ontology', port: null, declared: true, observed: true, live: null, span_count: 37 },
  ],
};

t('deriveServices — live 는 3-상태 (true/false/null=판정 대상 아님)', () => {
  const rows = deriveServices(ok(TOPO));
  assert.deepStrictEqual(rows.map(r => r.live), [true, false, null]);
  assert.strictEqual(rows[2].port, null);
});

t('deriveServices — span 수·관측 여부를 함께 전달', () => {
  const rows = deriveServices(ok(TOPO));
  assert.strictEqual(rows[1].spanCount, 379);
  assert.strictEqual(rows[1].observed, true);
});

t('deriveServices — 원천 못 읽으면 null (전부 down 으로 렌더 금지)', () => {
  assert.strictEqual(deriveServices(unavailable('down')), null);
  assert.strictEqual(deriveServices(loading()), null);
});

// ── 표기 ──────────────────────────────────────────────────────

t('fmtCount — null/undefined 는 대시, 0 은 0', () => {
  assert.strictEqual(fmtCount(null), '—');
  assert.strictEqual(fmtCount(undefined), '—');
  assert.strictEqual(fmtCount(0), '0');
  assert.strictEqual(fmtCount(97), '97');
});

t('fmtCount — NaN 은 모름 (0 으로 뭉개지 않는다)', () => {
  assert.strictEqual(fmtCount(NaN), '—');
});

console.log(`PASS ${pass}, FAIL ${fail.length}`);
fail.forEach(f => console.log('  FAIL:', f));
process.exit(fail.length ? 1 : 0);
