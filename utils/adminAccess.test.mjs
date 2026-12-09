/**
 * 관리 화면 접근 판정 시험 — 러너 부재로 node 직접 실행.
 * 실행: node utils/adminAccess.test.mjs
 */
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseAdminEmails, hasAdminAccess } from './adminAccess.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }

const LIST = parseAdminEmails('admin@example.com, Boss@Example.com');

// 핵심 회귀: 명단이 비면 로그인한 누구도 통과하지 못한다 (예전엔 전원 통과)
t('빈 명단 + 로그인 → 거부', () => {
  assert.strictEqual(hasAdminAccess({ authMode: 'team', hasSession: true, email: 'a@example.com', adminEmails: [] }), false);
});
t('빈 문자열·공백·쉼표뿐인 명단 → 빈 명단 → 거부', () => {
  for (const raw of ['', '  ', ',', ' , ,', undefined, null]) {
    const list = parseAdminEmails(raw);
    assert.deepStrictEqual(list, []);
    assert.strictEqual(hasAdminAccess({ authMode: 'team', hasSession: true, email: 'a@example.com', adminEmails: list }), false);
  }
});

// 긍정: 명단에 있는 사람은 통과한다
t('명단에 있는 사람 → 통과', () => {
  assert.strictEqual(hasAdminAccess({ authMode: 'team', hasSession: true, email: 'admin@example.com', adminEmails: LIST }), true);
});
t('대소문자·공백 차이는 같은 사람 (서버 admin_gate 와 같은 규칙)', () => {
  assert.strictEqual(hasAdminAccess({ authMode: 'team', hasSession: true, email: ' BOSS@example.com ', adminEmails: LIST }), true);
});

// 부정: 명단에 없는 사람·세션 없음·이메일 없음
t('명단에 없는 사람 → 거부', () => {
  assert.strictEqual(hasAdminAccess({ authMode: 'team', hasSession: true, email: 'other@example.com', adminEmails: LIST }), false);
});
t('세션 없음 → 거부 (이메일이 명단에 있어도)', () => {
  assert.strictEqual(hasAdminAccess({ authMode: 'team', hasSession: false, email: 'admin@example.com', adminEmails: LIST }), false);
});
t('이메일 없음 → 거부', () => {
  assert.strictEqual(hasAdminAccess({ authMode: 'team', hasSession: true, email: '', adminEmails: LIST }), false);
  assert.strictEqual(hasAdminAccess({ authMode: 'team', hasSession: true, email: undefined, adminEmails: LIST }), false);
});

// personal 모드는 지금 동작 유지 — 명단과 무관하게 통과
t('personal 모드 → 명단이 비어도 통과 (기존 동작)', () => {
  assert.strictEqual(hasAdminAccess({ authMode: 'personal', hasSession: false, email: '', adminEmails: [] }), true);
});
t('personal 이 아닌 값은 team 과 같게 취급', () => {
  assert.strictEqual(hasAdminAccess({ authMode: 'Personal ', hasSession: true, email: 'a@example.com', adminEmails: [] }), false);
});

// 배선: 화면이 이 함수로 판정한다 (함수가 있다 ≠ 불린다)
t('app/admin/page.tsx: hasAdminAccess 로 판정하고 예전 식이 남아 있지 않다', () => {
  const s = readFileSync(fileURLToPath(new URL('../app/admin/page.tsx', import.meta.url)), 'utf8');
  assert.match(s, /const hasAccess = hasAdminAccess\(\{/);
  assert.match(s, /const ADMIN_EMAILS = parseAdminEmails\(process\.env\.NEXT_PUBLIC_ADMIN_EMAILS\)/);
  assert.ok(!/ADMIN_EMAILS\.length === 0/.test(s), '빈 명단을 통과로 읽는 식이 남아 있다');
  assert.match(s, /if \(!hasAccess\) return <AccessDenied \/>/);
});

console.log(`adminAccess: ${pass} passed, ${fail.length} failed`);
if (fail.length) { console.error(fail.join('\n')); process.exit(1); }
