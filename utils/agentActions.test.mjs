/**
 * agentActions.test.mjs — 관리 조치 판정 (2026-07-31).
 *
 * 조치는 되돌리기 어렵다. 그래서 테스트도 "동작하나"가 아니라
 * **"절반만 되는 일이 숨겨지지 않나"** 를 본다.
 *
 * 실행: node utils/agentActions.test.mjs
 */
import assert from 'node:assert/strict';
import {
  canTransition, actionsFor, needsConfirm, confirmText,
  requestFor, readEffects, summarizeResults,
} from './agentActions.mjs';

let pass = 0; const fail = [];
function t(name, fn) {
  try { fn(); console.log(`  ✅ ${name}`); pass += 1; }
  catch (e) { console.log(`  ❌ ${name}: ${e.message}`); fail.push(name); }
}

const row = (id, status) => ({ agent: { agent_id: id, status }, stats: null, statsKnown: true });

// ── 전이 규칙 ───────────────────────────────────────────────
t('draft 는 승격·대체·은퇴가 된다', () => {
  for (const to of ['active', 'deprecated', 'retired']) {
    assert.equal(canTransition('draft', to), true, `draft→${to}`);
  }
});

t('★ retired 는 active 로 바로 못 간다 — draft 를 거친다', () => {
  assert.equal(canTransition('retired', 'active'), false,
    '은퇴엔 이유가 있었다. 복귀는 검증을 거쳐야 한다');
  assert.equal(canTransition('retired', 'draft'), true);
});

t('미기재는 active 로 읽는다 (ACP 계약과 같다)', () => {
  assert.equal(canTransition(undefined, 'retired'), true);
  assert.equal(canTransition(null, 'deprecated'), true);
});

t('알 수 없는 상태로는 못 간다', () => {
  assert.equal(canTransition('active', 'zzz'), false);
  assert.equal(canTransition('active', ''), false);
});

// ── 일괄 조치 ───────────────────────────────────────────────
t('★ 하나라도 불가능하면 그 조치는 내지 않는다', () => {
  // active 는 draft 로 못 가고, retired 는 deprecated 로 못 간다
  const mixed = [row('a', 'active'), row('b', 'retired')];
  const ids = actionsFor(mixed).map((a) => a.id);
  assert.ok(!ids.includes('restore'), '절반만 적용되는 일괄 조치가 가장 나쁘다');
  assert.ok(!ids.includes('deprecate'));
  assert.ok(ids.includes('delete'), '삭제는 상태와 무관하게 가능하다');
});

t('draft 묶음은 승격이 가능하다', () => {
  const ids = actionsFor([row('a', 'draft'), row('b', 'draft')]).map((a) => a.id);
  assert.ok(ids.includes('promote'));
  assert.ok(ids.includes('retire'));
});

t('선택이 없으면 조치도 없다', () => {
  assert.deepEqual(actionsFor([]), []);
  assert.deepEqual(actionsFor(null), []);
});

// ── 확인 ────────────────────────────────────────────────────
t('되돌리기 어려운 것만 확인받는다', () => {
  const acts = actionsFor([row('a', 'draft')]);
  const byId = Object.fromEntries(acts.map((a) => [a.id, a]));
  assert.equal(needsConfirm(byId.retire), true);
  assert.equal(needsConfirm(byId.delete), true);
  assert.equal(needsConfirm(byId.promote), false, '승격까지 확인받으면 아무도 안 읽는다');
});

t('확인 문구가 구체적이다 (몇 개·무엇·되돌릴 수 있는지)', () => {
  const rows = [row('a', 'active'), row('b', 'active'), row('c', 'active'), row('d', 'active')];
  const del = actionsFor(rows).find((a) => a.id === 'delete');
  const txt = confirmText(del, rows);
  assert.match(txt, /4개/);
  assert.match(txt, /a, b, c/);
  assert.match(txt, /외 1개/);
  assert.match(txt, /quarantine|되살릴/, '지운다고만 하면 아무도 못 누른다');
});

// ── 요청 명세 ───────────────────────────────────────────────
t('요청은 logos_api 로 간다 (ACP 직접 아님)', () => {
  const retire = actionsFor([row('x', 'active')]).find((a) => a.id === 'retire');
  const r = requestFor(retire, 'x', '중복');
  assert.equal(r.method, 'PATCH');
  assert.equal(r.path, '/api/v1/agents/x/status');
  assert.deepEqual(r.body, { status: 'retired', reason: '중복' });

  const del = actionsFor([row('x', 'active')]).find((a) => a.id === 'delete');
  const d = requestFor(del, 'x');
  assert.equal(d.method, 'DELETE');
  assert.equal(d.path, '/api/v1/agents/x');
});

t('id 를 URL 로 안전하게 넣는다', () => {
  const del = actionsFor([row('a b/c', 'active')]).find((a) => a.id === 'delete');
  assert.match(requestFor(del, 'a b/c').path, /a%20b%2Fc/);
});

// ── 결과 읽기 (핵심) ────────────────────────────────────────
t('★ 부분 성공을 숨기지 않는다', () => {
  const e = readEffects({ effects: {
    acp_persisted: true, acp_unloaded: true,
    ontology_resynced: false, event_recorded: true,
  } });
  assert.equal(e.failed.length, 1);
  assert.equal(e.tone, 'warn');
  assert.match(e.text, /일부만 적용/);
  assert.match(e.text, /라우팅 후보 갱신/,
    '무엇이 실패했는지 이름으로 말해야 한다 — 그 에이전트는 재기동까지 계속 후보다');
});

t('전부 성공이면 그렇다고 한다', () => {
  const e = readEffects({ effects: { acp_persisted: true, acp_unloaded: true } });
  assert.equal(e.failed.length, 0);
  assert.equal(e.tone, 'good');
});

t('문자열 값(격리 경로)은 성공으로 읽는다', () => {
  const e = readEffects({ effects: { quarantined: 'quarantine/x.py', acp_removed: true } });
  assert.equal(e.failed.length, 0);
  assert.equal(e.items.find((i) => i.key === 'quarantined').value, 'quarantine/x.py');
});

t('effects 가 없으면 "모른다"고 한다 — 성공으로 치지 않는다', () => {
  const e = readEffects({});
  assert.equal(e.known, false);
  assert.match(e.text, /알 수 없/);
});

t('★ 집계가 성공만 세지 않는다', () => {
  const s = summarizeResults([
    { ok: true, result: { effects: { acp_persisted: true } } },
    { ok: true, result: { effects: { acp_persisted: true, ontology_resynced: false } } },
    { ok: false, result: null },
  ]);
  assert.equal(s.ok, 1); assert.equal(s.partial, 1); assert.equal(s.failed, 1);
  assert.equal(s.tone, 'crit');
  assert.match(s.text, /1건 완료 · 1건 일부만 적용 · 1건 실패/);
});

t('빈 입력에 깨지지 않는다', () => {
  assert.equal(summarizeResults([]).text, '변경 없음');
  assert.equal(requestFor(null, 'x'), null);
  assert.equal(confirmText(null, []), '');
});

console.log(`\n${pass}/${pass + fail.length} passed`);
if (fail.length) { console.error('실패:', fail.join(', ')); process.exit(1); }
