/**
 * 생성 중단(AbortController) — 판정과 상태 전이. 순수 함수.
 *
 * 중단은 사용자가 고른 결말이지 오류가 아니다. 그래서 오류 경로(onError, stage 'error')와
 * 섞이지 않게 판정을 한 곳에 둔다.
 */

/**
 * 이 예외가 사용자의 중단에서 왔는가.
 * signal 이 이미 중단됐으면 읽기 도중 난 다른 모양의 오류(브라우저마다 다르다)도 중단으로 본다.
 * @param {unknown} err
 * @param {{aborted?: boolean}|null|undefined} signal
 * @returns {boolean}
 */
export function isAbortError(err, signal) {
  if (signal && signal.aborted) return true;
  return !!err && typeof err === 'object' && /** @type {{name?: string}} */ (err).name === 'AbortError';
}

/**
 * 중단 직후의 스트리밍 상태. 지금까지의 진행 정보는 남기고, 처리 중·대기 중 표시만 정리한다.
 * @template {Record<string, any>} T
 * @param {T} state
 * @returns {T}
 */
export function stoppedState(state) {
  return {
    ...state,
    isConnected: false,
    isProcessing: false,
    currentStage: 'stopped',
    message: 'Stopped',
    error: undefined,
    pendingInteraction: undefined,
  };
}
