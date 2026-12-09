// node utils/graphStats.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { graphStats, typeLabel } from './graphStats.mjs';

let pass = 0, fail = 0;
const test = (name, fn) => { try { fn(); pass++; } catch (e) { fail++; console.log(`✗ ${name}\n  ${e.message}`); } };
const kg = {
  nodes: [
    { id: 'q', type: 'task', label: '날씨 비교' }, { id: 'w', type: 'workflow', label: 'Workflow' },
    { id: 'a0', type: 'agent', label: 'weather_agent' }, { id: 'a1', type: 'agent', label: 'weather_agent' }, { id: 'a2', type: 'agent', label: 'llm_search_agent' },
    { id: 'r0', type: 'result', label: '\n# busan 현재 날씨' }, { id: 'd', type: 'domain', label: '날씨 정보' }, { id: 'lonely', type: 'mystery_kind', label: '혼자' },
  ],
  edges: [
    { source: 'q', target: 'w', type: 'TRIGGERS' }, { source: 'w', target: 'a0', type: 'EXECUTES' }, { source: 'a0', target: 'r0', type: 'PRODUCES' },
    { source: 'a0', target: 'a1', type: 'THEN' }, { source: 'a1', target: 'a2', type: 'THEN' }, { source: 'a0', target: 'd', type: 'BELONGS_TO' },
  ],
};
const step = (agent, stage, ms, status = 'done') => ({ kind: 'step', agent, stage, ms, status });

test('종류별 개수: 많은 것부터, 몫의 합은 1, 이름은 한국어로', () => {
  const s = graphStats(kg);
  assert.deepEqual(s.nodeTypes[0], { type: 'agent', label: '에이전트', count: 3, share: 3 / 8 });
  assert.ok(Math.abs(s.nodeTypes.reduce((a, t) => a + t.share, 0) - 1) < 1e-9);
  assert.equal(s.edgeTypes[0].type, 'THEN'); assert.equal(s.edgeTypes[0].count, 2); assert.equal(s.edgeTypes[0].label, '다음 단계');
  assert.equal(s.nodes, 8); assert.equal(s.edges, 6);
});
test('모르는 종류는 지어내지 않고 원래 이름 그대로', () => {
  assert.equal(typeLabel('mystery_kind'), 'mystery_kind');
  assert.equal(typeLabel('agent'), '에이전트');
  assert.equal(typeLabel('BELONGS_TO'), '분야 소속');
});
test('연결 많은 노드: 들어오고 나가는 선을 세고, 많은 것부터 다섯까지', () => {
  const s = graphStats(kg);
  assert.deepEqual([s.hubs[0].id, s.hubs[0].degree, s.hubs[0].in, s.hubs[0].out], ['a0', 4, 1, 3]);
  assert.ok(s.hubs.length <= 5);
  assert.ok(s.hubs.every((h, i) => i === 0 || h.degree <= s.hubs[i - 1].degree));
  assert.equal(s.hubs.find((h) => h.id === 'r0')?.label ?? '# busan 현재 날씨', '# busan 현재 날씨');
});
test('떨어진 노드와 끊긴 선을 센다', () => {
  const s = graphStats({ nodes: kg.nodes, edges: [...kg.edges, { source: 'a2', target: 'ghost', type: 'X' }] });
  assert.equal(s.isolated, 1);
  assert.equal(s.dangling, 1);
  assert.equal(graphStats(kg).dangling, 0);
});
test('실행: 에이전트별 시간은 실행 기록에서, 가장 오래 걸린 것 대비 몫', () => {
  const s = graphStats(kg, { parts: [step('weather_agent', 1, 2680), step('weather_agent', 1, 3870), step('llm_search_agent', 2, 2400)], metadata: { elapsed_time_ms: 6250 } });
  assert.equal(s.run.steps.length, 3);
  assert.equal(s.run.steps[1].ratio, 1);
  assert.ok(Math.abs(s.run.steps[0].ratio - 2680 / 3870) < 1e-9);
  assert.equal(s.run.stages, 2); assert.equal(s.run.parallel, 1); assert.equal(s.run.ms, 6250); assert.equal(s.run.failed, 0);
  assert.equal(s.run.timed, true);
});
test('실행: 시간이 남지 않은 기록(예전 대화)은 0 으로 꾸미지 않는다', () => {
  const s = graphStats(kg, { parts: [step('a', undefined, null), step('b', undefined, null)] });
  assert.equal(s.run.timed, false); assert.equal(s.run.ms, null);
  assert.ok(s.run.steps.every((x) => x.ms === null && x.ratio === 0));
});
test('실행 기록이 없으면 run 은 null, 빈 그래프도 죽지 않는다', () => {
  assert.equal(graphStats(kg).run, null);
  assert.equal(graphStats(kg, { parts: [] }).run, null);
  const e = graphStats({ nodes: [], edges: [] });
  assert.deepEqual([e.nodes, e.edges, e.nodeTypes.length, e.hubs.length, e.isolated], [0, 0, 0, 0, 0]);
  assert.equal(graphStats(null).nodes, 0);
});
test('실행: 버려진 단계는 빼고, 실패는 센다', () => {
  const s = graphStats(kg, { parts: [step('old', 1, 100, 'abandoned'), step('a', 1, 500, 'failed'), step('b', 2, 700)] });
  assert.equal(s.run.steps.length, 2); assert.equal(s.run.failed, 1);
});
test('배선: 그래프 창의 Stats 가 새 화면을 쓰고 무지개 타일은 없다', () => {
  const popup = readFileSync(new URL('../components/KnowledgeGraphPopup.tsx', import.meta.url), 'utf8');
  assert.ok(popup.includes('<GraphStats'));
  assert.ok(!popup.includes('bg-gradient-to-br'));
  const view = readFileSync(new URL('../components/run/GraphStats.tsx', import.meta.url), 'utf8');
  assert.ok(view.includes('graphStats('));
  assert.ok(!/(slate|gray|zinc)-\d/.test(view));
});

console.log(`graphStats: ${pass} 통과${fail ? `, ${fail} 실패` : ''}`);
process.exit(fail ? 1 : 0);
