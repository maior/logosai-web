/**
 * pipelineEvents 순수 헬퍼 테스트 — 러너 부재로 node 직접 실행.
 * 실행: node utils/pipelineEvents.test.mjs
 *
 * 고정하려는 계약 (전부 ACP 실측 데이터에서 유도):
 *   - session_id 가 "" 인 실데이터에서도 실행 경계가 잡힌다 (query_received 기준)
 *   - ACP 는 완료 이벤트가 없다 → 'routed' 까지만 주장, '성공' 이라 쓰지 않는다
 *   - 이벤트 1개짜리 run 의 소요는 0초가 아니라 '—' (모름)
 *   - 다단계 워크플로의 후속 ACP 호출은 handoff 로 식별된다
 */
import assert from 'node:assert';
import {
  groupRuns, runStatus, describeEvent, summarizeRuns,
  formatDuration, relativeTime, connectionSummary, metaFor,
  isHandoffQuery, looksTruncated, RUN_STATUS_META, mergeEvents,
} from './pipelineEvents.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }

const ev = (type, data, ts) => ({ type, data, timestamp: ts });

// ── 실측 샘플 (ACP /api/pipeline/history 원문 형태, session_id 는 실제로 "") ──
const REAL = [
  ev('query_received', { query: '1234 곱하기 5678', agent_id: 'calculator_agent', session_id: '' }, 1000),
  ev('agent_selected', { agent_id: 'calculator_agent', confidence: 1.0, reason: '명시적 지정' }, 1000.4),
  ev('query_received', { query: '오늘의 환율 정보', agent_id: 'currency_exchange_agent', session_id: '' }, 1010),
  ev('agent_selected', { agent_id: 'currency_exchange_agent', confidence: 1.0, reason: '명시적 지정' }, 1012),
  ev('query_received', { query: '[이전 단계 결과]\n# 💱 환율 변환 결과', agent_id: 'summarization_agent', session_id: '' }, 1020),
  ev('agent_selected', { agent_id: 'summarization_agent', confidence: 1.0, reason: '명시적 지정' }, 1021),
];

// ══ groupRuns ══
t('session_id 가 전부 "" 여도 query_received 로 실행 경계가 잡힌다', () => {
  const runs = groupRuns(REAL);
  assert.strictEqual(runs.length, 3);
  assert.deepStrictEqual(runs.map((r) => r.agents[0]),
    ['calculator_agent', 'currency_exchange_agent', 'summarization_agent']);
});

t('시간 오름차순으로 반환 (입력이 뒤섞여도)', () => {
  const runs = groupRuns([...REAL].reverse());
  assert.deepStrictEqual(runs.map((r) => r.startedAt), [1000, 1010, 1020]);
});

t('핸드오프 후속 ACP 호출은 handoff=true', () => {
  const runs = groupRuns(REAL);
  assert.deepStrictEqual(runs.map((r) => r.handoff), [false, false, true]);
});

t('앞이 잘린 이력(이벤트가 query_received 없이 시작) → orphan run', () => {
  const runs = groupRuns([
    ev('agent_selected', { agent_id: 'a' }, 10),
    ev('query_received', { query: 'q', session_id: '' }, 20),
    ev('agent_selected', { agent_id: 'b' }, 21),
  ]);
  assert.strictEqual(runs.length, 2);
  assert.strictEqual(runs[0].orphan, true);
  assert.strictEqual(runs[0].query, null);
  assert.strictEqual(runs[1].orphan, false);
});

/**
 * 2026-08-03 계약 변경 (acp_server 27c0e57):
 *   경계는 `run_id`(요청 단위)다. `session_id`/`chat_session_id` 는 **채팅 세션**이라
 *   여러 턴이 같은 값을 쓴다 — 그걸로 묶으면 대화 전체가 한 실행으로 뭉개진다.
 */
t('run_id 로 묶는다 — 동시 요청이 섞여 들어와도 분리된다 (경계 규칙 a)', () => {
  const runs = groupRuns([
    ev('query_received', { query: 'q1', run_id: 'r-1', chat_session_id: 'chat-A' }, 10),
    ev('query_received', { query: 'q2', run_id: 'r-2', chat_session_id: 'chat-A' }, 11),
    ev('agent_started', { agent_id: 'a1', run_id: 'r-1' }, 12),
    ev('run_completed', { run_id: 'r-2', success: true, succeeded: 1, failed: 0, total_agents: 1 }, 13),
  ]);
  assert.strictEqual(runs.length, 2);
  assert.deepStrictEqual(runs[0].events.map((e) => e.type), ['query_received', 'agent_started']);
  assert.deepStrictEqual(runs[1].events.map((e) => e.type), ['query_received', 'run_completed']);
  assert.deepStrictEqual(runs.map((r) => r.runId), ['r-1', 'r-2']);
});

t('같은 대화(chat_session_id)의 다른 턴은 하나로 뭉개지지 않는다', () => {
  const runs = groupRuns([
    ev('query_received', { query: '턴1', run_id: 'r-1', chat_session_id: 'chat-A' }, 10),
    ev('agent_selected', { agent_id: 'a1', run_id: 'r-1' }, 11),
    ev('query_received', { query: '턴2', run_id: 'r-2', chat_session_id: 'chat-A' }, 60),
    ev('agent_selected', { agent_id: 'a2', run_id: 'r-2' }, 61),
  ]);
  assert.strictEqual(runs.length, 2);
  assert.deepStrictEqual(runs.map((r) => r.sessionId), ['chat-A', 'chat-A']);
});

t('질의 수신에 run_id 가 없고 실행 이벤트에만 있어도 쪼개지지 않는다', () => {
  const runs = groupRuns([
    ev('query_received', { query: 'q', session_id: '' }, 10),
    ev('agent_started', { agent_id: 'a', run_id: 'late-1' }, 11),
    ev('run_completed', { run_id: 'late-1', success: true, succeeded: 1, failed: 0, total_agents: 1 }, 12),
  ]);
  assert.strictEqual(runs.length, 1);
  assert.strictEqual(runs[0].runId, 'late-1');
  assert.strictEqual(runs[0].status, 'completed');
});

t('빈 입력/비배열 → 빈 배열', () => {
  assert.deepStrictEqual(groupRuns([]), []);
  assert.deepStrictEqual(groupRuns(null), []);
  assert.deepStrictEqual(groupRuns(undefined), []);
});

t('에이전트 목록은 등장 순서 유지 + 중복 제거', () => {
  const [run] = groupRuns([
    ev('query_received', { query: 'q', agent_id: 'x', session_id: '' }, 1),
    ev('agent_failed', { agent_id: 'x', reason: 'boom' }, 2),
    ev('forge_agent_executed', { agent_id: 'y' }, 3),
  ]);
  assert.deepStrictEqual(run.agents, ['x', 'y']);
});

// ══ 상태 판정 ══
t("완료 이벤트가 없으므로 '성공'이 아니라 'routed' 로 멈춘다", () => {
  assert.strictEqual(runStatus(['query_received', 'agent_selected']), 'routed');
  assert.ok(!/성공/.test(RUN_STATUS_META.routed.label));
  assert.match(RUN_STATUS_META.routed.hint, /알 수 없다/);
});

t('실패 후 복구 기록 있으면 healed', () => {
  assert.strictEqual(runStatus(['agent_failed', 'forge_generated', 'hot_registered']), 'healed');
  assert.strictEqual(runStatus(['agent_failed', 'forge_agent_executed']), 'healed');
});

t('실패만 있으면 failed', () => {
  assert.strictEqual(runStatus(['query_received', 'agent_selected', 'agent_failed']), 'failed');
});

t('선택 기록조차 없으면 partial', () => {
  assert.strictEqual(runStatus(['query_received']), 'partial');
});

// ══ describeEvent ══
t('agent_selected — 확신도·근거를 필드로 분리', () => {
  const d = describeEvent(ev('agent_selected', { agent_id: 'calculator_agent', confidence: 0.8, reason: '분류기 판정' }, 1));
  assert.strictEqual(d.headline, 'calculator_agent');
  assert.deepStrictEqual(d.details, [
    { label: '확신도', value: '0.80' },
    { label: '근거', value: '분류기 판정' },
  ]);
});

t('핸드오프 query 는 이전 결과 덤프를 헤드라인에 쏟지 않는다', () => {
  const d = describeEvent(ev('query_received', { query: '[이전 단계 결과]\n# 표\n|a|b|', session_id: '' }, 1));
  assert.strictEqual(d.headline, '이전 단계 결과를 이어받음');
});

t('모르는 타입도 삼키지 않고 원본 type 과 필드를 노출', () => {
  const d = describeEvent(ev('brand_new_event', { foo: 1, bar: 'x' }, 1));
  assert.strictEqual(d.label, 'brand_new_event');
  assert.strictEqual(d.tone, 'mute');
  assert.deepStrictEqual(d.details, [{ label: 'foo', value: '1' }, { label: 'bar', value: 'x' }]);
});

t('사유 미기록도 빈칸으로 두지 않는다', () => {
  const d = describeEvent(ev('agent_failed', { agent_id: 'x' }, 1));
  assert.deepStrictEqual(d.details, [{ label: '사유', value: '(사유 미기록)' }]);
});

t('metaFor — 알려진 타입은 한국어 라벨', () => {
  assert.strictEqual(metaFor('forge_generated').label, 'FORGE 생성');
});

// ══ 소요 시간 ══
t('이벤트 1개짜리 run 은 0초가 아니라 모름(null)', () => {
  const [run] = groupRuns([ev('query_received', { query: 'q', session_id: '' }, 5)]);
  assert.strictEqual(run.observedMs, null);
  assert.strictEqual(formatDuration(run.observedMs), '—');
});

t('구간은 첫 이벤트~마지막 이벤트', () => {
  const runs = groupRuns(REAL);
  assert.strictEqual(Math.round(runs[0].observedMs), 400);
  assert.strictEqual(Math.round(runs[1].observedMs), 2000);
});

t('formatDuration 경계', () => {
  assert.strictEqual(formatDuration(400), '400ms');
  assert.strictEqual(formatDuration(1500), '1.5초');
  assert.strictEqual(formatDuration(65000), '1분 5초');
  assert.strictEqual(formatDuration(120000), '2분');
  assert.strictEqual(formatDuration(null), '—');
  assert.strictEqual(formatDuration(-1), '—');
});

// ══ 요약 ══
t('summarizeRuns — 실제로 센 것만', () => {
  const s = summarizeRuns(groupRuns(REAL));
  assert.strictEqual(s.total, 3);
  assert.strictEqual(s.failed, 0);
  assert.strictEqual(s.healed, 0);
  assert.strictEqual(s.handoff, 1);
  assert.strictEqual(s.lastAt, 1021);
  assert.strictEqual(Math.round(s.medianMs), 1000); // 400, 1000, 2000 의 중앙값
});

t('summarizeRuns — 빈 입력에서 lastAt/medianMs 는 null', () => {
  const s = summarizeRuns([]);
  assert.strictEqual(s.total, 0);
  assert.strictEqual(s.lastAt, null);
  assert.strictEqual(s.medianMs, null);
});

// ══ 시간 표기 ══
t('relativeTime', () => {
  const now = 1_000_000_000_000;
  assert.strictEqual(relativeTime(now / 1000, now), '방금');
  assert.strictEqual(relativeTime(now / 1000 - 30, now), '30초 전');
  assert.strictEqual(relativeTime(now / 1000 - 300, now), '5분 전');
  assert.strictEqual(relativeTime(now / 1000 - 7200, now), '2시간 전');
  assert.strictEqual(relativeTime(now / 1000 - 172800, now), '2일 전');
  assert.strictEqual(relativeTime(null, now), '');
});

// ══ 연결 상태 ══
t('connectionSummary — 끊김은 crit, 재연결은 warn', () => {
  const now = 1_000_000_000_000;
  assert.strictEqual(connectionSummary({ phase: 'offline', nowMs: now }).tone, 'crit');
  assert.strictEqual(connectionSummary({ phase: 'reconnecting', nowMs: now }).tone, 'warn');
  assert.strictEqual(connectionSummary({ phase: 'live', nowMs: now }).tone, 'ok');
});

t('connectionSummary — 마지막 수신 시각과 재시도 횟수를 항상 곁들인다', () => {
  const now = 1_000_000_000_000;
  const s = connectionSummary({ phase: 'reconnecting', lastEventAt: now / 1000 - 120, retries: 3, nowMs: now });
  assert.strictEqual(s.detail, '마지막 수신 2분 전 · 재시도 3회');
});

t('connectionSummary — 폴링 대체는 초록이 아니라 경고 + 이유를 밝힌다', () => {
  const s = connectionSummary({ phase: 'polling', pollMs: 4000, nowMs: 1_000_000_000_000 });
  assert.strictEqual(s.tone, 'warn');
  assert.strictEqual(s.label, '주기 조회로 대체');
  assert.match(s.detail, /SSE 불가 — 4초마다 이력 조회/);
});

t('connectionSummary — 연결됐지만 수신 0건이면 그렇게 말한다', () => {
  const s = connectionSummary({ phase: 'live', lastEventAt: null, nowMs: 1_000_000_000_000 });
  assert.strictEqual(s.detail, '수신한 이벤트 없음');
});

// ══ 보조 ══
t('isHandoffQuery / looksTruncated', () => {
  assert.strictEqual(isHandoffQuery('[이전 단계 결과]\nx'), true);
  assert.strictEqual(isHandoffQuery('보통 질의'), false);
  assert.strictEqual(looksTruncated('a'.repeat(200)), true);
  assert.strictEqual(looksTruncated('a'.repeat(199)), false);
});

// ══ 재연결 시 이력 병합 ══
t('mergeEvents — 재조회한 이력과 겹쳐도 중복이 생기지 않는다', () => {
  const merged = mergeEvents(REAL.slice(0, 4), REAL);
  assert.strictEqual(merged.length, REAL.length);
});

t('mergeEvents — 끊긴 동안 놓친 이벤트가 시간순 제자리에 들어간다', () => {
  const missed = ev('agent_failed', { agent_id: 'calculator_agent', reason: 'x' }, 1005);
  const merged = mergeEvents([REAL[0], REAL[1]], [missed, REAL[2]]);
  assert.deepStrictEqual(merged.map((e) => e.timestamp), [1000, 1000.4, 1005, 1010]);
});

t('mergeEvents — 상한을 넘으면 오래된 것부터 버린다', () => {
  const many = Array.from({ length: 10 }, (_, i) => ev('query_received', { query: `q${i}` }, i));
  const merged = mergeEvents([], many, 4);
  assert.deepStrictEqual(merged.map((e) => e.timestamp), [6, 7, 8, 9]);
});

t('mergeEvents — 쓰레기 입력은 걸러낸다', () => {
  assert.deepStrictEqual(mergeEvents(null, [null, 'x', undefined]), []);
});

console.log(`\n${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach((f) => console.error('  ✗ ' + f)); process.exit(1); }
