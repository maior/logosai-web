/**
 * 메시지 조각(part) 시험 — 서버 이벤트 → 조각 변환(순수 함수) + 녹화 스트림 재생 + 배선.
 * 실행: node utils/parts.test.mjs
 *
 * 고정하는 계약:
 * 1. 계획·단계·질문·판정·오류 이벤트가 조각이 된다. 모르는 이벤트는 조각을 건드리지 않는다.
 * 2. 같은 에이전트가 한 단계에 둘이어도 단계 조각이 따로 선다(녹화: 날씨 ×2).
 * 3. 다시 계획하면 끝나지 못한 단계는 '버려짐'으로 남는다 — 사라지지 않는다.
 * 4. 최종 메시지에서 글·지도·차트·파일·그래프 조각이 생긴다. 메시지의 기존 칸은 그대로다.
 * 5. 녹화된 실제 스트림 4종에서 조각이 최종 메시지와 어긋나지 않는다.
 * 6. streaming.ts 가 실제로 조각을 만들어 최종 메시지에 싣는다.
 *
 * 녹화: 2026-12-09, logos_api /chat/stream, 한 번에 하나씩(동시에 보내면 다른 요청의 이벤트가 섞인다).
 */
import assert from 'node:assert';
import { readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { reduceParts, finishParts } from './parts.mjs';
import { loadProcessEvent, eventsOf, replay } from './streamReplay.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }
const here = path.dirname(fileURLToPath(import.meta.url));
const run = (events, start = []) => events.reduce((p, [type, data]) => reduceParts(p, type, data), start);
const kinds = (parts) => parts.map((p) => p.kind);
const steps = (parts) => parts.filter((p) => p.kind === 'step');

const PLAN = ['planning_complete', { data: { workflow_strategy: 'sequential', reasoning: '두 도시를 조회한 뒤 비교',
  stages: [{ stage_id: 1, execution_type: 'parallel', agents: ['weather_agent', 'weather_agent'] },
           { stage_id: 2, execution_type: 'sequential', agents: ['llm_search_agent'] }] } }];
const queued = (agent, stage, q) => ['agent_queued', { agent_id: agent, stage_id: stage, status: 'queued', data: { sub_query: q } }];
const started = (agent, stage, ms) => ['agent_start', { agent_id: agent, stage_id: stage, status: 'running', elapsed_time_ms: ms }];
const done = (agent, stage, ms, extra = {}) => ['agent_complete', { agent_id: agent, stage_id: stage, status: 'completed', elapsed_time_ms: ms, ...extra }];

// ── 1. 이벤트 → 조각 ─────────────────────────────────────────────────────────
t('계획 이벤트가 계획 조각이 된다', () => {
  const [plan] = run([PLAN]);
  assert.deepStrictEqual(plan, { kind: 'plan', strategy: 'sequential', reasoning: '두 도시를 조회한 뒤 비교',
    stages: [{ id: 1, type: 'parallel', agents: ['weather_agent', 'weather_agent'] },
             { id: 2, type: 'sequential', agents: ['llm_search_agent'] }] });
});

t('단계는 대기 → 실행 → 완료로 바뀌고 걸린 시간이 남는다', () => {
  let p = run([queued('calculator_agent', 1, '256×37')]);
  assert.deepStrictEqual(steps(p).map((s) => [s.agent, s.status, s.query]), [['calculator_agent', 'queued', '256×37']]);
  p = run([started('calculator_agent', 1, 7)], p);
  assert.strictEqual(steps(p)[0].status, 'running');
  p = run([done('calculator_agent', 1, 2747)], p);
  assert.strictEqual(steps(p)[0].status, 'done');
  assert.strictEqual(steps(p)[0].ms, 2740);
  assert.strictEqual(steps(p).length, 1);
});

t('실패한 단계는 사유와 함께 남는다', () => {
  const p = run([queued('weather_agent', 1), started('weather_agent', 1, 5),
                 ['agent_complete', { agent_id: 'weather_agent', stage_id: 1, status: 'failed', error: 'timeout', elapsed_time_ms: 905 }]]);
  assert.deepStrictEqual([steps(p)[0].status, steps(p)[0].error], ['failed', 'timeout']);
  const ok = run([queued('weather_agent', 1), started('weather_agent', 1, 5), done('weather_agent', 1, 905)]);
  assert.strictEqual(steps(ok)[0].status, 'done');          // 대조군: 오류 없는 완료는 실패가 아니다
  assert.strictEqual(steps(ok)[0].error, undefined);
});

t('질문 이벤트가 질문 조각이 되고, 답하면 답했다고 남는다', () => {
  let p = run([['interaction_required', { request_id: 'r1', type: 'select', question: '어느 지점?',
    options: [{ id: 'a', label: '강남' }], fields: [] }]]);
  assert.deepStrictEqual(p[0], { kind: 'ask', id: 'r1', answered: false,
    form: { type: 'select', question: '어느 지점?', options: [{ id: 'a', label: '강남' }], fields: [] } });
  p = run([['interaction_complete', {}]], p);
  assert.strictEqual(p[0].answered, true);
  assert.strictEqual(p.length, 1);
});

t('평가 이벤트가 판정 조각이 된다 — 통과와 미통과 모두', () => {
  const ok = run([['result_evaluation', { passed: true, score: 1.0, reason: '정확', fallback_to_full: false }]]);
  assert.deepStrictEqual(ok[0], { kind: 'verdict', passed: true, score: 1.0, reason: '정확', fallback: false });
  const no = run([['result_evaluation', { passed: false, score: 0.2, reason: '지도 없음', fallback_to_full: true }]]);
  assert.deepStrictEqual([no[0].passed, no[0].fallback], [false, true]);
});

t('오류 이벤트가 오류 조각이 된다', () => {
  assert.deepStrictEqual(run([['stream_error', { message: '연결 끊김' }]]), [{ kind: 'error', reason: '연결 끊김' }]);
  assert.deepStrictEqual(run([['error', { error: 'boom' }]]), [{ kind: 'error', reason: 'boom' }]);
});

t('모르는 이벤트·진행 이벤트는 조각을 건드리지 않는다', () => {
  const before = run([PLAN]);
  for (const type of ['log', 'memory_context', 'ml_selection', 'stage_start', 'validation_start', 'no_such_event']) {
    assert.strictEqual(reduceParts(before, type, { message: 'x' }), before);
  }
});

t('입력 배열을 고치지 않는다', () => {
  const before = run([queued('a', 1)]);
  const copy = JSON.stringify(before);
  reduceParts(before, 'agent_start', { agent_id: 'a', stage_id: 1, elapsed_time_ms: 3 });
  assert.strictEqual(JSON.stringify(before), copy);
});

// ── 2. 같은 에이전트 둘 ──────────────────────────────────────────────────────
t('같은 에이전트가 한 단계에 둘이면 단계 조각도 둘이고 하나씩 끝난다', () => {
  let p = run([queued('weather_agent', 1, '서울'), started('weather_agent', 1, 7),
               queued('weather_agent', 1, '부산'), started('weather_agent', 1, 8)]);
  assert.deepStrictEqual(steps(p).map((s) => [s.query, s.status]), [['서울', 'running'], ['부산', 'running']]);
  p = run([done('weather_agent', 1, 2747)], p);
  assert.deepStrictEqual(steps(p).map((s) => s.status), ['done', 'running']);
  p = run([done('weather_agent', 1, 5150)], p);
  assert.deepStrictEqual(steps(p).map((s) => s.status), ['done', 'done']);
});

// ── 3. 다시 계획 ─────────────────────────────────────────────────────────────
t('다시 계획하면 끝나지 못한 단계는 버려짐으로 남고, 끝난 단계는 그대로다', () => {
  let p = run([PLAN, queued('a', 1), started('a', 1, 1), done('a', 1, 10), queued('b', 2), started('b', 2, 11)]);
  p = run([['planning_complete', { data: { workflow_strategy: 'single', stages: [{ stage_id: 1, execution_type: 'sequential', agents: ['c'] }] } }]], p);
  assert.deepStrictEqual(steps(p).map((s) => [s.agent, s.status]), [['a', 'done'], ['b', 'abandoned']]);
  assert.strictEqual(p.filter((x) => x.kind === 'plan').length, 1);
  assert.deepStrictEqual(p.find((x) => x.kind === 'plan').stages, [{ id: 1, type: 'sequential', agents: ['c'] }]);
});

// ── 4. 최종 메시지 ───────────────────────────────────────────────────────────
t('최종 메시지에서 글·지도·차트·파일·그래프 조각이 생긴다', () => {
  const p = finishParts(run([PLAN]), { content: '답', mapData: { markers: [1] }, chartHtml: '<html>',
    artifacts: [{ filename: 'a.pptx' }, { name: 'b.xlsx' }], knowledgeGraph: { nodes: [1], edges: [] } });
  assert.deepStrictEqual(kinds(p), ['plan', 'text', 'artifact', 'artifact', 'artifact', 'artifact', 'artifact']);
  assert.deepStrictEqual(p.filter((x) => x.kind === 'artifact').map((x) => [x.type, x.name]),
    [['map', undefined], ['chart', undefined], ['file', 'a.pptx'], ['file', 'b.xlsx'], ['graph', undefined]]);
  assert.strictEqual(p.find((x) => x.kind === 'text').text, '답');
});

t('아무것도 없는 최종 메시지는 글 조각만 만든다', () => {
  assert.deepStrictEqual(finishParts([], { content: '답' }), [{ kind: 'text', text: '답' }]);
  assert.deepStrictEqual(finishParts([], { content: '답', artifacts: [], knowledgeGraph: { nodes: [], edges: [] } }),
    [{ kind: 'text', text: '답' }]);
});

t('판정 이벤트가 없었으면 최종 메시지의 평가로 판정 조각을 만들고, 있었으면 겹치지 않는다', () => {
  const meta = { metadata: { result_evaluation: { passed: false, score: 0.1, reason: '틀림', fallback_to_full: true } } };
  const fromMeta = finishParts([], { content: '답', ...meta });
  assert.deepStrictEqual(fromMeta.find((x) => x.kind === 'verdict'), { kind: 'verdict', passed: false, score: 0.1, reason: '틀림', fallback: true });
  const had = finishParts(run([['result_evaluation', { passed: true, score: 1, reason: 'ok' }]]), { content: '답', ...meta });
  assert.strictEqual(had.filter((x) => x.kind === 'verdict').length, 1);
  assert.strictEqual(had.find((x) => x.kind === 'verdict').passed, true);
  assert.strictEqual(finishParts([], { content: '답' }).some((x) => x.kind === 'verdict'), false);   // 평가가 없으면 판정도 없다
});

// ── 5. 녹화 스트림 ───────────────────────────────────────────────────────────
const processEvent = await loadProcessEvent(path.join(here, '..'), here);
for (const f of readdirSync(here)) if (/^streaming\.\d+\.\d+\.mjs$/.test(f)) unlinkSync(path.join(here, f));
const recorded = Object.fromEntries(['single', 'multi', 'map', 'chart'].map((name) => {
  const events = eventsOf(path.join(here, 'fixtures/sse', `${name}.sse`));
  return [name, { events, ...replay(processEvent, events) }];
}));

t('녹화 4종: 최종 메시지에 조각이 실리고 글 조각이 본문과 같다', () => {
  for (const [name, r] of Object.entries(recorded)) {
    assert.ok(Array.isArray(r.final.parts), `${name}: parts 없음`);
    const text = r.final.parts.filter((p) => p.kind === 'text');
    assert.strictEqual(text.length, 1, `${name}: 글 조각 ${text.length}개`);
    assert.strictEqual(text[0].text, r.final.content, `${name}: 글이 본문과 다름`);
  }
});

t('녹화 4종: 끝난 단계 수가 서버의 완료 이벤트 수와 같고 실행 중으로 남은 단계가 없다', () => {
  for (const [name, r] of Object.entries(recorded)) {
    const completed = r.events.filter(([type]) => type === 'agent_complete').length;
    const st = steps(r.final.parts);
    assert.strictEqual(st.filter((s) => s.status === 'done').length, completed, `${name}`);
    assert.deepStrictEqual(st.filter((s) => s.status === 'running' || s.status === 'queued'), [], `${name}`);
    assert.ok(st.every((s) => s.status !== 'done' || typeof s.ms === 'number'), `${name}: 걸린 시간 없음`);
  }
});

t('녹화 4종: 계획 조각의 에이전트가 실제로 돈 단계와 같다', () => {
  for (const [name, r] of Object.entries(recorded)) {
    const plan = r.final.parts.find((p) => p.kind === 'plan');
    assert.ok(plan, `${name}: 계획 조각 없음`);
    const ran = steps(r.final.parts).filter((s) => s.status === 'done').map((s) => s.agent).sort();
    assert.deepStrictEqual(plan.stages.flatMap((s) => s.agents).sort(), ran, `${name}`);
  }
});

t('녹화: 판정이 서버 평가와 같다 — 통과 3종, 미통과 1종(지도)', () => {
  const verdict = (name) => recorded[name].final.parts.filter((p) => p.kind === 'verdict');
  for (const name of ['single', 'multi', 'map', 'chart']) assert.strictEqual(verdict(name).length, 1, name);
  assert.deepStrictEqual(['single', 'multi', 'map', 'chart'].map((n) => verdict(n)[0].passed), [true, true, false, true]);
  assert.ok(verdict('map')[0].reason.length > 0);
});

t('녹화: 지도·차트 산출물 조각이 그 칸이 있는 메시지에만 있다', () => {
  const types = (name) => recorded[name].final.parts.filter((p) => p.kind === 'artifact').map((p) => p.type);
  assert.ok(types('map').includes('map') && !!recorded.map.final.mapData);
  assert.ok(types('chart').includes('chart') && !!recorded.chart.final.chartHtml);
  assert.ok(!types('single').includes('map') && !types('single').includes('chart'));
  assert.ok(!types('multi').includes('map') && !types('multi').includes('chart'));
});

t('녹화: 날씨 비교는 같은 에이전트 단계 둘과 종합 단계 하나다', () => {
  assert.deepStrictEqual(steps(recorded.multi.final.parts).map((s) => [s.agent, s.stage, s.status]),
    [['weather_agent', 1, 'done'], ['weather_agent', 1, 'done'], ['llm_search_agent', 2, 'done']]);
});

// ── 6. 배선 ──────────────────────────────────────────────────────────────────
t('useChat 이 조각을 화면 메시지로 옮긴다 — 최종 메시지 두 경로 모두', () => {
  const src = readFileSync(path.join(here, '../hooks/useChat.ts'), 'utf8');
  assert.strictEqual((src.match(/parts:\s*(message|result)\.parts/g) || []).length, 2);
  assert.ok(/parts\?:\s*Part\[\]/.test(src));
});

if (fail.length) { console.error(`parts: ${pass} 통과, ${fail.length} 실패`); for (const f of fail) console.error('  ✗ ' + f); process.exit(1); }
console.log(`parts: ${pass} 통과`);
