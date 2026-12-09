/**
 * 인증 헤더(이중 인증) — JWT 토큰 있으면 Authorization, 이메일 있으면 X-User-Email.
 * Content-Type 은 넣지 않는다 → FormData 업로드에도 안전(브라우저가 boundary 설정).
 *
 * getHeaders(JSON 요청)와 uploadFileForRAG(FormData)가 공유하는 단일 소스.
 * 과거 버그: uploadFileForRAG 가 이 로직을 손수 복제하며 X-User-Email 을 빠뜨려
 * OAuth(이메일) 사용자에게 "Not authenticated" 발생 → 중복 제거로 근본 차단.
 *
 * @param {string|null} token
 * @param {string|null} email
 * @returns {Record<string, string>}
 */
export function authHeaders(token, email) {
  const h = {};
  if (token) h['Authorization'] = `Bearer ${token}`;
  if (email) h['X-User-Email'] = email;
  return h;
}
