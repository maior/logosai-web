/**
 * agentRoster.test.mjs — 명부 판정 규칙 (2026-07-31).
 *
 * 이 화면의 일은 데이터를 보여주는 게 아니라 **결정을 돕는 것**이다.
 * 그래서 테스트도 "필드가 있나"가 아니라 **"손봐야 할 것이 위로 오나"** 를 본다.
 *
 * 실행: node utils/agentRoster.test.mjs
 */
import assert from 'node:assert/strict';
import {
  statusOf, isGenerated, attentionRank, attentionReason,
  matchesQuery, applyFilters, sortRows, statusCounts,
  availableActions, rosterHeadline,
} from './agentRoster.mjs';

let pass = 0; const fail = [];
function t(name, fn) {
  try { fn(); console.log(`  ✅ ${name}`); pass += 1; }
  catch (e) { console.log(`  ❌ ${name}: ${e.message}`); fail.push(name); }
}

const row = (id, status, calls, opts = {}) => ({
  agent: { agent_id: id, name: opts.name || id, description: opts.desc || '', type: 'X', status },
  stats: calls === null ? null : { total_calls: calls, successRatePct: opts.rate ?? 100 },
  statsKnown: opts.statsKnown !== false,
});

// ── 상태 계약 (ACP agent_lifecycle 과 같아야 한다) ────────────────
t('미기재는 active — ACP 계약과 같다', () => {
  assert.equal(statusOf({ agent_id: 'a' }), 'active');
  assert.equal(statusOf({ status: '' }), 'active');
  assert.equal(statusOf({ status: 'DRAFT' }), 'draft');
});

t('FORGE 생성분을 구분한다', () => {
  assert.equal(isGenerated({ agent_id: 'forge_generated_ab12' }), true);
  assert.equal(isGenerated({ agent_id: 'weather_agent' }), false);
});

// ── 기본 정렬이 "할 일" 순서인가 ─────────────────────────────────
t('손봐야 할 것이 위로 온다 (기본 정렬 = 주의도)', () => {
  const rows = [
    row('z_ok', 'active', 50),
    row('a_retired', 'retired', 0),
    row('m_draft', 'draft', 0),
    row('b_idle', 'active', 0),
    row('c_dep', 'deprecated', 3),
  ];
  const ids = sortRows(rows).map((r) => r.agent.agent_id);
  assert.deepEqual(ids, ['a_retired', 'c_dep', 'm_draft', 'b_idle', 'z_ok'],
    '알파벳순이면 관리자가 100줄을 스크롤해야 한다');
});

t('주의 사유는 정상에는 붙지 않는다', () => {
  assert.match(attentionReason(row('a', 'retired', 0)), /로드되지/);
  assert.match(attentionReason(row('b', 'draft', 0)), /미검증/);
  assert.match(attentionReason(row('c', 'active', 0)), /호출 없음/);
  assert.equal(attentionReason(row('d', 'active', 10)), null);
});

t('실측을 모르면 "호출 없음"으로 단정하지 않는다', () => {
  const unknown = row('x', 'active', null, { statsKnown: false });
  assert.equal(attentionReason(unknown), null, '모름을 미사용으로 읽으면 멀쩡한 것이 은퇴 후보가 된다');
  assert.equal(attentionRank(unknown), 4);
});

// ── 검색 ────────────────────────────────────────────────────────
t('검색은 id·이름·설명·타입을 함께 본다', () => {
  const r = row('weather_agent', 'active', 5, { name: '날씨 에이전트', desc: '기상청 예보' });
  for (const q of ['weather', '날씨', '기상', 'WEATHER']) {
    assert.equal(matchesQuery(r, q), true, `"${q}" 로 못 찾았다`);
  }
  assert.equal(matchesQuery(r, 'zzz'), false);
  assert.equal(matchesQuery(r, '  '), true, '빈 검색은 전부 통과');
});

// ── 필터 ────────────────────────────────────────────────────────
t('상태·출처 필터', () => {
  const rows = [row('a', 'draft', 0), row('forge_generated_b', 'active', 1), row('c', 'active', 2)];
  assert.equal(applyFilters(rows, { status: 'draft' }).length, 1);
  assert.equal(applyFilters(rows, { origin: 'generated' }).length, 1);
  assert.equal(applyFilters(rows, { origin: 'handwritten' }).length, 2);
});

t('★ idle 필터는 실측을 아는 것만 — 모름을 섞지 않는다', () => {
  const rows = [
    row('known_idle', 'active', 0),
    row('known_used', 'active', 7),
    row('unknown', 'active', null, { statsKnown: false }),
  ];
  const idle = applyFilters(rows, { activity: 'idle' }).map((r) => r.agent.agent_id);
  assert.deepEqual(idle, ['known_idle'],
    'Pulse 를 못 읽은 것을 "호출 0"으로 세면 은퇴 후보가 오염된다');
});

// ── 정렬 키 ─────────────────────────────────────────────────────
t('호출·성공률 정렬에서 모름은 맨 뒤', () => {
  const rows = [
    row('a', 'active', 5, { rate: 80 }),
    row('unknown', 'active', null, { statsKnown: false }),
    row('b', 'active', 50, { rate: 95 }),
  ];
  assert.equal(sortRows(rows, 'calls')[0].agent.agent_id, 'b');
  assert.equal(sortRows(rows, 'calls').at(-1).agent.agent_id, 'unknown');
  assert.equal(sortRows(rows, 'rate')[0].agent.agent_id, 'b');
});

t('알 수 없는 정렬 키에 깨지지 않는다', () => {
  const rows = [row('b', 'active', 1), row('a', 'active', 2)];
  assert.deepEqual(sortRows(rows, 'nope').map((r) => r.agent.agent_id), ['a', 'b']);
});

// ── 집계 · 조치 ─────────────────────────────────────────────────
t('상태 집계', () => {
  const c = statusCounts([row('a', 'draft', 0), row('b', 'active', 1), row('c', 'active', 1)]);
  assert.deepEqual(c, { active: 2, draft: 1, deprecated: 0, retired: 0 });
});

t('선택에 말이 되는 조치만 제안한다', () => {
  assert.deepEqual(availableActions([]), []);
  const draftActs = availableActions([row('a', 'draft', 0)]).map((a) => a.id);
  assert.ok(draftActs.includes('promote'), 'draft 는 승격이 가능해야 한다');
  const retiredActs = availableActions([row('a', 'retired', 0)]).map((a) => a.id);
  assert.ok(retiredActs.includes('restore'));
  assert.ok(!retiredActs.includes('retire'), '이미 retired 인데 또 retire 를 제안하면 안 된다');
});

// ── 요약 문장 ───────────────────────────────────────────────────
t('요약은 숫자만 던지지 않는다', () => {
  const all = [row('a', 'retired', 0), row('b', 'draft', 0), row('c', 'active', 5)];
  const h = rosterHeadline(all, all);
  assert.equal(h.tone, 'crit');
  assert.match(h.text, /은퇴 1/);
  assert.match(h.text, /미검증 1/);
});

t('손볼 게 없으면 그렇다고 말한다', () => {
  const all = [row('a', 'active', 5)];
  assert.equal(rosterHeadline(all, all).tone, 'ok');
  assert.match(rosterHeadline(all, all).text, /손볼 것 없음/);
});

t('필터로 줄어든 것을 숨기지 않는다', () => {
  const all = [row('a', 'active', 1), row('b', 'active', 1), row('c', 'draft', 0)];
  assert.match(rosterHeadline(all, [all[0]]).text, /3건 중 1건 표시/);
});

t('빈 입력에 깨지지 않는다', () => {
  assert.deepEqual(applyFilters(null, {}), []);
  assert.deepEqual(sortRows(null), []);
  assert.equal(rosterHeadline([], []).tone, 'mute');
});

console.log(`\n${pass}/${pass + fail.length} passed`);
if (fail.length) { console.error('실패:', fail.join(', ')); process.exit(1); }
