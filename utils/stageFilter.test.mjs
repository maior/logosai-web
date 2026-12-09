/**
 * stageFilter 순수 헬퍼 테스트 — 러너 부재로 node 직접 실행.
 * 실행: node utils/stageFilter.test.mjs
 *
 * 계약 (logos_api chat_service·orchestrator_service 와 동일 규칙, CRITICAL 동기화):
 *   - agent_results 의 stage_id 종류 >= 2 → 마지막(최대) stage 항목만 반환
 *   - 단일 stage / stage_id 없는 항목 존재 / 빈 배열 → 원본 그대로 (무동작)
 */
import assert from 'node:assert';
import { filterLastStage } from './stageFilter.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }

const ar = (id, stage) => ({ agent_id: id, stage_id: stage, result: { content: id } });

t('다단계 → 마지막 stage 만', () => {
  const out = filterLastStage([ar('w1', 1), ar('w2', 1), ar('llm', 2)]);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].agent_id, 'llm');
});

t('마지막 stage 에이전트 2개 → 둘 다', () => {
  const out = filterLastStage([ar('w1', 1), ar('llm', 2), ar('ana', 2)]);
  assert.deepStrictEqual(out.map(a => a.agent_id), ['llm', 'ana']);
});

t('단일 stage(병렬-only) → 원본 그대로', () => {
  const input = [ar('w1', 1), ar('w2', 1)];
  assert.strictEqual(filterLastStage(input), input);
});

t('stage_id 없는 항목 존재(직접 ACP 경로) → 원본 그대로', () => {
  const input = [ar('w1', 1), { agent_id: 'x', result: { content: 'x' } }];
  assert.strictEqual(filterLastStage(input), input);
});

t('빈 배열/비배열 → 원본 그대로', () => {
  assert.deepStrictEqual(filterLastStage([]), []);
  assert.strictEqual(filterLastStage(null), null);
});

t('평가 fallback(forceFull=true) → 다단계여도 원본 그대로', () => {
  const input = [ar('w1', 1), ar('llm', 2)];
  assert.strictEqual(filterLastStage(input, true), input);
});

console.log(`PASS ${pass}, FAIL ${fail.length}`);
fail.forEach(f => console.log('  FAIL:', f));
process.exit(fail.length ? 1 : 0);
