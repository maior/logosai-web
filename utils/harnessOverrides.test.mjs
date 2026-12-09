/**
 * harnessOverrides 순수 판정 테스트 — 러너 부재로 node 직접 실행 (저장소 관례).
 * 실행: node utils/harnessOverrides.test.mjs
 *
 * 고정하려는 계약 — 전부 docs/tracks.md 의 🔒 동결 계약에서 유도한다.
 *
 *   1. **경계는 화면이 먼저 막는다.** 서버가 400 `out_of_bounds` 를 내기 전에
 *      입력 단계에서 걸린다. 서버 에러로만 알게 되면 "왜 600 이 최대인가"가
 *      아니라 "왜 저장이 안 되지"가 된다.
 *   2. **사유는 필수다.** 공백만이면 서버가 `reason_required` 로 거절한다.
 *      제출 버튼을 눌러 봐야 아는 일이 없게 클라이언트가 같은 판정을 한다.
 *   3. **재정의의 null 은 "제한 없음"이 아니라 "상위 규칙을 따름"이다.**
 *      전역 노브에서 0/null 은 제한 해제였다 (harnessConfig.mjs). 여기서
 *      같은 모양을 같은 뜻으로 읽으면 정반대로 표시된다.
 *   4. **`code_pinned` 는 조용히 넘어갈 수 없다.** 코드에 `_harness` 가 박힌
 *      에이전트는 재정의가 **무시된다.** 편집을 허용하면 운영자는 자기 변경이
 *      먹은 줄 안다 — 아무 일도 일어나지 않는데.
 *   5. **한도는 걸리라고 있다.** 완화(raise)는 강화(lower)와 같은 무게로
 *      다루지 않는다. 실측 지속시간을 곁에 두고, 완화에는 근거를 요구한다.
 */
import assert from 'node:assert';
import {
  DEFAULT_BOUNDS, FIELDS,
  normalizeBounds, normalizeOverrides,
  formatFieldValue, formatBoundHint, formatDurationMs, formatPct, formatUpdatedAt,
  validateValue, validateReason, validateDraft,
  buildSaveRequest, buildClearRequest, READ_PATH,
  diffOverride, raiseFlags,
  codePinnedVerdict, isEditable,
  mergeAgentRows, visibleAgentRows, describeDuration, recommendTimeout,
  describeServerError, draftFromRow,
  pickAgentFromLocation,
} from './harnessOverrides.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }

const ok = (data) => ({ status: 'ok', data, error: null });
const unavailable = (e) => ({ status: 'unavailable', data: null, error: e });
const loading = () => ({ status: 'loading', data: null, error: null });

/** tracks.md §3 이 못박은 행(row) 모양 그대로. */
const ROW = {
  agent_id: 'desktop_agent',
  timeout_s: 300.0,
  max_llm_calls: null,
  max_tokens: null,
  reason: 'PowerPoint 구동이 본성상 90초+',
  updated_by: 'admin',
  updated_at: '2026-08-03T14:00:00Z',
  code_pinned: false,
};

const GET = (rows = [ROW]) => ok({
  overrides: rows,
  bounds: { timeout_s: [1, 600], max_llm_calls: [1, 200], max_tokens: [1000, 2000000] },
});

/** Pulse GET /api/v1/harness/summary 의 at_risk 행 (2026-08-03 실측). */
const AT_RISK = [
  { agent_id: 'desktop_agent', runs: 8, max_ms: 101813.0, avg_ms: 36393.6, pct_of_limit: 84.8 },
  { agent_id: 'docx_generator_agent', runs: 2, max_ms: 94019.4, avg_ms: 85325.9, pct_of_limit: 78.3 },
  { agent_id: 'file_agent', runs: 10, max_ms: 81702.4, avg_ms: 27513.9, pct_of_limit: 68.1 },
];

// ══════════════════════════════════════════════════════════════
// 1. 정규화 — 모름 ≠ 없음
// ══════════════════════════════════════════════════════════════

t('원천을 못 읽으면 known=false — 재정의 0건으로 뭉개지 않는다', () => {
  const v = normalizeOverrides(unavailable('HTTP 404'));
  assert.strictEqual(v.known, false);
  assert.strictEqual(v.error, 'HTTP 404');
  assert.deepStrictEqual(v.rows, []);
});

t('로딩 중은 에러가 아니다', () => {
  const v = normalizeOverrides(loading());
  assert.strictEqual(v.known, false);
  assert.strictEqual(v.loading, true);
  assert.strictEqual(v.error, null);
});

t('재정의 0건은 known=true — "없음"과 "모름"은 다른 상태다', () => {
  const v = normalizeOverrides(ok({ overrides: [], bounds: DEFAULT_BOUNDS }));
  assert.strictEqual(v.known, true);
  assert.strictEqual(v.rows.length, 0);
});

t('행을 계약 그대로 읽는다 (필드명 임의 변경 금지)', () => {
  const [r] = normalizeOverrides(GET()).rows;
  assert.strictEqual(r.agentId, 'desktop_agent');
  assert.strictEqual(r.timeoutS, 300);
  assert.strictEqual(r.maxLlmCalls, null);
  assert.strictEqual(r.maxTokens, null);
  assert.strictEqual(r.reason, 'PowerPoint 구동이 본성상 90초+');
  assert.strictEqual(r.updatedBy, 'admin');
  assert.strictEqual(r.codePinned, false);
});

t('bounds 는 서버가 준 것을 쓰고, 없으면 계약 기본값으로 떨어진다', () => {
  const fromServer = normalizeOverrides(GET()).bounds;
  assert.strictEqual(fromServer.timeout_s.max, 600);
  const fallback = normalizeOverrides(ok({ overrides: [] })).bounds;
  assert.strictEqual(fallback.timeout_s.min, 1);
  assert.strictEqual(fallback.max_tokens.max, 2000000);
});

t('normalizeBounds 는 망가진 값을 계약 기본값으로 되돌린다', () => {
  const b = normalizeBounds({ timeout_s: ['x', null], max_llm_calls: [1, 200] });
  assert.strictEqual(b.timeout_s.min, DEFAULT_BOUNDS.timeout_s[0]);
  assert.strictEqual(b.timeout_s.max, DEFAULT_BOUNDS.timeout_s[1]);
  assert.strictEqual(b.max_llm_calls.max, 200);
});

// ══════════════════════════════════════════════════════════════
// 2. 표시 — null 은 "제한 없음"이 아니다 (함정 3)
// ══════════════════════════════════════════════════════════════

t('재정의의 null 은 "전역값 따름" — 제한 없음이 아니다', () => {
  const txt = formatFieldValue('max_llm_calls', null);
  assert.match(txt, /전역/);
  assert.ok(!/제한 없음/.test(txt), `제한 해제로 오독됨: ${txt}`);
});

t('값에는 단위가 붙는다', () => {
  assert.strictEqual(formatFieldValue('timeout_s', 300), '300초');
  assert.strictEqual(formatFieldValue('max_llm_calls', 40), '40회');
  assert.strictEqual(formatFieldValue('max_tokens', 500000), '500,000 토큰');
});

t('경계는 화면에 그대로 적힌다 — 천장이 의도임을 읽히게', () => {
  assert.strictEqual(formatBoundHint('timeout_s', DEFAULT_BOUNDS), '1 ~ 600초');
  assert.match(formatBoundHint('max_tokens', DEFAULT_BOUNDS), /1,000 ~ 2,000,000/);
});

t('지속시간은 초로, 한도 대비 비율과 함께', () => {
  assert.strictEqual(formatDurationMs(101813), '101.8초');
  assert.strictEqual(formatPct(84.8), '84.8%');
});

t('갱신 시각은 결정적으로 포맷한다 (로캘에 흔들리지 않게)', () => {
  assert.strictEqual(formatUpdatedAt('2026-08-03T14:00:00Z'), '2026-08-03 14:00 UTC');
  assert.strictEqual(formatUpdatedAt(null), '—');
});

// ══════════════════════════════════════════════════════════════
// 3. 경계 검증 — 서버 400 을 기다리지 않는다 (계약 1)
// ══════════════════════════════════════════════════════════════

t('빈 입력은 오류가 아니라 "미설정(null)"이다', () => {
  const r = validateValue('timeout_s', '', DEFAULT_BOUNDS);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.value, null);
});

t('상한 초과는 out_of_bounds — 서버와 같은 코드·같은 field', () => {
  const r = validateValue('timeout_s', '601', DEFAULT_BOUNDS);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error, 'out_of_bounds');
  assert.strictEqual(r.field, 'timeout_s');
  assert.strictEqual(r.max, 600);
  assert.match(r.message, /600/);
});

t('경계값 자체는 통과한다 (1 과 600 둘 다)', () => {
  assert.strictEqual(validateValue('timeout_s', '600', DEFAULT_BOUNDS).ok, true);
  assert.strictEqual(validateValue('timeout_s', '1', DEFAULT_BOUNDS).ok, true);
  assert.strictEqual(validateValue('max_tokens', '1000', DEFAULT_BOUNDS).ok, true);
  assert.strictEqual(validateValue('max_tokens', '2000000', DEFAULT_BOUNDS).ok, true);
});

t('0 은 하한 미만 — 하네스 끄기를 UI 로 허용하지 않는다', () => {
  const r = validateValue('timeout_s', '0', DEFAULT_BOUNDS);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error, 'out_of_bounds');
  // 전역 노브에서는 0 = 제한 없음이었다. 여기서 통과시키면 UI 로 하네스를 끄는 셈.
  assert.match(r.message, /1/);
});

t('음수·문자는 숫자가 아니다', () => {
  assert.strictEqual(validateValue('timeout_s', 'abc', DEFAULT_BOUNDS).error, 'not_a_number');
  assert.strictEqual(validateValue('timeout_s', '-5', DEFAULT_BOUNDS).error, 'out_of_bounds');
});

t('호출·토큰은 정수만 (0.5회 같은 값이 서버에 가지 않게)', () => {
  assert.strictEqual(validateValue('max_llm_calls', '10.5', DEFAULT_BOUNDS).error, 'not_an_integer');
  // 타임아웃은 계약상 float 이다 (300.0)
  assert.strictEqual(validateValue('timeout_s', '90.5', DEFAULT_BOUNDS).ok, true);
});

// ══════════════════════════════════════════════════════════════
// 4. 사유 필수 (계약 2)
// ══════════════════════════════════════════════════════════════

t('공백만인 사유는 reason_required — 서버와 같은 코드', () => {
  const r = validateReason('   \n\t ');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error, 'reason_required');
});

t('사유 없음도 reason_required', () => {
  assert.strictEqual(validateReason(undefined).error, 'reason_required');
});

t('너무 짧은 사유는 막지는 않되 부실하다고 말한다', () => {
  const r = validateReason('ㅇㅇ');
  assert.strictEqual(r.ok, true);          // 계약이 막는 것은 공백뿐이다
  assert.strictEqual(r.quality, 'thin');
  assert.ok(r.hint);
});

t('충분한 사유는 quality=ok', () => {
  const r = validateReason('PowerPoint 구동이 본성상 90초 이상 걸린다');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.quality, 'ok');
});

// ══════════════════════════════════════════════════════════════
// 5. 폼 전체 판정 — empty_override 포함
// ══════════════════════════════════════════════════════════════

t('세 값이 전부 비면 empty_override — 저장할 게 없다', () => {
  const r = validateDraft({ timeout_s: '', max_llm_calls: '', max_tokens: '', reason: '사유 있음' }, DEFAULT_BOUNDS);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.formError, 'empty_override');
});

t('사유 없이는 값이 유효해도 제출 불가', () => {
  const r = validateDraft({ timeout_s: '300', reason: '  ' }, DEFAULT_BOUNDS);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reasonError, 'reason_required');
});

t('유효한 초안은 계약 그대로의 본문을 만든다 (미설정은 null 로 명시)', () => {
  const r = validateDraft(
    { timeout_s: '300', max_llm_calls: '', max_tokens: '', reason: 'PowerPoint 가 느리다' },
    DEFAULT_BOUNDS,
  );
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.body, {
    timeout_s: 300, max_llm_calls: null, max_tokens: null, reason: 'PowerPoint 가 느리다',
  });
});

t('필드 오류는 필드별로 돌려준다 (어느 칸이 틀렸는지 말해야 한다)', () => {
  const r = validateDraft({ timeout_s: '9999', max_llm_calls: '500', reason: 'x' }, DEFAULT_BOUNDS);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.errors.timeout_s.error, 'out_of_bounds');
  assert.strictEqual(r.errors.max_llm_calls.error, 'out_of_bounds');
});

t('사유는 앞뒤 공백을 떼고 보낸다', () => {
  const r = validateDraft({ timeout_s: '300', reason: '  느리다  ' }, DEFAULT_BOUNDS);
  assert.strictEqual(r.body.reason, '느리다');
});

// ══════════════════════════════════════════════════════════════
// 6. 요청 명세 — 렌더러가 URL·메서드를 짜지 않는다
// ══════════════════════════════════════════════════════════════

t('저장은 PUT — 쓰기는 logos_api 경유다 (ACP 직접 아님)', () => {
  const req = buildSaveRequest('desktop_agent', { timeout_s: 300, max_llm_calls: null, max_tokens: null, reason: 'x' });
  assert.strictEqual(req.method, 'PUT');
  // 파괴 등급 토큰을 브라우저에 둘 수 없다 → logos_api 가 토큰을 붙여 ACP 로 넘긴다
  assert.strictEqual(req.path, '/api/v1/harness/overrides/desktop_agent');
  assert.strictEqual(req.body.timeout_s, 300);
});

t('읽기 경로는 ACP 그대로 (read 등급 · 루프백 허용)', () => {
  assert.strictEqual(READ_PATH, '/api/harness/overrides');
});

t('updated_by 를 본문에 넣지 않는다 — 브라우저가 신원을 주장하면 감사가 무의미해진다', () => {
  const req = buildSaveRequest('desktop_agent', {
    timeout_s: 300, reason: 'x', updated_by: 'i-am-root',
  });
  assert.ok(!('updated_by' in req.body), '본문에 updated_by 가 실렸다');
});

t('해제도 사유를 남긴다 — DELETE 본문에 reason', () => {
  const req = buildClearRequest('desktop_agent', '원인 수정 완료');
  assert.strictEqual(req.method, 'DELETE');
  assert.deepStrictEqual(req.body, { reason: '원인 수정 완료' });
});

t('agent_id 는 URL 인코딩한다', () => {
  assert.match(buildSaveRequest('a/b', { reason: 'x' }).path, /a%2Fb/);
});

t('사유 없는 해제는 요청을 만들지 않는다', () => {
  assert.strictEqual(buildClearRequest('desktop_agent', '   '), null);
});

// ══════════════════════════════════════════════════════════════
// 7. code_pinned — 조용히 받지 않는다 (계약 4)
// ══════════════════════════════════════════════════════════════

t('code_pinned 행은 편집 불가', () => {
  const row = normalizeOverrides(GET([{ ...ROW, code_pinned: true }])).rows[0];
  assert.strictEqual(isEditable(row), false);
});

t('code_pinned 판정은 "무시된다"고 명시한다 (적용된 줄 알면 안 된다)', () => {
  const v = codePinnedVerdict({ codePinned: true, agentId: 'x' });
  assert.strictEqual(v.pinned, true);
  assert.match(v.detail, /무시/);
});

t('code_pinned 가 아니면 편집 가능', () => {
  const row = normalizeOverrides(GET()).rows[0];
  assert.strictEqual(isEditable(row), true);
  assert.strictEqual(codePinnedVerdict(row).pinned, false);
});

t('재정의가 있는데 code_pinned 면 가장 위험한 상태 — 최상단으로 올린다', () => {
  const rows = mergeAgentRows({
    overrides: normalizeOverrides(GET([
      { ...ROW, agent_id: 'file_agent', code_pinned: false },
      { ...ROW, agent_id: 'pinned_agent', code_pinned: true },
    ])).rows,
    atRisk: AT_RISK,
  });
  assert.strictEqual(rows[0].agentId, 'pinned_agent');
  assert.strictEqual(rows[0].conflict, true);
});

t('코드 재정의 목록(agent_overrides)에서도 code_pinned 를 유도한다', () => {
  // /api/harness 의 코드 `_harness` 목록. 서버가 code_pinned 를 빠뜨려도 화면은 안다.
  const rows = mergeAgentRows({
    overrides: normalizeOverrides(GET([{ ...ROW, agent_id: 'desktop_agent', code_pinned: false }])).rows,
    codePinnedIds: ['desktop_agent'],
  });
  assert.strictEqual(rows[0].codePinned, true);
});

// ══════════════════════════════════════════════════════════════
// 8. 실측을 곁에 둔다 — 올리기보다 조사하기가 싸야 한다 (계약 5)
// ══════════════════════════════════════════════════════════════

t('재정의가 없어도 한도에 근접한 에이전트는 표에 나온다', () => {
  const rows = mergeAgentRows({ overrides: [], atRisk: AT_RISK });
  assert.strictEqual(rows.length, 3);
  assert.strictEqual(rows[0].agentId, 'desktop_agent');   // pct 84.8 이 최상단
  assert.strictEqual(rows[0].hasOverride, false);
});

t('행마다 실측 지속시간이 붙는다 — 입력칸 옆에서 추세를 먼저 본다', () => {
  const rows = mergeAgentRows({ overrides: [], atRisk: AT_RISK });
  assert.match(rows[0].durationText, /101\.8초/);
  assert.match(rows[0].durationText, /84\.8%/);
  assert.match(rows[0].durationText, /8회/);
});

t('실측이 없는 행은 지속시간을 날조하지 않는다 (모름 ≠ 0)', () => {
  const rows = mergeAgentRows({ overrides: normalizeOverrides(GET()).rows, atRisk: [] });
  assert.strictEqual(rows[0].stat, null);
  assert.strictEqual(rows[0].durationText, null);
});

t('권고 타임아웃은 실측 최대값에서 나온다 — 감이 아니라 근거', () => {
  const rec = recommendTimeout(AT_RISK[0], DEFAULT_BOUNDS);
  assert.ok(rec.value >= 102, `실측 최대(101.8초)보다 커야 한다: ${rec.value}`);
  assert.ok(rec.value <= 600);
  assert.match(rec.basis, /101\.8초/);
});

t('권고는 상한을 넘지 않는다', () => {
  const rec = recommendTimeout({ agent_id: 'x', runs: 1, max_ms: 5000000, avg_ms: 1, pct_of_limit: 999 }, DEFAULT_BOUNDS);
  assert.strictEqual(rec.value, 600);
});

t('실측이 없으면 권고하지 않는다', () => {
  assert.strictEqual(recommendTimeout(null, DEFAULT_BOUNDS), null);
});

t('describeDuration 은 실측 없음을 null 로 남긴다', () => {
  assert.strictEqual(describeDuration(null), null);
  assert.match(describeDuration(AT_RISK[1]), /94\.0초/);
});

// ══════════════════════════════════════════════════════════════
// 9. 차이 — 무엇이 바뀌는가, 그리고 그것이 완화인가
// ══════════════════════════════════════════════════════════════

t('변경 없으면 dirty=false — 사유만 바꿔도 저장할 게 있다', () => {
  const row = normalizeOverrides(GET()).rows[0];
  const same = diffOverride(row, { timeout_s: '300', max_llm_calls: '', max_tokens: '', reason: row.reason });
  assert.strictEqual(same.dirty, false);
  const reasonOnly = diffOverride(row, { timeout_s: '300', max_llm_calls: '', max_tokens: '', reason: '새 사유' });
  assert.strictEqual(reasonOnly.dirty, true);
  assert.strictEqual(reasonOnly.changes.length, 0);   // 값은 그대로
  assert.strictEqual(reasonOnly.reasonChanged, true);
});

t('값 변경은 방향까지 말한다 (완화 / 강화 / 신규 / 해제)', () => {
  const row = normalizeOverrides(GET()).rows[0];   // timeout 300
  const up = diffOverride(row, { timeout_s: '500', reason: 'x' }).changes[0];
  assert.strictEqual(up.direction, 'raise');
  const down = diffOverride(row, { timeout_s: '200', reason: 'x' }).changes[0];
  assert.strictEqual(down.direction, 'lower');
  const cleared = diffOverride(row, { timeout_s: '', reason: 'x' }).changes[0];
  assert.strictEqual(cleared.direction, 'clear');
  const fresh = diffOverride(null, { max_tokens: '500000', reason: 'x' }).changes[0];
  assert.strictEqual(fresh.direction, 'set');
});

t('완화에는 경고가 붙는다 — 한도는 걸리라고 있다', () => {
  const row = normalizeOverrides(GET()).rows[0];
  const flags = raiseFlags(diffOverride(row, { timeout_s: '500', reason: 'x' }).changes);
  assert.strictEqual(flags.length, 1);
  assert.match(flags[0].message, /완화/);
});

t('강화에는 경고가 붙지 않는다', () => {
  const row = normalizeOverrides(GET()).rows[0];
  assert.strictEqual(raiseFlags(diffOverride(row, { timeout_s: '100', reason: 'x' }).changes).length, 0);
});

t('기존 행에서 초안을 만들면 왕복해도 값이 보존된다', () => {
  const row = normalizeOverrides(GET()).rows[0];
  const d = draftFromRow(row);
  assert.strictEqual(d.timeout_s, '300');
  assert.strictEqual(d.max_llm_calls, '');
  assert.strictEqual(d.reason, '');   // 사유는 매번 새로 쓴다 — 재사용은 감사 추적을 죽인다
  assert.strictEqual(diffOverride(row, { ...d, reason: 'x' }).changes.length, 0);
});

// ══════════════════════════════════════════════════════════════
// 10. 서버 오류 해석 — 코드를 그대로 보여주지 않는다
// ══════════════════════════════════════════════════════════════

t('서버 오류 코드를 사람 말로 옮긴다', () => {
  assert.match(describeServerError({ ok: false, error: 'reason_required' }), /사유/);
  assert.match(describeServerError({ ok: false, error: 'empty_override' }), /값/);
  assert.match(
    describeServerError({ ok: false, error: 'out_of_bounds', field: 'timeout_s', max: 600 }),
    /600/,
  );
});

t('경계 오류는 min 도 함께 말한다 (H2 가 min 도 싣는다)', () => {
  const m = describeServerError({ ok: false, error: 'out_of_bounds', field: 'max_tokens', min: 1000, max: 2000000 });
  assert.match(m, /1,000/);
  assert.match(m, /2,000,000/);
});

t('타입 오류·오타 필드도 사람 말로 옮긴다 (H2 추가 코드 2종)', () => {
  assert.match(describeServerError({ ok: false, error: 'invalid_type', field: 'max_llm_calls' }), /LLM 호출 상한/);
  assert.match(describeServerError({ ok: false, error: 'unknown_field', field: 'timeut_s' }), /timeut_s/);
});

t('모르는 코드는 감추지 않고 그대로 노출한다', () => {
  assert.match(describeServerError({ ok: false, error: 'weird_thing' }), /weird_thing/);
});

t('403 은 프록시(logos_api) 쪽 인증 문제로 안내한다 — 브라우저에 토큰을 두지 않는다', () => {
  const m = describeServerError({ status: 403 });
  assert.match(m, /logos_api/);
  assert.ok(!/ACP_AUTH_TOKEN/.test(m), `브라우저에 토큰을 넣으라고 안내하면 안 된다: ${m}`);
});

// ══════════════════════════════════════════════════════════════
// 11. 딥링크 (tracks.md §3-b) — 모르는 id 는 오류가 아니다
// ══════════════════════════════════════════════════════════════

t('#harness?agent=<id> 에서 에이전트를 뽑는다', () => {
  assert.strictEqual(pickAgentFromLocation('#harness?agent=desktop_agent', ''), 'desktop_agent');
});

t('?agent= 가 쿼리스트링에 있어도 읽는다', () => {
  assert.strictEqual(pickAgentFromLocation('#harness', '?agent=file_agent'), 'file_agent');
});

t('agent 가 없으면 null — 섹션만 연다 (오류 아님)', () => {
  assert.strictEqual(pickAgentFromLocation('#harness', ''), null);
  assert.strictEqual(pickAgentFromLocation('', ''), null);
});

t('인코딩된 id 를 복원한다', () => {
  assert.strictEqual(pickAgentFromLocation('#harness?agent=a%2Fb', ''), 'a/b');
});

// ══════════════════════════════════════════════════════════════
// 12. 메타 — 화면과 검증이 같은 필드 목록을 본다
// ══════════════════════════════════════════════════════════════

t('FIELDS 는 계약의 세 항목과 정확히 일치한다', () => {
  assert.deepStrictEqual(FIELDS.map((f) => f.id), ['timeout_s', 'max_llm_calls', 'max_tokens']);
  // 하네스 on/off 는 UI 에 없다 — 비활성화는 API 로 불가(설계 결정)
  assert.ok(!FIELDS.some((f) => f.id === 'enabled'));
});

t('DEFAULT_BOUNDS 는 동결 계약 숫자 그대로', () => {
  assert.deepStrictEqual(DEFAULT_BOUNDS, {
    timeout_s: [1, 600],
    max_llm_calls: [1, 200],
    max_tokens: [1000, 2000000],
  });
});


// ══════════════════════════════════════════════════════════════
// ① 전체 에이전트 도달 + ⑦ 고아 표시 (2026-08-03)
//
// 결함: 표의 행이 `재정의 ∪ at_risk` 뿐이라 **101개 중 8개만** 편집 가능했다.
// 새 에이전트에 미리 한도를 주려 해도, 느려져서 at_risk 에 오를 때까지 방법이
// 없었다. "실측을 곁에 둔다"는 원칙이 옳았는데 그것을 **목록의 원천으로도**
// 써버려서, 실측 없는 93개를 화면에서 지워버렸다. 원칙이 기능을 먹었다.
// ══════════════════════════════════════════════════════════════

t('전체 에이전트를 주면 모두 행이 된다', () => {
  const rows = mergeAgentRows({
    overrides: [], atRisk: AT_RISK,
    allAgentIds: ['a1', 'a2', 'a3', 'desktop_agent'],
  });
  const ids = rows.map((r) => r.agentId);
  ['a1', 'a2', 'a3', 'desktop_agent'].forEach((id) => assert(ids.includes(id), id));
});

t('at_risk 는 여전히 위로 온다 (정렬 원칙 유지)', () => {
  const rows = mergeAgentRows({
    overrides: [], atRisk: AT_RISK, allAgentIds: ['zzz_agent', 'desktop_agent'],
  });
  assert(rows[0].agentId === 'desktop_agent', `첫 행=${rows[0].agentId}`);
});

t('notable 이 주목 대상만 표시한다', () => {
  const rows = mergeAgentRows({
    overrides: [{ agentId: 'has_ov', timeoutS: 300 }], atRisk: AT_RISK,
    allAgentIds: ['plain_agent', 'has_ov', 'desktop_agent'],
  });
  const by = Object.fromEntries(rows.map((r) => [r.agentId, r]));
  assert(by.has_ov.notable === true, '재정의 있으면 notable');
  assert(by.desktop_agent.notable === true, 'at_risk 면 notable');
  assert(by.plain_agent.notable === false, '평범하면 notable 아님');
});

t('평범한 에이전트도 편집 가능하다 (결함 ①의 핵심)', () => {
  const rows = mergeAgentRows({ overrides: [], atRisk: [], allAgentIds: ['plain'] });
  assert(rows[0].editable === true, '편집 불가면 결함 그대로');
});

t('allAgentIds 미지정이면 종전과 동일 (회귀 0)', () => {
  const before = mergeAgentRows({ overrides: [], atRisk: AT_RISK });
  const after = mergeAgentRows({ overrides: [], atRisk: AT_RISK, allAgentIds: [] });
  assert(before.length === after.length, `${before.length} vs ${after.length}`);
});

// ── ⑦ 고아 ──
// 에이전트를 지워도 재정의는 남는다. 화면이 말해주지 않으면 운영자는 그 한도가
// 아직 어딘가에 걸려 있다고 믿는다.

t('살아있는 목록에 없는 재정의는 고아', () => {
  const rows = mergeAgentRows({
    overrides: [{ agentId: 'deleted_agent', timeoutS: 300 }],
    atRisk: [], allAgentIds: ['alive_agent'],
  });
  const orphan = rows.find((r) => r.agentId === 'deleted_agent');
  assert(orphan?.orphan === true, '고아 표시 없음');
});

t('고아는 편집 대상이 아니다', () => {
  const rows = mergeAgentRows({
    overrides: [{ agentId: 'deleted_agent', timeoutS: 300 }],
    atRisk: [], allAgentIds: ['alive_agent'],
  });
  assert(rows.find((r) => r.agentId === 'deleted_agent')?.editable === false,
         '없는 에이전트의 한도를 고칠 수는 없다 — 해제만 가능해야 한다');
});

t('allAgentIds 를 모르면 고아 판정을 하지 않는다', () => {
  // 목록을 못 읽었을 때 전부 고아로 찍으면 멀쩡한 재정의가 삭제 후보로 보인다.
  // 모름(unknown)과 없음(absent)은 다르다 — 이 저장소의 확립된 규칙.
  const rows = mergeAgentRows({ overrides: [{ agentId: 'x', timeoutS: 300 }], atRisk: [] });
  assert(rows[0].orphan === false, '모를 때 고아로 단정하면 안 된다');
});

t('살아있으면 고아가 아니다', () => {
  const rows = mergeAgentRows({
    overrides: [{ agentId: 'alive', timeoutS: 300 }], atRisk: [], allAgentIds: ['alive'],
  });
  assert(rows[0].orphan === false);
});


// ── visibleAgentRows — 결함 ① 을 반대로 옮기지 않기 위한 필터 ──
//
// 행이 8→101 이 됐다. 그대로 뿌리면 손봐야 할 8개가 93개 사이에 묻힌다.

const ROWS = [
  { agentId: 'desktop_agent', notable: true, orphan: false },
  { agentId: 'has_override', notable: true, orphan: false },
  { agentId: 'dead_one', notable: true, orphan: true },
  { agentId: 'calculator_agent', notable: false, orphan: false },
  { agentId: 'plain_two', notable: false, orphan: false },
];

t('기본은 주목 대상만', () => {
  const v = visibleAgentRows(ROWS);
  assert(v.rows.length === 3, `${v.rows.length}`);
  assert(v.mode === 'notable');
});

t('접힌 개수를 말한다 (여기가 전부라고 오해하지 않게)', () => {
  assert(visibleAgentRows(ROWS).hiddenCount === 2);
});

t('검색은 전체에서 찾는다 — notable 아닌 것도', () => {
  const v = visibleAgentRows(ROWS, { query: 'calc' });
  assert(v.rows.length === 1 && v.rows[0].agentId === 'calculator_agent');
});

t('검색은 대소문자를 가리지 않는다', () => {
  assert(visibleAgentRows(ROWS, { query: 'DESKTOP' }).rows.length === 1);
});

t('전체 보기', () => {
  const v = visibleAgentRows(ROWS, { showAll: true });
  assert(v.rows.length === 5 && v.hiddenCount === 0);
});

t('고아는 notable 이 아니어도 보인다', () => {
  const v = visibleAgentRows([{ agentId: 'x', notable: false, orphan: true }]);
  assert(v.rows.length === 1, '지워야 할 잔재가 접히면 영원히 남는다');
});

t('빈 입력은 터지지 않는다', () => {
  assert(visibleAgentRows().rows.length === 0);
  assert(visibleAgentRows([], { query: 'x' }).rows.length === 0);
});

// ── 결과 ──
console.log(`\n  harnessOverrides: ${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach((f) => console.error(`  ✗ ${f}`)); process.exit(1); }
console.log('  ✓ 전부 통과\n');
