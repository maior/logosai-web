/**
 * 실행 과정·판정 표시 — 조각(parts.mjs)을 화면에 놓을 모양으로 바꾼다. 순수 함수.
 *
 * 화면 부품(components/run/*)은 여기서 정한 모양을 그리기만 한다.
 * 모르는 것은 모른다고 둔다: 시간을 못 쟀으면 null, 평가하지 않았으면 판정 없음.
 */

/** @typedef {import('./parts.mjs').Part} Part */

/** 밀리초를 읽기 좋게. 모르면 빈 글. */
export function fmtMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  if (ms < 100) return '0.1초 미만';
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}초`;
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}분 ${total % 60}초`;
}

const stepsOf = (parts) => (parts || []).filter((p) => p.kind === 'step');

/**
 * 단계를 실행 단위로 묶는다. 한 단위에 둘 이상이면 동시에 돈 것이다.
 * @param {Part[]} parts
 * @returns {{ stage: number|null, parallel: boolean, steps: any[] }[]}
 */
export function stageRows(parts) {
  const rows = [];
  for (const s of stepsOf(parts)) {
    const row = s.stage == null ? null : rows.find((r) => r.stage === s.stage);
    if (row) row.steps.push(s);
    else rows.push({ stage: s.stage ?? null, parallel: false, steps: [s] });
  }
  for (const r of rows) r.parallel = r.steps.filter((s) => s.status !== 'abandoned').length > 1;
  return rows;
}

/**
 * 요약 한 줄에 쓸 값.
 * @param {Part[]} parts
 * @param {{ elapsed_time_ms?: number }} [metadata]
 */
export function runSummary(parts, metadata) {
  const steps = stepsOf(parts);
  const v = (parts || []).find((p) => p.kind === 'verdict');
  let ms = null;
  if (metadata && typeof metadata.elapsed_time_ms === 'number') ms = Math.round(metadata.elapsed_time_ms);
  else if (steps.some((s) => typeof s.ms === 'number')) {
    // 동시에 돈 단계는 가장 긴 것 하나만 센다
    ms = stageRows(parts).reduce((sum, r) => sum + Math.max(0, ...r.steps.map((s) => s.ms || 0)), 0);
  }
  return {
    steps: steps.length,
    failed: steps.filter((s) => s.status === 'failed').length,
    abandoned: steps.filter((s) => s.status === 'abandoned').length,
    ms,
    verdict: !v ? null : v.skipped ? 'skipped' : v.passed ? 'passed' : 'failed',
    score: v ? v.score : undefined,
    reason: v ? v.reason : '',
    fallback: v ? !!v.fallback : false,
  };
}

/**
 * 메시지의 조각. 스트림으로 받은 메시지는 조각을 갖고 있고, 저장소에서 다시 읽은 메시지는
 * 저장된 에이전트 결과와 평가 기록으로 만든다 — 새로고침해도 같은 화면이 되게.
 * @param {{ parts?: Part[], agentResults?: any[], metadata?: any }} message
 * @returns {Part[]}
 */
export function storedParts(message) {
  if (message.parts && message.parts.length) return message.parts;
  /** @type {any[]} */
  const out = [];
  for (const ar of message.agentResults || []) {
    const r = ar && ar.result;
    const error = r && typeof r === 'object' ? (r.error || (r.content && typeof r.content === 'object' && r.content.error)) : null;
    const secs = typeof ar.execution_time === 'number' && ar.execution_time > 0 ? ar.execution_time : null;   // 0 은 '안 쟀다'
    out.push({ kind: 'step', agent: ar.agent_id || ar.agent_name || '', stage: ar.stage_id ?? null,
               status: error ? 'failed' : 'done', ...(secs ? { ms: Math.round(secs * 1000) } : {}), ...(error ? { error: String(error) } : {}) });
  }
  const e = message.metadata && message.metadata.result_evaluation;
  if (e && typeof e.passed === 'boolean') {
    out.push({ kind: 'verdict', passed: e.passed, score: typeof e.score === 'number' ? e.score : undefined,
               reason: e.reason || '', fallback: !!e.fallback_to_full, ...(e.skipped ? { skipped: true } : {}) });
  }
  return out;
}

/**
 * 작업 패널에 보일 탭 — 내용이 있는 것만.
 * @returns {('run'|'verdict'|'outputs')[]}
 */
export function panelTabs(message) {
  const parts = storedParts(message);
  const tabs = [];
  if (stepsOf(parts).length) tabs.push('run');
  const v = parts.find((p) => p.kind === 'verdict');
  if (v && !v.skipped) tabs.push('verdict');
  const kg = message.knowledgeGraph;
  if ((message.artifacts || []).length || (kg && (kg.nodes || []).length)) tabs.push('outputs');
  return tabs;
}

/** 에이전트 결과에서 사람이 읽을 글 한 토막. 없으면 빈 글. */
export function resultPreview(agentResult, limit = 400) {
  const pick = (v, depth = 0) => {
    if (typeof v === 'string') return v;
    if (!v || typeof v !== 'object' || depth > 3) return '';
    for (const k of ['answer', 'content', 'result', 'response', 'summary', 'text']) {
      const got = pick(v[k], depth + 1);
      if (got) return got;
    }
    return '';
  };
  const text = pick(agentResult && agentResult.result).trim();
  return text.length > limit ? text.slice(0, limit) + '…' : text;
}
