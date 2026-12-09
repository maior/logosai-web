/**
 * authHeaders 순수 헬퍼 테스트 — 러너 부재로 node 직접 실행.
 * 실행: node utils/authHeaders.test.mjs
 */
import assert from 'node:assert';
import { authHeaders } from './authHeaders.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }

// 정상: JWT 사용자
t('token+email → 둘 다', () => {
  const h = authHeaders('jwt123', 'a@b.com');
  assert.strictEqual(h['Authorization'], 'Bearer jwt123');
  assert.strictEqual(h['X-User-Email'], 'a@b.com');
});
t('token만 → Authorization만', () => {
  const h = authHeaders('jwt123', null);
  assert.strictEqual(h['Authorization'], 'Bearer jwt123');
  assert.ok(!('X-User-Email' in h));
});

// 핵심 회귀: OAuth 사용자(email만) — 버그가 이 케이스에서 헤더 누락시켰음
t('email만 → X-User-Email만 (OAuth 버그 케이스)', () => {
  const h = authHeaders(null, 'a@b.com');
  assert.strictEqual(h['X-User-Email'], 'a@b.com');
  assert.ok(!('Authorization' in h));
});

// 엣지: 둘 다 없음
t('둘 다 없음 → 빈 객체', () => {
  assert.deepStrictEqual(authHeaders(null, null), {});
});

// 계약: FormData 안전 — Content-Type 절대 없음
t('Content-Type 없음(FormData 안전)', () => {
  assert.ok(!('Content-Type' in authHeaders('t', 'e@x.com')));
});

console.log(`PASS ${pass} / ${pass + fail.length}`);
if (fail.length) { fail.forEach(f => console.log('FAIL', f)); process.exit(1); }
