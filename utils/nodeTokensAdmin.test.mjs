/**
 * nodeTokensAdmin 순수 판정 테스트 — 러너 부재로 node 직접 실행 (저장소 관례).
 * 실행: node utils/nodeTokensAdmin.test.mjs
 *
 * 고정하려는 계약 — 전부 docs/tracks.md 5차 동결 계약과
 * logos_api/app/routers/node_tokens.py(정본)에서 유도한다.
 *
 *   1. **403 은 빈 목록이 아니다.** 이 결함이 버그를 하루 숨겼다. 화면이
 *      "모름(denied)" · "원천 못 읽음(unreachable)" · "없음(empty)" 을
 *      **세 가지로** 구분하지 못하면 관리자는 장애를 정상으로 읽는다.
 *   2. **버튼이 열리면 서버가 200 이어야 한다.** 상태 규칙(`_ROTATABLE_STATUS`,
 *      `_TIER_CHANGEABLE_STATUS`)을 화면이 같이 알아야 한다. 눌렀는데 409 가
 *      나면 관리자는 그걸 고장으로 읽는다.
 *   3. **파괴적 동작은 누르기 전에 결과를 말한다.** 폐기는 되돌릴 수 없고,
 *      sandbox 강등은 그 노드의 active 에이전트를 draft 로 되돌린다.
 *      사후 통보는 통보가 아니다.
 *   4. **사유는 제출 전에 막는다.** 서버 에러로 알게 되면 "왜 필요한가" 대신
 *      "왜 저장이 안 되지"가 된다.
 *   5. **평문 토큰은 한 번만 나온다.** 승인·회전 응답에만 실리고 저장되지
 *      않는다. 화면이 그 사실을 말하지 않으면 사용자는 잃어버린 줄도 모른다.
 *   6. **요청 모양은 라우터와 1:1.** 추측 금지 — 필드명이 어긋나면 422 다.
 */
import assert from 'node:assert';
import {
  LIST_PATH, BOUNDS, DEFAULT_DAYS, ALLOWED_TIERS, TIER_INFO,
  statusBadge, tierBadge, daysLeft, attention, summarizeTokens, sortForReview,
  parseRequestNote, parseTierTrail, scopesForTier, tierDirection,
  canChangeTier, tierChangeIntent, tierOptions, canApprove,
  readTokens, describeSource, classifyResponse,
  canRotate, actionsFor, actionIntent,
  validateReason, validateDays, validateGrace, validateDraft,
  buildRequest, readMinted, readTierResult,
} from './nodeTokensAdmin.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }

const NOW = new Date('2026-08-03T00:00:00Z');
const inDays = (n) => new Date(NOW.getTime() + n * 86400000).toISOString();

const active = (over = {}) => ({
  token_id: 'tk_active', owner_email: 'dev@corp.com', trust_tier: 'sandbox',
  status: 'active', expires_at: inDays(60), last_used_at: inDays(-1),
  scopes: ['node:register', 'method:read', 'method:write'],
  request_note: '[corp-erp] https://acp.corp:8888 ERP 연동',
  created_at: inDays(-30), ...over,
});
const requested = (over = {}) => ({
  token_id: 'tk_req', owner_email: 'new@corp.com', trust_tier: 'sandbox',
  status: 'requested', expires_at: null, created_at: inDays(-1),
  request_note: '[new-node] https://x.io 신청', ...over,
});

// ══════════════════════════════════════════════════════════════
// 1. 모름 ≠ 없음 — 세 상태가 절대 섞이지 않는다
// ══════════════════════════════════════════════════════════════

t('403 은 빈 목록이 아니다 — denied 이고 empty 가 아니다', () => {
  const v = readTokens({ status: 'denied', data: null, error: '관리자 권한이 필요합니다' });
  assert.strictEqual(v.denied, true);
  assert.strictEqual(v.empty, false);        // ← 이 한 줄이 하루를 숨긴 결함이다
  assert.strictEqual(v.known, false);        // 목록을 아는 게 아니다
  assert.deepStrictEqual(v.rows, []);
});

t('네트워크 실패는 unreachable — denied 도 empty 도 아니다', () => {
  const v = readTokens({ status: 'unavailable', data: null, error: 'fetch failed' });
  assert.strictEqual(v.unreachable, true);
  assert.strictEqual(v.denied, false);
  assert.strictEqual(v.empty, false);
  assert.strictEqual(v.known, false);
  assert.strictEqual(v.error, 'fetch failed');
});

t('200 + 빈 배열만이 "없음" 이다', () => {
  const v = readTokens({ status: 'ok', data: { tokens: [], total: 0 }, error: null });
  assert.strictEqual(v.known, true);
  assert.strictEqual(v.empty, true);
  assert.strictEqual(v.denied, false);
  assert.strictEqual(v.unreachable, false);
});

t('loading 은 셋 중 무엇도 아니다 — 아직 안 온 것이지 없는 게 아니다', () => {
  const v = readTokens({ status: 'loading', data: null, error: null });
  assert.strictEqual(v.loading, true);
  assert.strictEqual(v.empty, false);
  assert.strictEqual(v.denied, false);
  assert.strictEqual(v.unreachable, false);
});

t('200 + 행이 있으면 known 이고 rows 를 그대로 넘긴다', () => {
  const v = readTokens({ status: 'ok', data: { tokens: [active()], total: 1 }, error: null });
  assert.strictEqual(v.known, true);
  assert.strictEqual(v.rows.length, 1);
  assert.strictEqual(v.empty, false);
});

t('describeSource 는 네 상태에 서로 다른 kind 를 준다 (화면이 갈라 그릴 근거)', () => {
  const kinds = ['loading', 'denied', 'unavailable', 'ok'].map((s) =>
    describeSource(readTokens({ status: s, data: s === 'ok' ? { tokens: [] } : null, error: 'e' })).kind);
  assert.deepStrictEqual(kinds, ['loading', 'denied', 'unreachable', 'empty']);
  // 같은 문구를 돌려주면 화면에서 구분이 안 된다
  const titles = new Set(['loading', 'denied', 'unavailable', 'ok'].map((s) =>
    describeSource(readTokens({ status: s, data: s === 'ok' ? { tokens: [] } : null, error: 'e' })).title));
  assert.strictEqual(titles.size, 4);
});

t('denied 설명문은 "비어 있다는 뜻이 아니다" 를 명시한다', () => {
  const d = describeSource(readTokens({ status: 'denied', data: null, error: null }));
  assert.ok(/권한/.test(d.title));
  assert.ok(d.detail.length > 0);
});

// ══════════════════════════════════════════════════════════════
// 2. 응답 분류 — 실패를 성공처럼 보이게 하지 않는다
// ══════════════════════════════════════════════════════════════

t('classifyResponse: 403 은 denied', () => {
  assert.strictEqual(classifyResponse(403, '관리자 권한이 필요합니다').kind, 'denied');
});
t('classifyResponse: 5xx·0(네트워크) 은 unreachable', () => {
  assert.strictEqual(classifyResponse(500, '').kind, 'unreachable');
  assert.strictEqual(classifyResponse(0, 'fetch failed').kind, 'unreachable');
});
t('classifyResponse: 409 는 conflict — 상태가 이미 바뀌었다는 뜻', () => {
  const c = classifyResponse(409, '승인할 수 없는 상태입니다: revoked');
  assert.strictEqual(c.kind, 'conflict');
  assert.ok(c.message.includes('revoked'));   // 서버 사유를 삼키지 않는다
});
t('classifyResponse: 400 은 invalid, 404 는 missing', () => {
  assert.strictEqual(classifyResponse(400, '허용되지 않은 신뢰 등급: x').kind, 'invalid');
  assert.strictEqual(classifyResponse(404, '토큰을 찾을 수 없습니다').kind, 'missing');
});
t('classifyResponse 는 사유가 없어도 문구를 만든다 (빈 화면 금지)', () => {
  assert.ok(classifyResponse(418, '').message.length > 0);
});

// ══════════════════════════════════════════════════════════════
// 3. 버튼이 열리면 서버가 200 이어야 한다 (상태 규칙 = 백엔드와 동일)
// ══════════════════════════════════════════════════════════════

t('requested 행: 승인·거부만', () => {
  const ids = actionsFor(requested(), NOW).map((a) => a.id);
  assert.deepStrictEqual(ids.sort(), ['approve', 'reject']);
});

t('rejected 행: 승인 가능 (라우터가 requested|rejected 를 받는다), 거부는 없다', () => {
  const ids = actionsFor(requested({ status: 'rejected' }), NOW).map((a) => a.id);
  assert.deepStrictEqual(ids, ['approve']);
});

t('active 행: 회전·등급변경·폐기', () => {
  const ids = actionsFor(active(), NOW).map((a) => a.id).sort();
  assert.deepStrictEqual(ids, ['revoke', 'rotate', 'tier']);
});

t('만료된 active 행: 폐기만 — 회전·등급변경은 서버가 409 로 막는다', () => {
  const ids = actionsFor(active({ expires_at: inDays(-1) }), NOW).map((a) => a.id);
  assert.deepStrictEqual(ids, ['revoke']);
});

t('rotating 행은 회전 불가 (_ROTATABLE_STATUS 는 active 뿐)', () => {
  assert.strictEqual(canRotate(active({ status: 'rotating' }), NOW), false);
  const ids = actionsFor(active({ status: 'rotating' }), NOW).map((a) => a.id);
  assert.ok(!ids.includes('rotate'));
});

t('폐기·만료 행에는 아무 동작도 없다', () => {
  assert.deepStrictEqual(actionsFor(active({ status: 'revoked', revoked_at: inDays(-2) }), NOW), []);
  assert.deepStrictEqual(actionsFor(active({ status: 'expired' }), NOW), []);
});

t('revoked_at 이 찍힌 행은 status 가 active 여도 회전·등급변경을 열지 않는다', () => {
  const row = active({ revoked_at: inDays(-1) });
  assert.strictEqual(canRotate(row, NOW), false);
  assert.strictEqual(canChangeTier(row, NOW), false);
});

// ══════════════════════════════════════════════════════════════
// 4. 파괴적 동작은 누르기 전에 결과를 말한다
// ══════════════════════════════════════════════════════════════

t('폐기: 확인 필요 + 사유 필수 + 되돌릴 수 없음을 문장으로', () => {
  const i = actionIntent('revoke', active());
  assert.strictEqual(i.needsConfirm, true);
  assert.strictEqual(i.requiresReason, true);
  assert.ok(i.consequence.length > 0);
  assert.ok(/되돌|복구|영구|끊/.test(i.consequence));
});

t('sandbox 강등: active 에이전트가 draft 로 되돌아간다고 **먼저** 말한다', () => {
  const i = actionIntent('tier', active({ trust_tier: 'verified' }), { target: 'sandbox' });
  assert.strictEqual(i.needsConfirm, true);
  assert.strictEqual(i.requiresReason, true);
  assert.ok(/draft/.test(i.consequence), i.consequence);
});

t('trusted 승격: 파괴 메서드가 열린다고 말하고 확인을 받는다', () => {
  const i = actionIntent('tier', active(), { target: 'trusted' });
  assert.strictEqual(i.needsConfirm, true);
  assert.strictEqual(i.requiresReason, true);
  assert.ok(/파괴|destructive/.test(i.consequence));
});

t('verified 승격은 확인 없이 — 되돌리기 쉬운 방향까지 막으면 아무도 안 쓴다', () => {
  const i = actionIntent('tier', active(), { target: 'verified' });
  assert.strictEqual(i.needsConfirm, false);
  assert.strictEqual(i.requiresReason, false);
});

t('회전: 평문이 한 번만 나오고 구토큰이 유예 뒤 끊긴다고 말한다', () => {
  const i = actionIntent('rotate', active());
  assert.strictEqual(i.revealsToken, true);
  assert.strictEqual(i.needsConfirm, true);
  assert.ok(/유예|한 번/.test(i.consequence));
});

t('승인: 평문 1회 노출을 말한다. trusted 승인만 확인을 받는다', () => {
  const plain = actionIntent('approve', requested(), { trust_tier: 'sandbox' });
  assert.strictEqual(plain.revealsToken, true);
  assert.strictEqual(plain.needsConfirm, false);
  const risky = actionIntent('approve', requested(), { trust_tier: 'trusted' });
  assert.strictEqual(risky.needsConfirm, true);
  assert.ok(/파괴|destructive/.test(risky.consequence));
});

t('거부는 사유를 강제하지 않는다 — 되돌릴 수 있다(rejected → 재승인 가능)', () => {
  const i = actionIntent('reject', requested());
  assert.strictEqual(i.requiresReason, false);
  assert.strictEqual(i.revealsToken, false);
});

t('등급 변경 intent 는 평문이 안 바뀐다고 말한다 (노드 재배포 불필요)', () => {
  assert.strictEqual(actionIntent('tier', active(), { target: 'verified' }).tokenUnchanged, true);
  // 회전은 반대 — 노드 설정을 갈아야 한다
  assert.strictEqual(actionIntent('rotate', active()).tokenUnchanged, false);
});

// ══════════════════════════════════════════════════════════════
// 5. 제출 전 검증 — 서버 에러로 알게 되지 않는다
// ══════════════════════════════════════════════════════════════

t('유효기간 경계는 라우터 상수 그대로 (1~365)', () => {
  assert.deepStrictEqual(BOUNDS.days, [1, 365]);
  assert.strictEqual(DEFAULT_DAYS, 90);
  assert.strictEqual(validateDays(0).ok, false);
  assert.strictEqual(validateDays(366).ok, false);
  assert.strictEqual(validateDays(365).ok, true);
  assert.strictEqual(validateDays(1).ok, true);
  assert.strictEqual(validateDays('abc').ok, false);
  assert.strictEqual(validateDays(1.5).ok, false);     // 일 단위는 정수
});

t('유예 경계는 0~3600 (0 = 즉시 절단, 유출 대응의 탈출구)', () => {
  assert.deepStrictEqual(BOUNDS.grace_seconds, [0, 3600]);
  assert.strictEqual(validateGrace(0).ok, true);
  assert.strictEqual(validateGrace(3601).ok, false);
  assert.strictEqual(validateGrace(-1).ok, false);
  assert.strictEqual(validateGrace(null).ok, true);     // 미지정 = 서버 기본값
});

t('경계 오류 문구는 최댓값을 포함한다 — 왜 막혔는지 화면에서 답한다', () => {
  assert.ok(validateDays(400).error.includes('365'));
  assert.ok(validateGrace(9999).error.includes('3600'));
});

t('사유 필수일 때 공백만은 거절한다', () => {
  assert.strictEqual(validateReason('   ', { required: true }).ok, false);
  assert.strictEqual(validateReason('', { required: true }).ok, false);
  assert.strictEqual(validateReason('유출 의심', { required: true }).ok, true);
  assert.strictEqual(validateReason('', { required: false }).ok, true);
});

t('폐기 초안: 사유가 비면 제출을 막는다', () => {
  const bad = validateDraft('revoke', active(), { reason: '  ' });
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.errors.reason);
  assert.strictEqual(validateDraft('revoke', active(), { reason: '노드 폐쇄' }).ok, true);
});

t('승인 초안: 등급·기간을 함께 검증한다', () => {
  assert.strictEqual(validateDraft('approve', requested(), { trust_tier: 'sandbox', days: 90 }).ok, true);
  assert.strictEqual(validateDraft('approve', requested(), { trust_tier: 'root', days: 90 }).ok, false);
  const d = validateDraft('approve', requested(), { trust_tier: 'sandbox', days: 900 });
  assert.strictEqual(d.ok, false);
  assert.ok(d.errors.days);
});

t('등급 변경 초안: 같은 등급은 막는다 (서버가 409 "이미 X 등급입니다")', () => {
  const d = validateDraft('tier', active(), { trust_tier: 'sandbox', reason: 'x' });
  assert.strictEqual(d.ok, false);
  assert.ok(d.errors.trust_tier);
});

t('강등 초안: 사유 없이는 제출 불가', () => {
  assert.strictEqual(validateDraft('tier', active({ trust_tier: 'trusted' }),
                                   { trust_tier: 'sandbox', reason: '' }).ok, false);
  assert.strictEqual(validateDraft('tier', active({ trust_tier: 'trusted' }),
                                   { trust_tier: 'sandbox', reason: '오디션 반복 실패' }).ok, true);
});

t('회전 초안: 기간·유예를 함께 검증한다', () => {
  assert.strictEqual(validateDraft('rotate', active(), { days: 90, grace_seconds: 300 }).ok, true);
  assert.strictEqual(validateDraft('rotate', active(), { days: 90, grace_seconds: 99999 }).ok, false);
});

t('canApprove 는 validateDraft 와 같은 판단을 한다 (두 벌이 갈리면 버튼이 거짓말한다)', () => {
  const form = { trust_tier: 'verified', days: 30 };
  assert.strictEqual(canApprove(form), validateDraft('approve', requested(), form).ok);
  const bad = { trust_tier: 'verified', days: 0 };
  assert.strictEqual(canApprove(bad), validateDraft('approve', requested(), bad).ok);
});

// ══════════════════════════════════════════════════════════════
// 6. 요청 모양 — 라우터와 1:1 (추측 금지)
// ══════════════════════════════════════════════════════════════

t('LIST_PATH 는 라우터 prefix 그대로', () => {
  assert.strictEqual(LIST_PATH, '/api/v1/node-tokens');
});

t('승인 요청: POST {id}/approve {trust_tier, days}', () => {
  const r = buildRequest('approve', requested(), { trust_tier: 'verified', days: 30 });
  assert.strictEqual(r.method, 'POST');
  assert.strictEqual(r.path, '/api/v1/node-tokens/tk_req/approve');
  assert.deepStrictEqual(r.body, { trust_tier: 'verified', days: 30 });
});

t('거부·폐기 요청: {reason} 하나 — 공백은 잘라서 보낸다', () => {
  assert.deepStrictEqual(buildRequest('reject', requested(), { reason: ' 중복 신청 ' }).body,
                         { reason: '중복 신청' });
  assert.strictEqual(buildRequest('revoke', active(), { reason: 'x' }).path,
                     '/api/v1/node-tokens/tk_active/revoke');
});

t('회전 요청: grace_seconds 미지정이면 키 자체를 보내지 않는다 (서버 기본값 존중)', () => {
  const r = buildRequest('rotate', active(), { days: 90 });
  assert.deepStrictEqual(r.body, { days: 90 });
  assert.ok(!('grace_seconds' in r.body));
  const r2 = buildRequest('rotate', active(), { days: 90, grace_seconds: 0 });
  assert.deepStrictEqual(r2.body, { days: 90, grace_seconds: 0 });   // 0 은 유효한 값
});

t('등급 변경 요청: {trust_tier, reason}', () => {
  const r = buildRequest('tier', active(), { trust_tier: 'verified', reason: '실적 양호' });
  assert.strictEqual(r.path, '/api/v1/node-tokens/tk_active/tier');
  assert.deepStrictEqual(r.body, { trust_tier: 'verified', reason: '실적 양호' });
});

t('token_id 는 URL 인코딩한다', () => {
  const r = buildRequest('revoke', active({ token_id: 'tk/../x' }), { reason: 'a' });
  assert.ok(!r.path.includes('/../'));
});

t('모르는 동작은 null — 되는 척하지 않는다', () => {
  assert.strictEqual(buildRequest('delete_everything', active(), {}), null);
  // 신청(`POST /request`)은 외부 개발자 창구다. 관리 콘솔의 동작이 아니다.
  assert.strictEqual(buildRequest('request', requested(), {}), null);
  assert.ok(!actionsFor(requested(), NOW).some((a) => a.id === 'request'));
});

// ══════════════════════════════════════════════════════════════
// 7. 평문 토큰은 한 번만
// ══════════════════════════════════════════════════════════════

t('승인 응답에서 평문·등급·만료를 읽는다', () => {
  const m = readMinted('approve', {
    token_id: 'tk_new', token: 'plain-secret', trust_tier: 'verified',
    expires_at: '2026-11-01T00:00:00Z', warning: '다시 볼 수 없습니다',
  });
  assert.strictEqual(m.token, 'plain-secret');
  assert.strictEqual(m.tier, 'verified');
  assert.strictEqual(m.graceUntil, null);
  assert.ok(m.warning.length > 0);
});

t('회전 응답은 유예 종료와 이전 토큰까지 읽는다', () => {
  const m = readMinted('rotate', {
    old_token_id: 'tk_old', token_id: 'tk_new', token: 'p2', trust_tier: 'sandbox',
    expires_at: '2026-11-01T00:00:00Z', grace_until: '2026-08-03T00:05:00Z',
  });
  assert.strictEqual(m.replaces, 'tk_old');
  assert.strictEqual(m.graceUntil, '2026-08-03T00:05:00Z');
});

t('평문이 없는 응답은 minted 가 아니다 (등급변경은 재발급이 아니다)', () => {
  assert.strictEqual(readMinted('tier', { token_id: 'x', trust_tier: 'verified' }), null);
  assert.strictEqual(readMinted('approve', {}), null);
  assert.strictEqual(readMinted('approve', null), null);
});

t('등급 변경 결과는 **서버가 준 스코프**를 정본으로 읽는다', () => {
  const r = readTierResult({
    token_id: 'tk', previous_tier: 'sandbox', trust_tier: 'verified', direction: 'promote',
    scopes: ['a', 'b'], scopes_added: ['b'], scopes_removed: [],
    agents_reverted: [], token_unchanged: true, next: '오디션 통과 시 자동 승급',
  });
  assert.deepStrictEqual(r.scopes, ['a', 'b']);
  assert.deepStrictEqual(r.added, ['b']);
  assert.strictEqual(r.direction, 'promote');
  assert.strictEqual(r.tokenUnchanged, true);
});

t('되돌린 에이전트는 **개수가 아니라 id 목록**으로 남는다 (합계는 무엇이 내려갔는지 숨긴다)', () => {
  const r = readTierResult({ agents_reverted: ['a1', 'a2'], direction: 'demote' });
  assert.deepStrictEqual(r.reverted, ['a1', 'a2']);
  assert.strictEqual(r.revertedCount, 2);
});

// ══════════════════════════════════════════════════════════════
// 8. Pulse 에서 가져온 판정 — 이식이 뜻을 바꾸지 않았나
// ══════════════════════════════════════════════════════════════

t('상태·등급 배지는 알 수 없는 값에도 무너지지 않는다', () => {
  assert.strictEqual(statusBadge('active').tone, 'ok');
  assert.strictEqual(statusBadge('nonsense').tone, 'mute');
  assert.strictEqual(tierBadge('trusted').tone, 'ok');
  assert.strictEqual(tierBadge(undefined).label, '-');
});

t('daysLeft: 만료일 없음/깨진 값은 null (0 이 아니다)', () => {
  assert.strictEqual(daysLeft(null, NOW), null);
  assert.strictEqual(daysLeft('not-a-date', NOW), null);
  assert.strictEqual(daysLeft(inDays(10), NOW), 10);
});

t('attention: 승인 대기와 만료 임박을 문장으로 말한다', () => {
  assert.strictEqual(attention(requested(), NOW), '승인 대기');
  assert.ok(/만료 임박/.test(attention(active({ expires_at: inDays(5) }), NOW)));
  assert.ok(/만료됨/.test(attention(active({ expires_at: inDays(-1) }), NOW)));
  assert.ok(/미사용/.test(attention(active({ last_used_at: null }), NOW)));
  assert.strictEqual(attention(active(), NOW), null);
});

t('sortForReview: 승인 대기가 맨 위', () => {
  const rows = [active(), requested(), active({ token_id: 'z', status: 'revoked' })];
  assert.strictEqual(sortForReview(rows, NOW)[0].status, 'requested');
  assert.strictEqual(sortForReview(rows, NOW).at(-1).status, 'revoked');
});

t('summarizeTokens 는 상태별 개수를 센다', () => {
  const s = summarizeTokens([active(), requested(), active({ expires_at: inDays(3) })], NOW);
  assert.strictEqual(s.total, 3);
  assert.strictEqual(s.active, 2);
  assert.strictEqual(s.requested, 1);
  assert.strictEqual(s.expiringSoon, 1);
});

t('parseRequestNote 는 첫 줄만 본다 — 뒤에 감사 흔적이 쌓여도 노드 이름이 살아 있다', () => {
  const note = '[corp-erp] https://acp.corp:8888 메모\n[등급변경] sandbox→verified by a@b @2026-08-03T00:00:00Z — 실적';
  assert.strictEqual(parseRequestNote(note).nodeName, 'corp-erp');
  assert.strictEqual(parseTierTrail(note).length, 1);
  assert.strictEqual(parseTierTrail(note)[0].to, 'verified');
});

t('scopesForTier 는 미리보기 사본 — trusted 만 파괴 메서드를 연다', () => {
  assert.ok(!scopesForTier('verified').includes('method:destructive'));
  assert.ok(scopesForTier('trusted').includes('method:destructive'));
  assert.strictEqual(tierDirection('sandbox', 'trusted'), 'promote');
  assert.strictEqual(tierDirection('trusted', 'sandbox'), 'demote');
  assert.strictEqual(tierDirection('sandbox', 'sandbox'), 'same');
});

t('tierOptions 는 현재 등급을 빼고 준다', () => {
  const opts = tierOptions(active(), NOW);
  assert.deepStrictEqual(opts.map((o) => o.id), ['verified', 'trusted']);
  assert.deepStrictEqual(tierOptions(active({ status: 'revoked' }), NOW), []);
});

t('tierChangeIntent 는 여닫히는 스코프를 짚어 준다', () => {
  const i = tierChangeIntent(active(), 'verified');
  assert.deepStrictEqual(i.opens, ['agent:publish']);
  assert.deepStrictEqual(i.closes, []);
});

t('ALLOWED_TIERS·TIER_INFO 는 라우터의 ALLOWED_TIERS 와 같은 세 값', () => {
  assert.deepStrictEqual(ALLOWED_TIERS, ['sandbox', 'verified', 'trusted']);
  assert.deepStrictEqual(TIER_INFO.map((t2) => t2.id), ALLOWED_TIERS);
});

// ── 결과 ──
console.log(`\n  nodeTokensAdmin: ${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach((f) => console.error(`  ✗ ${f}`)); process.exit(1); }
console.log('  ✓ 전부 통과\n');
