/**
 * harnessConfig 순수 헬퍼 테스트 — 러너 부재로 node 직접 실행.
 * 실행: node utils/harnessConfig.test.mjs
 *
 * 고정하려는 계약 (전부 logosai/observability.py 의 실제 의미에서 유도):
 *   - 미설정은 "없음"이 아니라 "미설정 → 기본값 N". 가짜 데이터 금지의 하네스판.
 *   - 0 은 "0회/0초"가 아니라 **제한 없음**. 가장 위험한 설정이 가장 엄격해
 *     보이면 안 된다 (resolve_harness_budget 의 `>0 else None`).
 *   - 전역 opt-out(LOGOSAI_HARNESS=off)이면 남아있는 숫자는 **걸리지 않는다**.
 *     값을 지우지 말고 '미적용'이라고 말한다 — 지우면 재기동 후 뭐가 돌아올지 모른다.
 *   - 원천을 못 읽으면 null/모름. 0 이나 "이상 없음"으로 뭉개지 않는다.
 *   - 위험 판정은 화면이 아니라 여기서 한다. 화면이 판단하면 규칙이 두 벌이 된다.
 */
import assert from 'node:assert';
import {
  normalizeHarness, assessHarnessRisk, harnessHeadline,
  RISK_THRESHOLDS, SEVERITY_ORDER,
} from './harnessConfig.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }

const ok = (data) => ({ status: 'ok', data, error: null });
const unavailable = (e) => ({ status: 'unavailable', data: null, error: e });
const loading = () => ({ status: 'loading', data: null, error: null });

/** ACP GET /api/harness 응답 형태 (2026-08-03 실측 기본 상태). */
const knobs = (over = {}) => ([
  { id: 'enabled', env: 'LOGOSAI_HARNESS', raw: null, set: false, value: true, default: 'on', applied: true, ...(over.enabled || {}) },
  { id: 'timeout_s', env: 'LOGOSAI_HARNESS_TIMEOUT', raw: null, set: false, value: 120, default: 120, applied: true, ...(over.timeout_s || {}) },
  { id: 'max_llm_calls', env: 'LOGOSAI_HARNESS_MAX_CALLS', raw: null, set: false, value: 25, default: 25, applied: true, ...(over.max_llm_calls || {}) },
  { id: 'max_tokens', env: 'LOGOSAI_HARNESS_MAX_TOKENS', raw: null, set: false, value: 200000, default: 200000, applied: true, ...(over.max_tokens || {}) },
]);

const snapshot = (over = {}, extra = {}) => ok({
  process: 'acp_server',
  mutable: false,
  change: { restart_required: true, envs: ['LOGOSAI_HARNESS', 'LOGOSAI_HARNESS_TIMEOUT', 'LOGOSAI_HARNESS_MAX_CALLS', 'LOGOSAI_HARNESS_MAX_TOKENS'] },
  knobs: knobs(over),
  agent_overrides: [],
  agents_total: 77,
  ...extra,
});

const find = (list, id) => list.find((x) => x.id === id);

// ══ 정규화 — 모름 ≠ 없음 ══

t('원천을 못 읽으면 known=false (0 으로 뭉개지 않는다)', () => {
  const v = normalizeHarness(unavailable('ECONNREFUSED'));
  assert.strictEqual(v.known, false);
  assert.strictEqual(v.error, 'ECONNREFUSED');
  assert.deepStrictEqual(v.knobs, []);
});

t('로딩 중도 known=false 이되 에러는 아니다', () => {
  const v = normalizeHarness(loading());
  assert.strictEqual(v.known, false);
  assert.strictEqual(v.loading, true);
  assert.strictEqual(v.error, null);
});

t('빈 응답도 known=false — 형태만 맞고 내용 없는 응답에 속지 않는다', () => {
  assert.strictEqual(normalizeHarness(ok({})).known, false);
  assert.strictEqual(normalizeHarness(null).known, false);
});

t('기본 스냅샷 정규화', () => {
  const v = normalizeHarness(snapshot());
  assert.strictEqual(v.known, true);
  assert.strictEqual(v.enabled, true);
  assert.strictEqual(v.mutable, false);
  assert.strictEqual(v.agentsTotal, 77);
  assert.strictEqual(v.knobs.length, 4);
});

// ══ 출처 표기 — "미설정 → 기본값" 을 반드시 말한다 ══

t('미설정 노브는 source=default 이고 그 사실을 문장으로 낸다', () => {
  const v = normalizeHarness(snapshot());
  const k = find(v.knobs, 'timeout_s');
  assert.strictEqual(k.source, 'default');
  assert.match(k.sourceText, /미설정/);
  assert.match(k.sourceText, /120/);
});

t('env 설정된 노브는 원문(raw)을 그대로 보여준다', () => {
  const v = normalizeHarness(snapshot({ timeout_s: { set: true, raw: '300', value: 300 } }));
  const k = find(v.knobs, 'timeout_s');
  assert.strictEqual(k.source, 'env');
  assert.match(k.sourceText, /LOGOSAI_HARNESS_TIMEOUT=300/);
});

t('값 표기 — 초/회/토큰 단위가 붙는다', () => {
  const v = normalizeHarness(snapshot());
  assert.strictEqual(find(v.knobs, 'timeout_s').valueText, '120초');
  assert.strictEqual(find(v.knobs, 'max_llm_calls').valueText, '25회');
  assert.strictEqual(find(v.knobs, 'max_tokens').valueText, '200,000 토큰');
  assert.strictEqual(find(v.knobs, 'enabled').valueText, '적용 중');
});

t('null/0 은 "제한 없음" 으로 읽는다 (0회가 아니다)', () => {
  const v = normalizeHarness(snapshot({
    max_llm_calls: { set: true, raw: '0', value: null },
    timeout_s: { set: true, raw: '0', value: 0 },
  }));
  assert.strictEqual(find(v.knobs, 'max_llm_calls').valueText, '제한 없음');
  assert.strictEqual(find(v.knobs, 'timeout_s').valueText, '제한 없음');
});

t('전역 opt-out 이면 값은 남기되 applied=false 로 표시', () => {
  const v = normalizeHarness(snapshot({
    enabled: { set: true, raw: 'off', value: false },
    timeout_s: { applied: false },
    max_llm_calls: { applied: false },
    max_tokens: { applied: false },
  }));
  assert.strictEqual(v.enabled, false);
  assert.strictEqual(find(v.knobs, 'enabled').valueText, '해제됨');
  assert.strictEqual(find(v.knobs, 'timeout_s').value, 120);   // 값은 지우지 않는다
  assert.strictEqual(find(v.knobs, 'timeout_s').applied, false);
});

// ══ 위험 판정 ══

t('기본값 전부면 가드가 서 있다 (good 한 건)', () => {
  const f = assessHarnessRisk(normalizeHarness(snapshot()));
  assert.strictEqual(f.filter((x) => x.severity === 'crit').length, 0);
  assert.strictEqual(f.filter((x) => x.severity === 'warn').length, 0);
  assert.ok(find(f, 'all-guarded'));
});

t('하네스 해제 = crit, 그리고 폭주를 막을 수단이 없다고 말한다', () => {
  const v = normalizeHarness(snapshot({ enabled: { set: true, raw: 'off', value: false } }));
  const f = assessHarnessRisk(v);
  const hit = find(f, 'harness-off');
  assert.strictEqual(hit.severity, 'crit');
  assert.match(hit.detail, /끊|중단|막/);
  // 해제됐으면 개별 상한 경고를 중복해서 쏟지 않는다 — 원인은 하나다.
  assert.strictEqual(find(f, 'no-call-cap'), undefined);
});

t('타임아웃 0 = crit (매달린 실행을 끊지 못한다)', () => {
  const v = normalizeHarness(snapshot({ timeout_s: { set: true, raw: '0', value: 0 } }));
  const f = assessHarnessRisk(v);
  assert.strictEqual(find(f, 'no-timeout').severity, 'crit');
});

t('호출/토큰 상한 없음 = warn 각각', () => {
  const v = normalizeHarness(snapshot({
    max_llm_calls: { set: true, raw: '0', value: null },
    max_tokens: { set: true, raw: '0', value: null },
  }));
  const f = assessHarnessRisk(v);
  assert.strictEqual(find(f, 'no-call-cap').severity, 'warn');
  assert.strictEqual(find(f, 'no-token-cap').severity, 'warn');
});

t('상한이 너무 헐거우면 info 로 짚는다 (임계값은 상수로 고정)', () => {
  const v = normalizeHarness(snapshot({
    timeout_s: { set: true, raw: '3600', value: RISK_THRESHOLDS.longTimeoutS + 1 },
    max_llm_calls: { set: true, raw: '999', value: RISK_THRESHOLDS.manyCalls + 1 },
    max_tokens: { set: true, raw: '9999999', value: RISK_THRESHOLDS.manyTokens + 1 },
  }));
  const f = assessHarnessRisk(v);
  assert.strictEqual(find(f, 'long-timeout').severity, 'info');
  assert.strictEqual(find(f, 'loose-call-cap').severity, 'info');
  assert.strictEqual(find(f, 'loose-token-cap').severity, 'info');
  assert.strictEqual(find(f, 'all-guarded'), undefined); // info 가 있으면 '이상 없음' 아님
});

t('경계값은 안전 쪽 — 임계값 자체는 경고하지 않는다', () => {
  const v = normalizeHarness(snapshot({
    timeout_s: { set: true, raw: '600', value: RISK_THRESHOLDS.longTimeoutS },
  }));
  assert.strictEqual(find(assessHarnessRisk(v), 'long-timeout'), undefined);
});

t('에이전트 opt-out 이 있으면 warn 으로 드러낸다 (전역만 보면 놓친다)', () => {
  const v = normalizeHarness(snapshot({}, {
    agent_overrides: [
      { agent_id: 'quiet', kind: 'opt_out', enabled: false, timeout_s: null, max_llm_calls: null, max_tokens: null },
    ],
  }));
  const hit = find(assessHarnessRisk(v), 'agent-opt-out');
  assert.strictEqual(hit.severity, 'warn');
  assert.match(hit.detail, /quiet/);
});

t('모름이면 위험 판정도 "모름" — 이상 없음이라 하지 않는다', () => {
  const f = assessHarnessRisk(normalizeHarness(unavailable('down')));
  assert.strictEqual(find(f, 'unknown').severity, 'warn');
  assert.strictEqual(find(f, 'all-guarded'), undefined);
});

t('심각도 순으로 정렬된다', () => {
  const v = normalizeHarness(snapshot({
    enabled: { set: true, raw: 'off', value: false },
  }, {
    agent_overrides: [{ agent_id: 'q', kind: 'opt_out', enabled: false }],
  }));
  const f = assessHarnessRisk(v);
  const ranks = f.map((x) => SEVERITY_ORDER.indexOf(x.severity));
  assert.deepStrictEqual(ranks, [...ranks].sort((a, b) => a - b));
});

// ══ 재정의 목록 ══

t('재정의는 사람이 읽는 문장으로 요약된다', () => {
  const v = normalizeHarness(snapshot({}, {
    agent_overrides: [
      { agent_id: 'slow', kind: 'timeout', enabled: true, timeout_s: 600, max_llm_calls: 25, max_tokens: 200000 },
      { agent_id: 'quiet', kind: 'opt_out', enabled: false, timeout_s: null, max_llm_calls: null, max_tokens: null },
    ],
  }));
  assert.strictEqual(v.overrides.length, 2);
  assert.match(find(v.overrides, 'slow').summary, /600/);
  assert.match(find(v.overrides, 'quiet').summary, /하네스 미적용|opt-out|해제/);
  assert.strictEqual(v.optOutCount, 1);
});

t('재정의가 없으면 빈 배열 + 그 사실이 명시된다', () => {
  const v = normalizeHarness(snapshot());
  assert.deepStrictEqual(v.overrides, []);
  assert.strictEqual(v.optOutCount, 0);
  assert.strictEqual(v.overrideCount, 0);
});

// ══ 헤드라인 ══

t('헤드라인은 세 상한을 한 줄로 말한다', () => {
  const h = harnessHeadline(normalizeHarness(snapshot()));
  assert.match(h, /120초/);
  assert.match(h, /25회/);
  assert.match(h, /200,000 토큰/);
  // 값에 이미 단위가 붙어 있으므로 라벨을 또 붙이면 "토큰 200,000 토큰"이 된다
  assert.ok(!h.includes('토큰 200,000'), `단위 중복: ${h}`);
});

t('토큰 상한이 없을 때는 무엇이 없는지 말해준다', () => {
  const h = harnessHeadline(normalizeHarness(snapshot({
    max_tokens: { set: true, raw: '0', value: null },
  })));
  assert.match(h, /토큰 제한 없음/);
});

t('못 읽으면 헤드라인이 그 사실을 말한다', () => {
  assert.match(harnessHeadline(normalizeHarness(unavailable('x'))), /읽을 수 없|모름/);
});

t('해제 상태 헤드라인은 숫자를 앞세우지 않는다', () => {
  const h = harnessHeadline(normalizeHarness(snapshot({ enabled: { value: false, set: true, raw: 'off' } })));
  assert.match(h, /해제/);
});

// ── 결과 ──
console.log(`\n  harnessConfig: ${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach((f) => console.error(`  ✗ ${f}`)); process.exit(1); }
console.log('  ✓ 전부 통과\n');
