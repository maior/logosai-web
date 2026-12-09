/**
 * 관리 화면(/admin) 접근 판정 — 순수 함수.
 *
 * 명단이 비면 **아무도** 통과하지 못한다. 예전에는 빈 명단을 "제한 없음"으로 읽어
 * 로그인한 누구나 통과했다 — '아직 설정 안 했으니 다 열어두자'가 그대로 배포되는 형태.
 * logos_api 의 `app/core/admin_gate.py` 와 같은 규칙(빈 명단 = 거부, 소문자 비교)이다.
 *
 * ⚠️ 이 판정은 브라우저에서 돈다 — 화면을 가릴 뿐 권한 경계가 아니다.
 *    실제 경계는 logos_api 의 관문이고, 서버 값(ADMIN_EMAILS)이 진짜다.
 */

/**
 * 쉼표로 나눈 명단 문자열 → 소문자 이메일 배열. 빈 칸은 버린다.
 * @param {string|null|undefined} raw
 * @returns {string[]}
 */
export function parseAdminEmails(raw) {
  return String(raw || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}

/**
 * @param {{authMode?: string, hasSession?: boolean, email?: string|null, adminEmails?: string[]}} p
 * @returns {boolean}
 */
export function hasAdminAccess({ authMode, hasSession, email, adminEmails }) {
  // personal 모드는 로그인 자체가 없는 단일 사용자 배치 — 기존 동작 유지.
  if (authMode === 'personal') return true;
  if (!hasSession) return false;
  const list = adminEmails || [];
  if (list.length === 0) return false;
  const who = String(email || '').trim().toLowerCase();
  if (!who) return false;
  return list.includes(who);
}
