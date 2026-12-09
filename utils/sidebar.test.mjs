// node utils/sidebar.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NAV, menuFor, groupSessions, filterSessions, timeLabel, highlight, cleanTitle } from './sidebar.mjs';

let pass = 0, fail = 0;
const test = (name, fn) => { try { fn(); pass++; } catch (e) { fail++; console.log(`✗ ${name}\n  ${e.message}`); } };
const now = new Date(2026, 11, 10, 15, 0, 0);
const at = (y, m, d, h = 12, mi = 0) => new Date(y, m - 1, d, h, mi).toISOString();
const S = (id, title, when, extra = {}) => ({ id, title, created_at: when, updated_at: when, message_count: 2, ...extra });

test('묶음: 오늘·어제·지난 7일·지난 30일·그 이전 순서로, 빈 묶음은 없다', () => {
  const g = groupSessions([S('a', 'a', at(2026, 12, 10, 9)), S('b', 'b', at(2026, 12, 9, 23)), S('c', 'c', at(2026, 12, 5)),
    S('d', 'd', at(2026, 11, 20)), S('e', 'e', at(2026, 8, 1))], now);
  assert.deepEqual(g.map((x) => x.label), ['오늘', '어제', '지난 7일', '지난 30일', '그 이전']);
  assert.deepEqual(g.map((x) => x.sessions.map((s) => s.id)), [['a'], ['b'], ['c'], ['d'], ['e']]);
  assert.deepEqual(groupSessions([S('a', 'a', at(2026, 12, 10, 9))], now).map((x) => x.label), ['오늘']);
});
test('묶음: 자정 경계 — 어제 23:59 는 어제, 오늘 00:00 은 오늘', () => {
  const g = groupSessions([S('y', 'y', at(2026, 12, 9, 23, 59)), S('t', 't', at(2026, 12, 10, 0, 0))], now);
  assert.equal(g.find((x) => x.label === '오늘').sessions[0].id, 't');
  assert.equal(g.find((x) => x.label === '어제').sessions[0].id, 'y');
});
test('묶음: 마지막 메시지 시각이 먼저, 묶음 안에서는 최근 것이 위', () => {
  const g = groupSessions([
    S('old', 'old', at(2026, 8, 1), { last_message_at: at(2026, 12, 10, 14) }),
    S('new', 'new', at(2026, 12, 10, 9)),
  ], now);
  assert.deepEqual(g[0].sessions.map((s) => s.id), ['old', 'new']);
});
test('묶음: 시각을 읽을 수 없는 대화는 버리지 않고 그 이전에 둔다', () => {
  const g = groupSessions([{ id: 'x', title: 'x', message_count: 0 }], now);
  assert.deepEqual(g.map((x) => [x.label, x.sessions.length]), [['그 이전', 1]]);
});
test('검색: 제목에서 대소문자 없이 찾고, 빈 검색어는 전부', () => {
  const list = [S('a', '오늘 날씨 어떠니?', at(2026, 12, 10)), S('b', 'PPT 만들어줘', at(2026, 12, 9)), S('c', undefined, at(2026, 12, 9))];
  assert.deepEqual(filterSessions(list, '날씨').map((s) => s.id), ['a']);
  assert.deepEqual(filterSessions(list, 'ppt').map((s) => s.id), ['b']);
  assert.equal(filterSessions(list, '  ').length, 3);
  assert.equal(filterSessions(list, '없는말').length, 0);
});
test('검색: 여러 단어는 모두 들어 있어야 한다', () => {
  const list = [S('a', '서울과 부산의 오늘 날씨', at(2026, 12, 10)), S('b', '서울 맛집', at(2026, 12, 9))];
  assert.deepEqual(filterSessions(list, '서울 날씨').map((s) => s.id), ['a']);
});
test('시각: 오늘은 시:분, 올해는 월.일, 다른 해는 연도까지', () => {
  assert.equal(timeLabel(at(2026, 12, 10, 9, 5), now), '09:05');
  assert.equal(timeLabel(at(2026, 11, 28), now), '11.28');
  assert.equal(timeLabel(at(2025, 3, 4), now), '25.3.4');
  assert.equal(timeLabel(undefined, now), '');
  assert.equal(timeLabel('엉뚱한 값', now), '');
});
test('강조: 맞은 곳만 표시하고 글자를 잃지 않는다', () => {
  const p = highlight('오늘 날씨, 내일 날씨', '날씨');
  assert.deepEqual(p.filter((x) => x.hit).map((x) => x.text), ['날씨', '날씨']);
  assert.equal(p.map((x) => x.text).join(''), '오늘 날씨, 내일 날씨');
  assert.deepEqual(highlight('PPT 만들기', 'ppt')[0], { text: 'PPT', hit: true });
  assert.deepEqual(highlight('제목', ''), [{ text: '제목', hit: false }]);
  assert.deepEqual(highlight('a+b', '+'), [{ text: 'a', hit: false }, { text: '+', hit: true }, { text: 'b', hit: false }]);
});
test('이름 바꾸기: 앞뒤 공백을 떼고, 비었거나 500자를 넘으면 거절', () => {
  assert.equal(cleanTitle('  날씨 비교  '), '날씨 비교');
  assert.equal(cleanTitle('   '), null);
  assert.equal(cleanTitle('가'.repeat(501)), null);
  assert.equal(cleanTitle('가'.repeat(500)).length, 500);
  assert.equal(cleanTitle(undefined), null);
});
test('사용자 메뉴: 관리자 화면 넷은 관리자에게만, 메모리는 누구에게나', () => {
  const user = menuFor(false), admin = menuFor(true);
  assert.deepEqual(user.map((n) => n.key), ['memory']);
  for (const href of ['/admin', '/ml-dashboard', '/monitoring', '/auto-reports']) {
    assert.ok(admin.some((n) => n.href === href), href);
    assert.ok(!user.some((n) => n.href === href), href);
  }
  assert.ok(admin.some((n) => n.action === 'memory'));
  for (const n of NAV) assert.ok(/[가-힣]/.test(n.label), n.key);
  assert.equal(new Set(NAV.map((n) => n.key)).size, NAV.length);
  assert.ok(!NAV.some((n) => n.href === '/'));
});
test('배선: 첫 화면이 새 사이드바를 쓰고 헤더와 옛 사이드바는 없다', () => {
  const page = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8');
  assert.ok(page.includes('<AppSidebar'));
  assert.ok(!page.includes('<header'));
  assert.ok(!page.includes('ConversationSidebar'));
  assert.ok(page.includes('onRenameSession='));
  const side = readFileSync(new URL('../components/AppSidebar.tsx', import.meta.url), 'utf8');
  for (const name of ['groupSessions(', 'filterSessions(', 'highlight(', 'cleanTitle(', 'menuFor(isAdmin)']) assert.ok(side.includes(name), name);
  // 메뉴는 사이드바에 늘어놓지 않고 사용자를 누르면 나온다. 관리자 판정은 /admin 과 같은 함수
  assert.ok(!side.includes('<nav'));
  assert.ok(side.includes('aria-haspopup="menu"') && side.includes('role="menu"'));
  assert.ok(page.includes('hasAdminAccess(') && page.includes('isAdmin='));
  const api = readFileSync(new URL('./api.ts', import.meta.url), 'utf8');
  assert.ok(/export async function renameSession[\s\S]{0,300}method: 'PUT'/.test(api));
});

console.log(`sidebar: ${pass} 통과${fail ? `, ${fail} 실패` : ''}`);
process.exit(fail ? 1 : 0);
