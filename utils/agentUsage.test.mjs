/**
 * agentUsage.test.mjs — 사용 빈도 뷰의 판정 (2026-07-31).
 *
 * 검증하는 것은 "필드가 있나"가 아니라 **"98개 중 일하는 7개가 보이나"** 이고,
 * 무엇보다 **모름을 미사용으로 몰지 않나** 이다.
 *
 * 실행: node utils/agentUsage.test.mjs
 */
import assert from 'node:assert/strict';
import {
  callsOf, buildUsageView, barPct, concentrationLine,
  attentionGroups, usageHeadline, rowCaption, generatedTailSignal,
} from './agentUsage.mjs';

let pass = 0; const fail = [];
function t(name, fn) {
  try { fn(); console.log(`  ✅ ${name}`); pass += 1; }
  catch (e) { console.log(`  ❌ ${name}: ${e.message}`); fail.push(name); }
}

const row = (id, calls, status = 'active', known = true) => ({
  agent: { agent_id: id, name: id, status },
  stats: known && calls !== null ? { total_calls: calls, successRatePct: 100 } : null,
  statsKnown: known,
});

// 실측 분포를 축소한 형태 (상위가 대부분을 차지하고 꼬리가 길다)
const REAL = [
  row('internet_agent', 16), row('weather_agent', 13), row('llm_search_agent', 10),
  row('analysis_agent', 8), row('calculator_agent', 8), row('currency_exchange_agent', 6),
  row('summarization_agent', 6), row('forge_generated_98e32d40', 5),
  row('forge_generated_c4c1dd5b', 3), row('forge_generated_be3d092a', 3),
  row('forge_generated_43b1cc5a', 3), row('shopping_agent', 2),
  row('idle_a', 0), row('idle_b', 0), row('forge_generated_idle', 0),
  row('ghost', 0, 'retired'), row('newbie', 0, 'draft'),
];

t('★ 일하는 것이 사용량 순으로 앞에 온다', () => {
  const v = buildUsageView(REAL, { topN: 8 });
  assert.equal(v.working[0].row.agent.agent_id, 'internet_agent');
  assert.equal(v.working.length, 8);
  assert.equal(v.working[0].calls, 16);
});

t('★ 꼬리는 접어서 합계로 — 개별로 그리지 않는다', () => {
  const v = buildUsageView(REAL, { topN: 8 });
  assert.equal(v.tail.count, 4, '9번째부터는 꼬리다');
  assert.equal(v.tail.calls, 3 + 3 + 3 + 2);
  assert.ok(v.tail.share > 0 && v.tail.share < 1);
});

t('점유율 합이 1 이다 (일하는 것 + 꼬리)', () => {
  const v = buildUsageView(REAL, { topN: 8 });
  const s = v.working.reduce((a, w) => a + w.share, 0) + v.tail.share;
  assert.ok(Math.abs(s - 1) < 1e-9, `점유율 합이 ${s}`);
});

t('★ 모름을 미사용으로 몰지 않는다', () => {
  const rows = [row('known', 5), row('unknown', null, 'active', false)];
  const v = buildUsageView(rows);
  assert.equal(v.unknown.length, 1);
  assert.equal(v.idle.length, 0, 'Pulse 를 못 읽은 것을 미사용으로 세면 은퇴 후보가 오염된다');
  assert.equal(callsOf(rows[1]), null);
});

t('집중도를 한 줄로 말한다', () => {
  const c = concentrationLine(buildUsageView(REAL, { topN: 8 }), 3);
  assert.equal(c.k, 3);
  assert.ok(c.pct > 30 && c.pct < 60, `상위 3 비중이 이상하다: ${c.pct}`);
  assert.match(c.text, /상위 3개가 호출의/);
});

t('막대는 선형이고 하한이 있다', () => {
  assert.equal(barPct(0), 0, '0 은 0 이다');
  assert.ok(barPct(0.001) >= 1.5, '1회짜리가 0px 이면 없는 것으로 읽힌다');
  assert.equal(barPct(0.5), 50, '선형이어야 3배가 3배로 보인다');
  assert.equal(barPct(2), 100, '상한');
});

t('★ 손봐야 할 묶음이 관리자 질문 순서로 나온다', () => {
  const g = attentionGroups(REAL).map((x) => x.id);
  assert.deepEqual(g, ['retired', 'draft', 'idle'], `순서/구성이 다르다: ${g}`);
});

t('미사용은 결함이 아니라고 말한다', () => {
  const idle = attentionGroups(REAL).find((g) => g.id === 'idle');
  assert.equal(idle.tone, 'mute', '미사용을 경고색으로 칠하면 거짓 경보가 된다');
  assert.match(idle.hint, /결함이 아니라/);
});

t('빈 묶음은 그리지 않는다', () => {
  const g = attentionGroups([row('a', 5)]);
  assert.deepEqual(g, [], '0건 묶음을 남기면 화면이 잡음으로 찬다');
});

t('요약이 문장으로 읽힌다', () => {
  const h = usageHeadline(buildUsageView(REAL, { topN: 8 }));
  assert.match(h.text, /17개 중 12개가 일했다/);
  assert.match(h.text, /상위 3개가/);
});

t('실측을 통째로 못 읽으면 그렇다고 말한다', () => {
  const rows = [row('a', null, 'active', false), row('b', null, 'active', false)];
  const h = usageHeadline(buildUsageView(rows));
  assert.equal(h.tone, 'warn');
  assert.match(h.text, /읽을 수 없습니다/);
});

t('행 설명은 사유 우선, 없으면 이름', () => {
  assert.equal(rowCaption(row('ghost', 0, 'retired')).kind, 'reason');
  const named = { agent: { agent_id: 'x', name: '엑스 에이전트', status: 'active' },
                  stats: { total_calls: 5 }, statsKnown: true };
  assert.equal(rowCaption(named).kind, 'name');
});

t('생성분이 꼬리에 몰린 신호를 잡는다', () => {
  const s = generatedTailSignal(buildUsageView(REAL, { topN: 8 }));
  assert.ok(s && s.count >= 3, '생성은 쉽고 쓰이기는 어렵다는 신호를 놓치면 안 된다');
  assert.match(s.text, /거의 안 쓰인다/);
});

t('빈 입력에 깨지지 않는다', () => {
  const v = buildUsageView([]);
  assert.equal(v.total, 0);
  assert.deepEqual(v.working, []);
  assert.equal(concentrationLine(v), null);
  assert.equal(generatedTailSignal(v), null);
  assert.equal(usageHeadline(v).tone, 'mute');
  assert.deepEqual(attentionGroups(null), []);
});

console.log(`\n${pass}/${pass + fail.length} passed`);
if (fail.length) { console.error('실패:', fail.join(', ')); process.exit(1); }
