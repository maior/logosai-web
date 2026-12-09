/**
 * pipelineFlow 레이아웃 테스트 — 러너 부재로 node 직접 실행.
 * 실행: node utils/pipelineFlow.test.mjs
 *
 * 고정하려는 계약 (직전에 장식용 SVG 를 지운 이유를 코드로 못박는다):
 *   1. **다른 실행은 다른 그림이 된다** — 이벤트가 다르면 좌표/폭/모양이 달라진다
 *   2. 가로 폭은 실측 소요에서 나온다 (간격이 크면 반드시 더 넓다, 단조성)
 *   3. 실패는 색이 아니라 **모양**으로도 구분된다
 *   4. 모르는 이벤트 타입이 와도 깨지지 않는다 (곧 /stream/multi 이벤트가 추가된다)
 *   5. 애니메이션 타이밍(keyTimes)이 실측에서 유도되고 항상 증가한다
 *
 * 샘플은 2026-08-03 ACP `/api/pipeline/history` 실측 원문 형태를 그대로 쓴다.
 */
import assert from 'node:assert';
import { groupRuns } from './pipelineEvents.mjs';
import {
  layoutFlow, chainRunEvents, shapeForTone, truncateToWidth,
  isRecentRun, flowCaption, measureText, FLOW_GEOM,
} from './pipelineFlow.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }

const ev = (type, data, ts) => ({ type, data, timestamp: ts });

// ── 실측 A: 명시 지정 호출. 두 이벤트가 같은 밀리초에 찍힌다 (간격 0) ──
const CALC = [
  ev('query_received', { query: '1234 * 5678', agent_id: 'calculator_agent', session_id: '' }, 1785689753.804),
  ev('agent_selected', { agent_id: 'calculator_agent', confidence: 1.0, reason: '명시적 지정' }, 1785689753.804),
];

// ── 실측 B: auto-select 호출. 분류기가 1.977초 돈다 ──
const PLACE = [
  ev('query_received', { query: '서울 남산타워 근처 카페 알려줘', agent_id: '', session_id: '2E02BC98' }, 1785689889.251),
  ev('agent_selected', { agent_id: 'google_place_agent', confidence: 0.9, reason: 'Task Classifier: …' }, 1785689891.228),
];

// ── 실측 C 형태: 실패 → 공백판정 → FORGE → 핫등록 → 신규 실행 (자가복구) ──
const HEAL = [
  ev('query_received', { query: '점자로 바꿔줘', agent_id: '', session_id: '' }, 2000),
  ev('agent_selected', { agent_id: 'llm_search_agent', confidence: 0.4, reason: '유사도 낮음' }, 2001),
  ev('agent_failed', { agent_id: 'llm_search_agent', reason: 'no capability' }, 2004),
  ev('gap_detection_started', { query: '점자로 바꿔줘' }, 2004.2),
  ev('forge_generated', { name: '점자변환Agent', agent_id: 'forge_generated_ab12', code_length: 4200 }, 2019),
  ev('hot_registered', { agent_id: 'forge_generated_ab12', total_agents: 78 }, 2019.4),
  ev('forge_agent_executed', { agent_id: 'forge_generated_ab12' }, 2021),
];

// ══════════════════════════════════════════════════════════════
// 1. 다른 실행 = 다른 그림  ← 이 파일의 존재 이유
// ══════════════════════════════════════════════════════════════

t('서로 다른 실행은 서로 다른 그림이 된다 (노드 수·폭·모양이 모두 갈린다)', () => {
  const a = layoutFlow(CALC);
  const b = layoutFlow(PLACE);
  const c = layoutFlow(HEAL);

  // 노드 수
  assert.deepStrictEqual([a.nodes.length, b.nodes.length, c.nodes.length], [2, 2, 7]);
  // 전체 폭 — 같은 노드 수(A·B)여도 소요가 달라 폭이 다르다. 이게 핵심이다.
  assert.ok(b.width > a.width, `auto-select(${b.width}) 가 명시지정(${a.width}) 보다 넓어야 한다`);
  // 모양 구성
  assert.deepStrictEqual(a.nodes.map((n) => n.shape), ['circle', 'circle']);
  assert.deepStrictEqual(c.nodes.map((n) => n.shape),
    ['circle', 'circle', 'triangle', 'square', 'diamond', 'diamond', 'circle']);
});

t('같은 실행을 두 번 그리면 같은 그림이다 (렌더는 결정적이다)', () => {
  assert.deepStrictEqual(layoutFlow(HEAL), layoutFlow(HEAL));
});

// ══════════════════════════════════════════════════════════════
// 2. 가로축 = 시간
// ══════════════════════════════════════════════════════════════

t('간격이 0 뿐이면 모든 간선이 최소 폭 — 0 을 넓게 그리지 않는다', () => {
  const f = layoutFlow(CALC);
  assert.strictEqual(f.edges.length, 1);
  assert.strictEqual(f.edges[0].gapMs, 0);
  assert.strictEqual(f.edges[0].x2 - f.edges[0].x1, FLOW_GEOM.minEdge);
  assert.strictEqual(f.maxGapMs, 0);
});

t('가장 긴 간격이 최대 폭을 가져간다', () => {
  const f = layoutFlow(HEAL);
  const widest = f.edges.reduce((m, e) => (e.gapMs > m.gapMs ? e : m));
  assert.strictEqual(Math.round(widest.gapMs), 14800); // forge 생성 14.8초
  assert.strictEqual(Math.round(widest.x2 - widest.x1), FLOW_GEOM.maxEdge);
});

t('폭은 소요에 대해 단조 증가한다 (더 오래 걸린 구간이 더 좁을 수 없다)', () => {
  const f = layoutFlow(HEAL);
  const sorted = [...f.edges].sort((p, q) => p.gapMs - q.gapMs);
  for (let i = 1; i < sorted.length; i++) {
    const prevW = sorted[i - 1].x2 - sorted[i - 1].x1;
    const curW = sorted[i].x2 - sorted[i].x1;
    assert.ok(curW >= prevW - 1e-9, `${sorted[i].gapMs}ms 가 ${sorted[i - 1].gapMs}ms 보다 좁다`);
  }
});

t('간선 라벨은 실측 그대로 — 0.4ms 를 "0ms" 로 적지 않는다', () => {
  const f = layoutFlow([ev('query_received', {}, 10), ev('agent_selected', {}, 10.0004)]);
  assert.strictEqual(f.edges[0].label, '<1ms');
  assert.strictEqual(layoutFlow(CALC).edges[0].label, '0ms');
  assert.strictEqual(layoutFlow(PLACE).edges[0].label, '2.0초');
});

t('노드 x 는 왼쪽에서 오른쪽으로 단조 증가하고 여백 안에 있다', () => {
  const f = layoutFlow(HEAL);
  assert.strictEqual(f.nodes[0].x, FLOW_GEOM.padX);
  for (let i = 1; i < f.nodes.length; i++) assert.ok(f.nodes[i].x > f.nodes[i - 1].x);
  assert.strictEqual(f.width, Math.round(f.nodes[f.nodes.length - 1].x + FLOW_GEOM.padX));
});

t('시간순이 아니어도 시간순으로 정렬해 그린다', () => {
  const shuffled = [HEAL[3], HEAL[0], HEAL[2], HEAL[1]];
  const f = layoutFlow(shuffled);
  assert.deepStrictEqual(f.nodes.map((n) => n.type),
    ['query_received', 'agent_selected', 'agent_failed', 'gap_detection_started']);
});

// ══════════════════════════════════════════════════════════════
// 3. 색만으로 정보를 전달하지 않는다
// ══════════════════════════════════════════════════════════════

t('실패는 색이 아니라 모양으로도 구분된다', () => {
  assert.strictEqual(shapeForTone('crit'), 'triangle');
  assert.strictEqual(shapeForTone('forge'), 'diamond');
  assert.strictEqual(shapeForTone('warn'), 'square');
  assert.strictEqual(shapeForTone('ok'), 'circle');
});

t('모든 노드는 라벨을 가진다 (마크 단독으로 두지 않는다)', () => {
  for (const n of layoutFlow(HEAL).nodes) {
    assert.ok(n.labelShort.length > 0, `${n.type} 라벨 없음`);
    assert.ok(n.title.length > 0, `${n.type} title 없음`);
  }
});

// ══════════════════════════════════════════════════════════════
// 4. 모르는 타입에 깨지지 않는다  ← /stream/multi 이벤트가 곧 추가된다
// ══════════════════════════════════════════════════════════════

// ── 실측 D: 멀티 경로(`/stream/multi`). 2026-08-03 ACP 원문 형태 ──
const MULTI_LIVE = [
  ev('query_received', { query: '서울 날씨와 달러 환율', agent_id: '', session_id: '' }, 5000),
  ev('agent_selected', { agent_id: 'weather_agent', confidence: 1.0, reason: '…' }, 5002.6),
  ev('agent_started', { agent_id: 'weather_agent', agent_name: '날씨 에이전트', run_id: 'd3b3', purpose: '날씨 조회' }, 5002.7),
  ev('agent_completed', { agent_id: 'weather_agent', agent_name: '날씨 에이전트', success: true, duration_ms: 1585, content_length: 405, run_id: 'd3b3' }, 5006.4),
  ev('run_completed', { run_id: 'd3b3', success: true, successful_agents: ['weather_agent'], succeeded: 1, failed: 0, total_agents: 1, duration_ms: 6964 }, 5011.4),
];

t('멀티 경로 이벤트는 미해석이 아니라 이름이 붙는다', () => {
  const f = layoutFlow(MULTI_LIVE);
  assert.ok(f.nodes.every((n) => n.known), '멀티 경로 5종은 전부 해석돼야 한다');
  assert.deepStrictEqual(f.nodes.map((n) => n.label),
    ['질의 수신', '에이전트 선택', '실행 시작', '실행 완료', '요청 완료']);
});

t('완료 이벤트의 tone 은 타입이 아니라 success 값에서 나온다', () => {
  const okFlow = layoutFlow(MULTI_LIVE);
  assert.strictEqual(okFlow.nodes[3].shape, 'circle');   // 성공한 완료
  assert.strictEqual(okFlow.nodes[4].shape, 'circle');

  const badFlow = layoutFlow([
    ev('agent_completed', { agent_id: 'a', success: false, duration_ms: 10 }, 1),
    ev('run_completed', { success: false, succeeded: 0, failed: 1, total_agents: 1 }, 2),
  ]);
  // 실패한 '완료' 를 초록 원으로 그리면 실패가 묻힌다 → 삼각형
  assert.deepStrictEqual(badFlow.nodes.map((n) => n.shape), ['triangle', 'triangle']);
  assert.deepStrictEqual(badFlow.nodes.map((n) => n.tone), ['crit', 'crit']);
});

t('멀티 실행의 run 상태는 추측이 아니라 run_completed 를 읽는다', () => {
  assert.strictEqual(groupRuns(MULTI_LIVE)[0].status, 'completed');
  const failed = [...MULTI_LIVE.slice(0, 4),
    ev('run_completed', { success: false, succeeded: 0, failed: 1, total_agents: 1 }, 5011.4)];
  assert.strictEqual(groupRuns(failed)[0].status, 'failed');
  // 단일 경로(완료 이벤트 없음)는 예전대로 'routed' 까지만 주장한다
  assert.strictEqual(groupRuns(PLACE)[0].status, 'routed');
});

t('처음 보는 이벤트 타입은 중립 점선 노드 + 원본 type 라벨', () => {
  const f = layoutFlow([
    ev('query_received', { query: 'x' }, 100),
    ev('workflow_stage_started', { stage: 2 }, 101),
    ev('agent_selected', { agent_id: 'a' }, 102),
  ]);
  const unknown = f.nodes[1];
  assert.strictEqual(unknown.known, false);
  assert.strictEqual(unknown.tone, 'mute');
  assert.strictEqual(unknown.dashed, true);
  assert.strictEqual(unknown.shape, 'circle');
  assert.strictEqual(unknown.label, 'workflow_stage_started'); // 삼키지 않고 그대로 보여준다
  assert.strictEqual(f.nodes[0].known, true);
});

t('빈 입력·쓰레기 입력에도 좌표계가 성립한다', () => {
  for (const bad of [null, undefined, [], [null, 'x', 3]]) {
    const f = layoutFlow(bad);
    assert.strictEqual(f.nodes.length, 0);
    assert.strictEqual(f.sweep, null);
    assert.strictEqual(f.height, FLOW_GEOM.height);
    assert.ok(f.width > 0);
  }
});

t('이벤트 1개짜리 실행 — 구간은 0 이 아니라 모름(null), 훑기 없음', () => {
  const f = layoutFlow([ev('agent_selected', { agent_id: 'a' }, 5)]);
  assert.strictEqual(f.nodes.length, 1);
  assert.strictEqual(f.totalMs, null);
  assert.strictEqual(f.maxGapMs, null);
  assert.strictEqual(f.sweep, null);
  assert.match(flowCaption(f), /구간 측정 불가/);
});

t('timestamp 가 없어도 순서를 유지하며 그린다', () => {
  const f = layoutFlow([ev('query_received', {}, undefined), ev('agent_selected', {}, undefined)]);
  assert.strictEqual(f.nodes.length, 2);
  assert.strictEqual(f.edges[0].gapMs, 0);
});

// ══════════════════════════════════════════════════════════════
// 5. 애니메이션 타이밍은 실측에서 나온다
// ══════════════════════════════════════════════════════════════

t('sweep keyTimes 는 실측 간격을 반영하고 항상 증가한다', () => {
  const { sweep } = layoutFlow(HEAL);
  const times = sweep.keyTimes.split(';').map(Number);
  const points = sweep.keyPoints.split(';').map(Number);
  assert.strictEqual(times.length, 7);
  assert.strictEqual(times[0], 0);
  assert.strictEqual(times[times.length - 1], 1);
  for (let i = 1; i < times.length; i++) {
    assert.ok(times[i] > times[i - 1], `keyTimes 가 증가하지 않음: ${times}`);
    assert.ok(points[i] > points[i - 1], `keyPoints 가 증가하지 않음: ${points}`);
  }
  // 14.8초짜리 forge 생성 구간이 시간의 가장 큰 몫을 차지해야 한다
  const spans = times.slice(1).map((v, i) => v - times[i]);
  assert.strictEqual(spans.indexOf(Math.max(...spans)), 3);
});

t('간격이 전부 0 이면 균등 타이밍으로 떨어진다 (SMIL 이 흔들리지 않게)', () => {
  const flat = [ev('query_received', {}, 7), ev('agent_selected', {}, 7), ev('agent_failed', {}, 7)];
  const { sweep } = layoutFlow(flat);
  assert.deepStrictEqual(sweep.keyTimes.split(';').map(Number), [0, 0.5, 1]);
});

t('훑기 길이는 실제 소요에 비례하되 상·하한 안에 있다', () => {
  const fast = layoutFlow(CALC).sweep.durMs;
  const slow = layoutFlow(HEAL).sweep.durMs;
  assert.ok(slow > fast, '오래 걸린 실행이 더 천천히 훑어야 한다');
  assert.ok(fast >= 700 && slow <= 3200);
});

// ══════════════════════════════════════════════════════════════
// 6. 다단계 워크플로 — 쪼개진 ACP 호출을 하나의 흐름으로
// ══════════════════════════════════════════════════════════════

const MULTI = [
  ev('query_received', { query: '테슬라 주가 찾아서 요약', agent_id: 'internet_agent', session_id: '' }, 3000),
  ev('agent_selected', { agent_id: 'internet_agent', confidence: 1.0, reason: '명시적 지정' }, 3000.5),
  ev('query_received', { query: '[이전 단계 결과]\n주가 표', agent_id: 'summarization_agent', session_id: '' }, 3008),
  ev('agent_selected', { agent_id: 'summarization_agent', confidence: 1.0, reason: '명시적 지정' }, 3008.4),
];

t('핸드오프 후속 호출을 이어 붙여 한 흐름으로 만든다', () => {
  const runs = groupRuns(MULTI);
  assert.strictEqual(runs.length, 2);
  const { events, chained } = chainRunEvents(runs, 0);
  assert.strictEqual(chained, 1);
  assert.strictEqual(events.length, 4);
  const f = layoutFlow(events);
  assert.strictEqual(f.calls, 2);                       // ACP 호출 2회
  assert.strictEqual(f.nodes[2].isCallStart, true);     // 두 번째 호출의 시작점
  assert.strictEqual(f.nodes[2].callIndex, 2);
  assert.strictEqual(f.edges[1].crossesCall, true);     // 호출 경계를 넘는 간선
  assert.match(flowCaption(f), /ACP 호출 2회/);
});

t('핸드오프가 아닌 다음 실행은 이어 붙이지 않는다', () => {
  const runs = groupRuns([...CALC, ...PLACE]);
  const { events, chained } = chainRunEvents(runs, 0);
  assert.strictEqual(chained, 0);
  assert.strictEqual(events.length, 2);
});

t('범위 밖 인덱스에도 터지지 않는다', () => {
  assert.deepStrictEqual(chainRunEvents([], 0), { events: [], chained: 0 });
  assert.deepStrictEqual(chainRunEvents(null, 3), { events: [], chained: 0 });
});

// ══════════════════════════════════════════════════════════════
// 6-b. 병렬 레인 — **선언이 아니라 실측 겹침**에서 유도한다
// ══════════════════════════════════════════════════════════════

// 실측(2026-08-03): "서울 날씨와 달러 환율" → 두 에이전트가 겹쳐 돌고,
// 환율이 930ms 에, 날씨가 6492ms 에 끝난다.
const PARALLEL = [
  ev('query_received', { query: '서울 날씨와 달러 환율', run_id: 'p1', endpoint: '/stream/multi' }, 6000),
  ev('agent_selected', { agent_id: 'weather_agent', run_id: 'p1', order: 1, total_agents: 2, execution_mode: 'parallel' }, 6002),
  ev('agent_selected', { agent_id: 'currency_exchange_agent', run_id: 'p1', order: 2, total_agents: 2, execution_mode: 'parallel' }, 6002),
  ev('agent_started', { agent_id: 'weather_agent', agent_name: '날씨', run_id: 'p1' }, 6002.1),
  ev('agent_started', { agent_id: 'currency_exchange_agent', agent_name: '환율', run_id: 'p1' }, 6002.2),
  ev('agent_completed', { agent_id: 'currency_exchange_agent', success: true, duration_ms: 930, run_id: 'p1' }, 6008.9),
  ev('agent_completed', { agent_id: 'weather_agent', success: true, duration_ms: 6492, run_id: 'p1' }, 6014.7),
  ev('run_completed', { run_id: 'p1', success: true, succeeded: 2, failed: 0, total_agents: 2, duration_ms: 17034 }, 6019.7),
];

t('실제로 겹쳐 돈 에이전트는 레인으로 갈라진다', () => {
  const f = layoutFlow(PARALLEL);
  assert.strictEqual(f.parallel, true);
  assert.strictEqual(f.maxLane, 2);
  const byType = (tp) => f.nodes.filter((n) => n.type === tp);
  // 두 agent_started 가 서로 다른 레인
  const started = byType('agent_started');
  assert.notStrictEqual(started[0].lane, started[1].lane);
  // 완료 노드는 자기 에이전트의 레인으로 돌아간다 (인덱스 = 원본 배열 순서)
  const laneAt = (i) => f.nodes[i].lane;
  assert.strictEqual(laneAt(6), laneAt(3), '날씨: started(3)와 completed(6)가 같은 레인');
  assert.strictEqual(laneAt(5), laneAt(4), '환율: started(4)와 completed(5)가 같은 레인');
  assert.notStrictEqual(laneAt(3), laneAt(4));
  // 스파인(질의 수신·요청 완료)은 0번 레인에 남는다
  assert.strictEqual(byType('query_received')[0].lane, 0);
  assert.strictEqual(byType('run_completed')[0].lane, 0);
  // 레인이 생기면 그림이 세로로 자란다
  assert.ok(f.height > FLOW_GEOM.height);
});

t('겹치지 않았으면 execution_mode 가 parallel 이라 적혀 있어도 한 줄이다', () => {
  // 선언은 parallel 이지만 실제로는 하나가 끝난 뒤 다음이 시작한다
  const declared = [
    ev('query_received', { query: 'q', run_id: 's1' }, 100),
    ev('agent_selected', { agent_id: 'a', run_id: 's1', execution_mode: 'parallel' }, 101),
    ev('agent_started', { agent_id: 'a', run_id: 's1' }, 102),
    ev('agent_completed', { agent_id: 'a', success: true, run_id: 's1' }, 103),
    ev('agent_started', { agent_id: 'b', run_id: 's1' }, 104),
    ev('agent_completed', { agent_id: 'b', success: true, run_id: 's1' }, 105),
  ];
  const f = layoutFlow(declared);
  assert.strictEqual(f.parallel, false);
  assert.strictEqual(f.maxLane, 0);
  assert.strictEqual(f.height, FLOW_GEOM.height);
  assert.ok(f.nodes.every((n) => n.lane === 0));
});

t('훑기 경로는 레인이 갈려도 노드를 따라간다 (길이 비율 기준)', () => {
  const f = layoutFlow(PARALLEL);
  assert.ok(f.sweep.path.includes('L'), '꺾은선 경로여야 한다');
  const pts = f.sweep.keyPoints.split(';').map(Number);
  assert.strictEqual(pts.length, f.nodes.length);
  assert.strictEqual(pts[0], 0);
  assert.strictEqual(pts[pts.length - 1], 1);
  for (let i = 1; i < pts.length; i++) assert.ok(pts[i] > pts[i - 1]);
});

t('단계 경계는 stage_started 에서 나온다', () => {
  const f = layoutFlow([
    ev('query_received', { query: 'q', run_id: 'x' }, 200),
    ev('stage_started', { stage: 0, total_stages: 2, mode: 'single', agents: ['currency_exchange_agent'], run_id: 'x' }, 201),
    ev('stage_completed', { stage: 0, total_stages: 2, succeeded: 1, failed: 0, duration_ms: 3787, run_id: 'x' }, 205),
  ]);
  const s = f.nodes[1];
  assert.strictEqual(s.isStageStart, true);
  assert.strictEqual(s.stage, 0);
  assert.strictEqual(s.totalStages, 2);
  assert.strictEqual(s.mode, 'single');
  assert.strictEqual(s.detail, '단계 1/2');   // 사람은 1부터 센다
  assert.strictEqual(f.nodes[0].isStageStart, false);
});

// ══════════════════════════════════════════════════════════════
// 7. "최근 수신" — 완료를 단정하지 않는다
// ══════════════════════════════════════════════════════════════

t('최근 수신 판정은 창(window) 안에서만 참', () => {
  const now = 1_000_000;
  assert.strictEqual(isRecentRun(now / 1000 - 3, now, 15000), true);
  assert.strictEqual(isRecentRun(now / 1000 - 40, now, 15000), false);
  assert.strictEqual(isRecentRun(null, now), false);
  // 시계 오차로 미래 타임스탬프가 와도 최신으로 본다 (과거로 밀어내지 않는다)
  assert.strictEqual(isRecentRun(now / 1000 + 2, now, 15000), true);
});

// ══════════════════════════════════════════════════════════════
// 8. 라벨 자르기
// ══════════════════════════════════════════════════════════════

t('라벨 폭은 좁은 쪽 이웃에 맞춘다 — 넓은 쪽 여유로 다음 노드를 덮지 않는다', () => {
  // 앞 간격 2.6초(최대 폭) · 뒤 간격 <1ms(최소 폭) → 뒤쪽 기준으로 잘려야 한다
  const f = layoutFlow([
    ev('query_received', { query: 'q' }, 0),
    ev('agent_selected', { agent_id: 'weather_agent_with_long_name' }, 2.6),
    ev('agent_selected', { agent_id: 'currency_exchange_agent' }, 2.6004),
  ]);
  const mid = f.nodes[1];
  assert.ok(mid.slot <= FLOW_GEOM.minEdge, `slot ${mid.slot} 이 좁은 쪽(${FLOW_GEOM.minEdge})을 넘었다`);
  assert.ok(mid.detailShort.endsWith('…'), '긴 이름이 잘리지 않았다');
  assert.strictEqual(mid.detail, 'weather_agent_with_long_name'); // 원문은 title 로 보존
});

t('폭에 안 맞는 라벨은 자르고 잘랐음을 표시한다', () => {
  assert.strictEqual(truncateToWidth('짧음', 200), '짧음');
  const cut = truncateToWidth('forge_generated_2cb5b859_아주긴이름', 60);
  assert.ok(cut.endsWith('…') && cut.length < 20);
  assert.strictEqual(truncateToWidth(null, 100), '');
});

t('한글은 영문의 두 배 폭으로 센다 — 같은 글자수라도 한글이 먼저 잘린다', () => {
  assert.ok(measureText('가나다') > measureText('abc') * 1.7, '한글 3자는 영문 3자의 1.7배 이상');
  // 같은 55px 예산: 영문 8자는 들어가고 한글 6자는 못 들어간다
  assert.strictEqual(truncateToWidth('abcdefgh', 55), 'abcdefgh');
  assert.ok(truncateToWidth('가나다라마바', 55).endsWith('…'));
  // 잘린 결과는 예산을 넘지 않는다 ('…' 폭 포함)
  for (const s of ['에이전트 선택', '환율 변환 에이전트', 'currency_exchange_agent']) {
    assert.ok(measureText(truncateToWidth(s, 55)) <= 55 + 0.01, `${s} 가 예산을 넘었다`);
  }
});

t('어떤 라벨도 제 슬롯을 넘지 않는다 (겹침 재발 방지 불변식)', () => {
  // 실측 재현: 2.6초 뒤에 <1ms 로 붙은 agent_selected 두 개 + 자가복구 흐름
  const tight = layoutFlow([
    ev('query_received', { query: '아주 긴 한국어 질의문을 넣어 본다 정말로 길다' }, 0),
    ev('agent_selected', { agent_id: 'weather_agent' }, 2.6),
    ev('agent_selected', { agent_id: 'currency_exchange_agent_with_long_name' }, 2.6004),
  ]);
  for (const f of [tight, layoutFlow(HEAL), layoutFlow(PLACE)]) {
    for (const n of f.nodes) {
      // 첫 줄은 아이콘 자리를 빼고 잰다
      assert.ok(measureText(n.labelShort) <= n.slot - 16 + 0.01,
        `${n.type} 첫 줄이 슬롯 초과: ${n.labelShort}`);
      assert.ok(measureText(n.detailShort) <= n.slot + 0.01,
        `${n.type} 둘째 줄이 슬롯 초과: ${n.detailShort}`);
    }
  }
  assert.strictEqual(tight.nodes[0].detail, '아주 긴 한국어 질의문을 넣어 본다 정말로 길다'); // 원문 보존
});

t('캡션은 그림이 무엇에서 나왔는지 말한다', () => {
  const c = flowCaption(layoutFlow(HEAL));
  assert.match(c, /단계 7개/);
  assert.match(c, /관측 구간/);
  assert.match(c, /가장 긴 간격/);
  assert.strictEqual(flowCaption(null), '표시할 이벤트가 없습니다');
});

console.log(`\n${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach((f) => console.error('  ✗ ' + f)); process.exit(1); }
