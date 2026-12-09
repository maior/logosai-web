/**
 * 랜딩 문구 시험 — 화면에 적은 것이 사실인가.
 * 실행: node utils/landingContent.test.mjs
 *
 * 1. 랜딩의 실행 예시는 지어낸 것이 아니라 녹화된 실제 실행(utils/fixtures/sse)과 같다.
 * 2. '통과하지 못한 답' 예시도 녹화된 실제 판정과 같다.
 * 3. 근거 없이 적혀 있던 숫자·약속(에이전트 47개, 95%, 8초, 무료 등)이 다시 들어오지 않는다.
 * 4. 문구는 content.mjs 한 곳에서 오고, 화면은 그것을 그린다.
 */
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { RUN, MISS, STAGES, ASKS, FOUNDATIONS, ROSTER, HERO } from '../components/landing/content.mjs';
import { reduceParts } from './parts.mjs';
import { eventsOf } from './streamReplay.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }
const here = path.dirname(fileURLToPath(import.meta.url));
const recorded = (name) => {
  const events = eventsOf(path.join(here, 'fixtures/sse', `${name}.sse`));
  const parts = events.reduce((p, [type, data]) => reduceParts(p, type, data), []);
  const final = events.find(([type]) => type === 'final_result')[1];
  return { parts, verdict: parts.find((p) => p.kind === 'verdict'), steps: parts.filter((p) => p.kind === 'step'),
           plan: parts.find((p) => p.kind === 'plan'), answer: final.data.result,
           query: events.find(([type]) => type === 'result_evaluation')[1].query };
};

t('실행 예시의 질문·단계·시간이 녹화된 실행과 같다', () => {
  const r = recorded('multi');
  assert.strictEqual(RUN.query, r.query);
  assert.deepStrictEqual(RUN.steps.map((s) => [s.agent, s.stage, s.ms]), r.steps.map((s) => [s.agent, s.stage, s.ms]));
  assert.deepStrictEqual(RUN.plan, r.plan.stages.map((s) => ({ type: s.type, agents: s.agents })));
});
t('실행 예시의 판정과 답이 녹화된 것과 같다', () => {
  const r = recorded('multi');
  assert.deepStrictEqual([RUN.verdict.passed, RUN.verdict.score], [r.verdict.passed, r.verdict.score]);
  assert.ok(r.answer.includes(RUN.answer), '답 문장이 녹화된 답에 없다');
  assert.ok(RUN.answer.length > 40);
  assert.match(RUN.recordedOn, /^\d{4}-\d{2}-\d{2}$/);
});
t('통과하지 못한 답 예시가 녹화된 판정과 같다', () => {
  const r = recorded('map');
  assert.strictEqual(MISS.query, r.query);
  assert.strictEqual(MISS.verdict.passed, false);
  assert.strictEqual(MISS.verdict.score, r.verdict.score);
  assert.ok(r.verdict.reason.includes(MISS.verdict.reason), '사유가 녹화된 사유에 없다');
});
t('대조군: 통과한 예시와 통과하지 못한 예시의 판정이 실제로 다르다', () => {
  assert.notStrictEqual(RUN.verdict.passed, MISS.verdict.passed);
});

const page = readFileSync(path.join(here, '../components/landing/LandingPage.tsx'), 'utf8');
const copy = readFileSync(path.join(here, '../components/landing/content.mjs'), 'utf8');
t('근거 없는 숫자·약속이 없다', () => {
  for (const [label, re] of [
    ['에이전트 47개', /\b47\b/], ['자가 수리 95%', /95\s*%/], ['8초', /<\s*8s|~?8 seconds/i], ['60-70% 빠름', /60-70%/],
    ['+23 more', /\+23 more/], ['신용카드', /credit card/i], ['무료', /\bfree\b/i], ['12 sources', /12 sources/],
    ['수출액 예시', /\$13\.2B/], ['15분', /15 minutes/],
  ]) {
    assert.ok(!re.test(page), `화면에 남음: ${label}`);
    assert.ok(!re.test(copy), `문구에 남음: ${label}`);
  }
});
t('화면이 문구를 content.mjs 에서 가져와 그린다', () => {
  assert.ok(/from '\.\/content\.mjs'/.test(page));
  // 가져오기만 하고 안 그리는 경우를 잡으려고, import 줄을 뺀 본문에서 실제 쓰임을 본다
  const body = page.replace(/^import .*$/gm, '');
  for (const use of ['RUN.query', 'RUN.steps.map(', 'RUN.plan.map(', 'RUN.answer', 'RUN.verdict.score', 'MISS.query', 'MISS.verdict.reason',
                     'MISS.verdict.score', 'STAGES.map(', 'ASKS.map(', 'FOUNDATIONS.map(', 'ROSTER.map(', 'HERO.title', 'HERO.lead']) {
    assert.ok(body.includes(use), `${use} 를 안 그린다`);
  }
});
t('절마다 내용이 있다', () => {
  assert.ok(HERO.title.length > 0 && HERO.lead.length > 40);
  assert.strictEqual(STAGES.length, 5);
  assert.ok(ASKS.length >= 6 && ASKS.every((a) => a.title && a.ask && a.agents.length > 0 && a.get));
  assert.ok(FOUNDATIONS.length >= 4 && FOUNDATIONS.every((f) => f.title && f.body.length > 40));
  assert.ok(ROSTER.length >= 12 && new Set(ROSTER.map((r) => r.id)).size === ROSTER.length);
});
t('예시에 쓴 에이전트는 명단에 있거나 녹화에 나온 것이다', () => {
  const known = new Set([...ROSTER.map((r) => r.id), ...['multi', 'map', 'single', 'chart'].flatMap((n) => recorded(n).steps.map((s) => s.agent))]);
  for (const a of ASKS) for (const id of a.agents) assert.ok(known.has(id), `모르는 에이전트 ${id}`);
});

if (fail.length) { console.error(`landingContent: ${pass} 통과, ${fail.length} 실패`); for (const f of fail) console.error('  ✗ ' + f); process.exit(1); }
console.log(`landingContent: ${pass} 통과`);
