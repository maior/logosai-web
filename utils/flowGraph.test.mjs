// node utils/flowGraph.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { flowLayout, matchGraphNodes, plainLine } from './flowGraph.mjs';
import { eventsOf, loadProcessEvent, replay } from './streamReplay.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let pass = 0, fail = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const here = dirname(fileURLToPath(import.meta.url));
const step = (agent, stage, status = 'done', ms = 1000, extra = {}) => ({ kind: 'step', agent, stage, status, ms, ...extra });

test('열: 질문 → 단계들 → 답, 같은 단계는 한 열에 위아래로', () => {
  const f = flowLayout({ query: '비교해줘', parts: [step('w', 1), step('w', 1), step('s', 2)], answer: '답' });
  assert.deepEqual(f.columns.map((c) => c.kind), ['query', 'stage', 'stage', 'answer']);
  assert.deepEqual(f.columns.map((c) => c.boxes.length), [1, 2, 1, 1]);
  assert.equal(f.columns[1].parallel, true);
  assert.equal(f.columns[2].parallel, false);
  const [a, b] = f.columns[1].boxes;
  assert.equal(a.x, b.x); assert.ok(b.y >= a.y + a.h);
});
test('열은 왼쪽에서 오른쪽으로 겹치지 않고, 모든 상자가 그림 안에 있다', () => {
  const f = flowLayout({ query: 'q', parts: [step('a', 1), step('b', 1), step('c', 1), step('d', 2)], answer: 'x' });
  for (let i = 1; i < f.columns.length; i++) assert.ok(f.columns[i].x >= f.columns[i - 1].x + f.columns[i - 1].w);
  for (const b of f.boxes) { assert.ok(b.x >= 0 && b.y >= 0); assert.ok(b.x + b.w <= f.width); assert.ok(b.y + b.h <= f.height); }
});
test('한 열에 하나뿐인 상자는 세로 가운데에 온다', () => {
  const f = flowLayout({ query: 'q', parts: [step('a', 1), step('b', 1), step('c', 2)], answer: 'x' });
  const q = f.columns[0].boxes[0], pair = f.columns[1].boxes;
  const mid = (pair[0].y + pair[1].y + pair[1].h) / 2;
  assert.ok(Math.abs(q.y + q.h / 2 - mid) < 1);
});
test('선: 이웃한 열의 모든 상자를 잇는다 (2×1 은 두 줄)', () => {
  const f = flowLayout({ query: 'q', parts: [step('a', 1), step('b', 1), step('c', 2)], answer: 'x' });
  assert.equal(f.edges.length, 2 + 2 + 1);
  const ids = new Set(f.boxes.map((b) => b.id));
  for (const e of f.edges) { assert.ok(ids.has(e.from) && ids.has(e.to)); assert.ok(e.d.startsWith('M')); }
});
test('버려진 단계는 그리지 않고 개수만 알린다. 실패는 사유와 함께 남는다', () => {
  const f = flowLayout({ query: 'q', parts: [step('old', 1, 'abandoned'), step('a', 1, 'failed', 300, { error: '시간 초과' })], answer: '' });
  assert.equal(f.abandoned, 1);
  const boxes = f.boxes.filter((b) => b.kind === 'step');
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].status, 'failed'); assert.equal(boxes[0].error, '시간 초과');
});
test('단계가 없으면 그리지 않는다', () => {
  assert.equal(flowLayout({ query: 'q', parts: [], answer: 'x' }), null);
  assert.equal(flowLayout({ query: 'q', parts: [{ kind: 'text', text: 'x' }], answer: 'x' }), null);
});
test('단계 번호가 없는 기록(예전 대화)은 한 줄로 세운다', () => {
  const f = flowLayout({ query: 'q', parts: [step('a', undefined, 'done', null), step('b', undefined, 'done', null)], answer: 'x' });
  assert.deepEqual(f.columns.map((c) => c.boxes.length), [1, 1, 1, 1]);
  assert.equal(f.columns[1].boxes[0].ms, null);
});
test('답 상자는 판정을 싣는다', () => {
  const parts = [step('a', 1), { kind: 'verdict', passed: false, score: 0.2, reason: '틀림' }];
  const f = flowLayout({ query: 'q', parts, answer: '답' });
  const ans = f.boxes.find((b) => b.kind === 'answer');
  assert.equal(ans.verdict, 'failed'); assert.equal(ans.score, 0.2);
  assert.equal(flowLayout({ query: 'q', parts: [step('a', 1)], answer: '답' }).boxes.find((b) => b.kind === 'answer').verdict, null);
  // 평가를 건너뛴 답(차트 등)은 통과도 미통과도 아니다
  const skipped = flowLayout({ query: 'q', parts: [step('a', 1), { kind: 'verdict', passed: true, skipped: true }], answer: '답' });
  assert.equal(skipped.boxes.find((b) => b.kind === 'answer').verdict, null);
});
test('한 줄 글: 마크다운 표시를 떼고 길면 줄인다', () => {
  assert.equal(plainLine('## 오늘 **날씨**\n\n- 서울 5도', 40), '오늘 날씨 서울 5도');
  assert.equal(plainLine('가'.repeat(50), 10), '가'.repeat(10) + '…');
  assert.equal(plainLine(undefined, 10), '');
});
test('그래프 점 짝짓기: 같은 에이전트가 두 번 나오면 순서대로 짝짓는다', () => {
  const kg = { nodes: [
    { id: 'q', type: 'task' }, { id: 'n0', type: 'agent', properties: { agent_id: 'w', order: 1 } },
    { id: 'n1', type: 'agent', properties: { agent_id: 'w', order: 2 } }, { id: 'n2', type: 'agent', properties: { agent_id: 's', order: 3 } },
  ] };
  const f = flowLayout({ query: 'q', parts: [step('w', 1), step('w', 1), step('s', 2)], answer: 'x' });
  const m = matchGraphNodes(f, kg);
  const stepIds = f.boxes.filter((b) => b.kind === 'step').map((b) => b.id);
  assert.deepEqual(stepIds.map((id) => m.toNode[id]), ['n0', 'n1', 'n2']);
  assert.equal(m.toBox.n1, stepIds[1]);
  assert.equal(m.toBox.q, f.boxes.find((b) => b.kind === 'query').id);
});
test('그래프 점 짝짓기: 그래프에 없는 에이전트는 짝이 없다 (지어내지 않는다)', () => {
  const f = flowLayout({ query: 'q', parts: [step('ghost', 1)], answer: 'x' });
  const m = matchGraphNodes(f, { nodes: [{ id: 'n0', type: 'agent', properties: { agent_id: 'other' } }] });
  assert.equal(m.toNode[f.boxes.find((b) => b.kind === 'step').id], undefined);
  assert.deepEqual(matchGraphNodes(f, null), { toNode: {}, toBox: {} });
});
test('녹화 재생: 날씨 비교는 2+1 단계이고 그래프의 에이전트 점 셋과 모두 짝지어진다', async () => {
  const processEvent = await loadProcessEvent(join(here, '..'), here);
  const events = eventsOf(join(here, 'fixtures/sse/multi.sse'));
  const msg = replay(processEvent, events).final;
  const f = flowLayout({ query: '서울과 부산의 오늘 날씨를 비교해줘', parts: msg.parts, answer: msg.content });
  assert.deepEqual(f.columns.map((c) => c.boxes.length), [1, 2, 1, 1]);
  const m = matchGraphNodes(f, msg.knowledgeGraph);
  const stepBoxes = f.boxes.filter((b) => b.kind === 'step');
  assert.equal(stepBoxes.length, 3);
  assert.equal(new Set(stepBoxes.map((b) => m.toNode[b.id])).size, 3);
  assert.ok(stepBoxes.every((b) => m.toNode[b.id]));
  assert.equal(f.boxes.find((b) => b.kind === 'answer').verdict, 'passed');
});
test('배선: 그래프 창이 기존 그래프를 그대로 두고 아래에 실행 흐름을 그린다', () => {
  const popup = readFileSync(join(here, '../components/KnowledgeGraphPopup.tsx'), 'utf8');
  assert.ok(popup.includes('<KnowledgeGraphViewer'));
  assert.ok(popup.includes('<FlowGraph'));
  assert.ok(popup.indexOf('<KnowledgeGraphViewer') < popup.indexOf('<FlowGraph'));
  const chat = readFileSync(join(here, '../components/ChatView.tsx'), 'utf8');
  assert.ok(/<KnowledgeGraphPopup[\s\S]{0,200}flow=/.test(chat));
  const flow = readFileSync(join(here, '../components/run/FlowGraph.tsx'), 'utf8');
  assert.ok(flow.includes('flowLayout(') && flow.includes('matchGraphNodes('));
});

for (const [name, fn] of tests) { try { await fn(); pass++; } catch (e) { fail++; console.log(`✗ ${name}\n  ${e.message}`); } }
console.log(`flowGraph: ${pass} 통과${fail ? `, ${fail} 실패` : ''}`);
process.exit(fail ? 1 : 0);
