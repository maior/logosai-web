/**
 * 생성 중단 시험 — 판정·상태 전이(순수 함수) + 배선(소스 정적 확인).
 * 실행: node utils/streamAbort.test.mjs
 */
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbortError, stoppedState } from './streamAbort.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }
const src = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

// ── 판정: 중단인가, 오류인가 ──
t('AbortController 가 낸 오류 → 중단', () => {
  const c = new AbortController();
  c.abort();
  let err;
  try { c.signal.throwIfAborted(); } catch (e) { err = e; }
  assert.strictEqual(isAbortError(err, c.signal), true);
});
t('이름이 AbortError 면 signal 없이도 중단', () => {
  assert.strictEqual(isAbortError({ name: 'AbortError' }, undefined), true);
});
t('signal 이 이미 중단됐으면 읽기 중 난 다른 오류도 중단으로 본다', () => {
  const c = new AbortController();
  c.abort();
  assert.strictEqual(isAbortError(new TypeError('network error'), c.signal), true);
});
// 부정 옆의 긍정: 진짜 오류는 계속 오류다
t('일반 오류 + 중단 안 된 signal → 중단 아님 (오류로 남는다)', () => {
  const c = new AbortController();
  assert.strictEqual(isAbortError(new Error('HTTP 500'), c.signal), false);
  assert.strictEqual(isAbortError(new Error('HTTP 500'), undefined), false);
  assert.strictEqual(isAbortError(null, undefined), false);
});

// ── 상태 전이: 중단은 오류가 아니다 ──
const running = {
  isConnected: true, isProcessing: true, currentStage: 'executing', progress: 45,
  message: 'Executing stage...', agents: [{ agent_id: 'a' }],
  pendingInteraction: { requestId: 'r1' },
};
t('중단 상태: 처리 끝·연결 끊김·오류 없음', () => {
  const s = stoppedState(running);
  assert.strictEqual(s.isProcessing, false);
  assert.strictEqual(s.isConnected, false);
  assert.strictEqual(s.currentStage, 'stopped');
  assert.notStrictEqual(s.currentStage, 'error');
  assert.strictEqual(s.error, undefined);
});
t('중단 상태: 대기 중이던 인터랙션은 닫는다', () => {
  assert.strictEqual(stoppedState(running).pendingInteraction, undefined);
});
t('중단 상태: 지금까지의 진행 정보(에이전트·진행률)는 남긴다', () => {
  const s = stoppedState(running);
  assert.deepStrictEqual(s.agents, running.agents);
  assert.strictEqual(s.progress, 45);
});
t('중단 상태: 입력을 바꾸지 않는다', () => {
  stoppedState(running);
  assert.strictEqual(running.isProcessing, true);
  assert.ok(running.pendingInteraction);
});

// ── 배선: 함수가 있다 ≠ 불린다 ──
t('streaming.ts: fetch 에 signal 을 넘기고, 중단이면 onError 를 부르지 않고 받은 결과를 돌려준다', () => {
  const s = src('./streaming.ts');
  assert.match(s, /signal\?: AbortSignal/);
  const fetchBlock = s.slice(s.indexOf('`${API_BASE}/chat/stream`'), s.indexOf('if (!response.ok)'));
  assert.match(fetchBlock, /\bsignal\b/);
  const catchBlock = s.slice(s.indexOf('} catch (error) {'), s.indexOf('function processEvent('));
  const abortAt = catchBlock.indexOf('isAbortError(');
  const onErrorAt = catchBlock.indexOf('onError?.(');
  assert.ok(abortAt > 0, 'catch 가 isAbortError 를 부르지 않는다');
  assert.ok(onErrorAt > abortAt, '중단 판정이 onError 보다 먼저여야 한다');
  const abortBranch = catchBlock.slice(abortAt, onErrorAt);
  assert.match(abortBranch, /stoppedState\(/);
  assert.match(abortBranch, /return finalResult/);
});
t('useChat.ts: AbortController 를 만들어 signal 을 넘기고 stop 을 내보낸다', () => {
  const s = src('../hooks/useChat.ts');
  assert.match(s, /new AbortController\(\)/);
  assert.match(s, /signal:\s*\w+\.signal/);
  assert.match(s, /\.abort\(\)/);
  assert.match(s, /stop:\s*\(\)\s*=>\s*void/);
});
t('ChatInput.tsx: 중단 버튼(aria-label)이 onStop 을 부르고 ChatView 가 연결한다', () => {
  const s = src('../components/ChatInput.tsx');
  assert.match(s, /onStop\?: \(\) => void/);
  assert.match(s, /onClick=\{onStop\}/);
  assert.match(s, /aria-label="생성 중단"/);
  assert.match(src('../components/ChatView.tsx'), /onStop=\{stop\}/);
});

console.log(`streamAbort: ${pass} passed, ${fail.length} failed`);
if (fail.length) { console.error(fail.join('\n')); process.exit(1); }
