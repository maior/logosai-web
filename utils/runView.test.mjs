/**
 * 실행 과정·판정 표시 — 조각을 화면에 놓을 모양으로 바꾸는 판정(순수 함수) 시험.
 * 실행: node utils/runView.test.mjs
 *
 * 1. 단계는 실행 단위(stage)로 묶이고, 한 단위에 여럿이면 '동시에'다.
 * 2. 요약 한 줄: 단계 수, 걸린 시간, 판정. 판정은 통과·미통과·해당 없음·없음을 구분한다.
 * 3. 예전 대화(조각이 없는 저장된 메시지)에서도 저장된 정보로 같은 모양을 만든다. 없는 것은 지어내지 않는다.
 * 4. 패널 탭은 내용이 있는 것만 나온다.
 * 5. 녹화된 실제 스트림 4종에서 요약이 서버 기록과 맞는다.
 */
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fmtMs, stageRows, runSummary, storedParts, panelTabs, resultPreview } from './runView.mjs';
import { reduceParts, finishParts } from './parts.mjs';
import { eventsOf } from './streamReplay.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }
const here = path.dirname(fileURLToPath(import.meta.url));
const step = (agent, stage, status = 'done', ms, extra = {}) => ({ kind: 'step', agent, stage, status, ...(ms != null ? { ms } : {}), ...extra });
const verdict = (passed, extra = {}) => ({ kind: 'verdict', passed, reason: 'r', fallback: false, ...extra });

t('시간 표기', () => {
  assert.strictEqual(fmtMs(2677), '2.7초');
  assert.strictEqual(fmtMs(40), '0.1초 미만');
  assert.strictEqual(fmtMs(72500), '1분 13초');
  assert.strictEqual(fmtMs(undefined), '');
  assert.strictEqual(fmtMs(null), '');
});

t('단계는 실행 단위로 묶이고 여럿이면 동시에다', () => {
  const rows = stageRows([step('weather_agent', 1), step('weather_agent', 1), step('llm_search_agent', 2)]);
  assert.deepStrictEqual(rows.map((r) => [r.stage, r.parallel, r.steps.length]), [[1, true, 2], [2, false, 1]]);
});
t('실행 단위를 모르는 단계는 하나씩 따로 선다', () => {
  const rows = stageRows([step('a', null), step('b', null)]);
  assert.deepStrictEqual(rows.map((r) => [r.parallel, r.steps.length]), [[false, 1], [false, 1]]);
});
t('버려진 단계도 남는다', () => {
  const rows = stageRows([step('a', 1, 'abandoned'), step('c', 1, 'done')]);
  assert.strictEqual(rows[0].steps.length, 2);
});

t('요약: 걸린 시간은 서버가 잰 전체 시간이 먼저다', () => {
  const s = runSummary([step('a', 1, 'done', 1000), step('b', 2, 'done', 2000), verdict(true, { score: 1 })], { elapsed_time_ms: 6248.7 });
  assert.deepStrictEqual([s.steps, s.failed, s.ms, s.verdict], [2, 0, 6249, 'passed']);
});
t('요약: 전체 시간이 없으면 단위마다 가장 긴 것을 더한다 (동시에 돈 것은 한 번만)', () => {
  const s = runSummary([step('a', 1, 'done', 2677), step('a', 1, 'done', 3872), step('b', 2, 'done', 2375)], undefined);
  assert.strictEqual(s.ms, 3872 + 2375);
});
t('요약: 시간을 하나도 모르면 시간은 없다 (0 이 아니다)', () => {
  assert.strictEqual(runSummary([step('a', 1, 'done')], {}).ms, null);
});
t('요약: 판정 네 가지를 구분한다', () => {
  assert.strictEqual(runSummary([verdict(true)]).verdict, 'passed');
  assert.strictEqual(runSummary([verdict(false)]).verdict, 'failed');
  assert.strictEqual(runSummary([verdict(true, { skipped: true })]).verdict, 'skipped');
  assert.strictEqual(runSummary([step('a', 1)]).verdict, null);
});
t('요약: 실패·버려진 단계를 센다', () => {
  const s = runSummary([step('a', 1, 'failed'), step('b', 1, 'abandoned'), step('c', 2, 'done')]);
  assert.deepStrictEqual([s.steps, s.failed, s.abandoned], [3, 1, 1]);
});
t('요약: 대체 답변 여부와 사유·점수를 그대로 싣는다', () => {
  const s = runSummary([verdict(false, { score: 0.3, reason: '세 곳이 아니다', fallback: true })]);
  assert.deepStrictEqual([s.score, s.reason, s.fallback], [0.3, '세 곳이 아니다', true]);
});

t('저장된 메시지: 조각이 있으면 그대로 쓴다', () => {
  const parts = [step('a', 1)];
  assert.strictEqual(storedParts({ parts, agentResults: [{ agent_id: 'zzz' }] }), parts);
});
t('저장된 메시지: 조각이 없으면 에이전트 결과와 평가 기록으로 만든다', () => {
  const p = storedParts({ agentResults: [{ agent_id: 'weather_agent', stage_id: 1 }, { agent_id: 'llm_search_agent', stage_id: 2 }],
    metadata: { result_evaluation: { passed: false, score: 0.3, reason: 'x', fallback_to_full: false } } });
  assert.deepStrictEqual(p.filter((x) => x.kind === 'step').map((x) => [x.agent, x.stage, x.status, x.ms]),
    [['weather_agent', 1, 'done', undefined], ['llm_search_agent', 2, 'done', undefined]]);
  assert.strictEqual(p.find((x) => x.kind === 'verdict').passed, false);
});
t('저장된 메시지: 기록에 없는 것은 만들지 않는다', () => {
  assert.deepStrictEqual(storedParts({ content: '답' }), []);
  assert.deepStrictEqual(storedParts({ agentResults: [], metadata: {} }), []);
  assert.strictEqual(storedParts({ agentResults: [{ agent_id: 'a' }] }).some((x) => x.kind === 'verdict'), false);
});
t('저장된 메시지: 0 초로 적힌 실행 시간은 모르는 것으로 둔다', () => {
  const [s] = storedParts({ agentResults: [{ agent_id: 'a', execution_time: 0 }] });
  assert.strictEqual(s.ms, undefined);
  const [u] = storedParts({ agentResults: [{ agent_id: 'a', execution_time: 1.5 }] });
  assert.strictEqual(u.ms, 1500);
});
t('저장된 메시지: 오류를 담은 에이전트 결과는 실패로 선다', () => {
  const [s] = storedParts({ agentResults: [{ agent_id: 'a', result: { error: 'timeout' } }] });
  assert.deepStrictEqual([s.status, s.error], ['failed', 'timeout']);
  const [ok] = storedParts({ agentResults: [{ agent_id: 'a', result: { content: '답' } }] });
  assert.strictEqual(ok.status, 'done');
});

t('패널 탭은 내용이 있는 것만', () => {
  assert.deepStrictEqual(panelTabs({ content: '답' }), []);
  assert.deepStrictEqual(panelTabs({ parts: [step('a', 1)] }), ['run']);
  assert.deepStrictEqual(panelTabs({ parts: [step('a', 1), verdict(true)], artifacts: [{ file_name: 'a.pptx' }] }), ['run', 'verdict', 'outputs']);
  assert.deepStrictEqual(panelTabs({ parts: [verdict(true, { skipped: true })] }), []);                 // 평가하지 않았으면 판정 탭도 없다
  assert.deepStrictEqual(panelTabs({ knowledgeGraph: { nodes: [1] } }), ['outputs']);
  assert.deepStrictEqual(panelTabs({ knowledgeGraph: { nodes: [] }, artifacts: [] }), []);
});

t('에이전트 결과 미리보기: 문자열·객체 모두에서 글을 꺼내고, 없으면 빈 글', () => {
  assert.strictEqual(resultPreview({ result: '서울 5도' }), '서울 5도');
  assert.strictEqual(resultPreview({ result: { content: { answer: '부산 8도' } } }), '부산 8도');
  assert.strictEqual(resultPreview({ result: { answer: 'x'.repeat(500) } }, 100).length, 101);          // 100자 + …
  assert.strictEqual(resultPreview({ result: {} }), '');
  assert.strictEqual(resultPreview({}), '');
});

// ── 녹화 ─────────────────────────────────────────────────────────────────────
const recorded = (name) => {
  const events = eventsOf(path.join(here, 'fixtures/sse', `${name}.sse`));
  const final = events.find(([type]) => type === 'final_result')[1].data;
  const parts = finishParts(events.reduce((p, [type, data]) => reduceParts(p, type, data), []), { content: final.result, metadata: final.metadata });
  return { parts, final };
};
t('녹화: 요약이 서버 기록과 같다', () => {
  const want = { single: [1, 'passed'], multi: [3, 'passed'], map: [1, 'failed'], chart: [2, 'skipped'] };
  for (const [name, [steps, v]] of Object.entries(want)) {
    const { parts, final } = recorded(name);
    const s = runSummary(parts, final.metadata);
    assert.deepStrictEqual([s.steps, s.verdict], [steps, v], name);
    assert.strictEqual(s.ms, Math.round(final.metadata.elapsed_time_ms), name);
  }
});
t('녹화: 저장된 모양으로 다시 만들어도 단계와 판정이 같다 (새로고침 뒤에도 같은 화면)', () => {
  for (const name of ['single', 'multi', 'map', 'chart']) {
    const { parts, final } = recorded(name);
    const again = storedParts({ agentResults: final.agent_results, metadata: final.metadata });
    const live = runSummary(parts, final.metadata), stored = runSummary(again, final.metadata);
    assert.deepStrictEqual([stored.steps, stored.verdict, stored.score], [live.steps, live.verdict, live.score], name);
    assert.deepStrictEqual(stageRows(again).map((r) => r.steps.map((s) => s.agent)), stageRows(parts).map((r) => r.steps.map((s) => s.agent)), name);
  }
});

t('배선: 메시지 목록이 실행 표시를 그리고, 채팅 화면이 작업 패널을 연다', () => {
  const list = readFileSync(path.join(here, '../components/MessageList.tsx'), 'utf8');
  const view = readFileSync(path.join(here, '../components/ChatView.tsx'), 'utf8');
  assert.ok(/<RunBar\b/.test(list) && /<RunTrace\b/.test(list));
  assert.ok(/streamingState\.parts/.test(list));
  assert.ok(/<WorkPanel\b/.test(view) && /onOpenPanel=/.test(view));
});

if (fail.length) { console.error(`runView: ${pass} 통과, ${fail.length} 실패`); for (const f of fail) console.error('  ✗ ' + f); process.exit(1); }
console.log(`runView: ${pass} 통과`);
