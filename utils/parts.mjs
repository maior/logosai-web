/**
 * 메시지 조각(part) — 서버 이벤트를 화면이 그릴 단위로 바꾼다. 순수 함수.
 *
 * 답 하나는 글만이 아니다: 계획, 단계별 실행, 실행 전 질문, 산출물, 판정이 같이 온다.
 * 지금까지는 진행 상태 한 칸을 덮어쓰다가 답이 오면 버렸다. 조각은 쌓이고 남는다.
 *
 * 서버 규약은 그대로다. 이 파일은 그 이벤트를 읽기만 한다.
 */

/**
 * @typedef {{ id: number, type: string, agents: string[] }} PlanStage
 * @typedef {'queued'|'running'|'done'|'failed'|'abandoned'} StepStatus
 * @typedef {{ kind: 'text', text: string }
 *   | { kind: 'plan', strategy: string, reasoning: string, stages: PlanStage[] }
 *   | { kind: 'step', agent: string, stage: number|null, status: StepStatus, query?: string, startedAt?: number, ms?: number, error?: string }
 *   | { kind: 'ask', id: string, answered: boolean, form: { type: string, question: string, options: any[], fields: any[] } }
 *   | { kind: 'artifact', type: 'map'|'chart'|'file'|'graph', name?: string }
 *   | { kind: 'verdict', passed: boolean, score?: number, reason: string, fallback: boolean, skipped?: boolean }
 *   | { kind: 'error', reason: string }} Part
 */

const OPEN = ['queued', 'running'];

/** @returns {Part} */
function verdictOf(e) {
  return { kind: 'verdict', passed: !!e.passed, score: typeof e.score === 'number' ? e.score : undefined,
           reason: e.reason || '', fallback: !!e.fallback_to_full,
           ...(e.skipped ? { skipped: true } : {}) };   // 평가 대상이 아니었다 — 통과와 다르다
}

/** 조건에 맞는 첫 단계 조각을 바꾼 새 배열. 없으면 null. */
function patchStep(parts, match, patch) {
  const i = parts.findIndex((p) => p.kind === 'step' && match(p));
  if (i < 0) return null;
  const next = parts.slice();
  next[i] = { ...parts[i], ...patch(parts[i]) };
  return next;
}

/**
 * 이벤트 하나를 반영한 조각 목록. 조각과 무관한 이벤트면 받은 배열을 그대로 돌려준다.
 * @param {Part[]} parts
 * @param {string} type
 * @param {any} data
 * @returns {Part[]}
 */
export function reduceParts(parts, type, data) {
  const d = data || {};
  const inner = d.data && typeof d.data === 'object' ? d.data : {};
  const same = (p) => p.agent === (d.agent_id || '') && p.stage === (d.stage_id ?? null);

  switch (type) {
    case 'planning_complete': {
      // 다시 계획하면 앞 계획의 끝나지 못한 단계는 버려진 것이다 — 지우지 않고 그렇게 적는다.
      const kept = parts.filter((p) => p.kind !== 'plan')
        .map((p) => (p.kind === 'step' && OPEN.includes(p.status) ? { ...p, status: 'abandoned' } : p));
      const stages = (inner.stages || []).map((s) => ({ id: s.stage_id, type: s.execution_type || '', agents: s.agents || [] }));
      return [{ kind: 'plan', strategy: inner.workflow_strategy || '', reasoning: inner.reasoning || '', stages }, ...kept];
    }
    case 'agent_queued':
      return [...parts, { kind: 'step', agent: d.agent_id || '', stage: d.stage_id ?? null, status: 'queued',
                          ...(inner.sub_query ? { query: inner.sub_query } : {}) }];
    case 'agent_start':
    case 'agent_started': {
      const started = { status: 'running', startedAt: d.elapsed_time_ms ?? undefined };
      return patchStep(parts, (p) => same(p) && p.status === 'queued', () => started)
        || [...parts, { kind: 'step', agent: d.agent_id || '', stage: d.stage_id ?? null, ...started }];
    }
    case 'agent_complete':
    case 'agent_completed': {
      const failed = !!d.error || d.status === 'failed' || d.status === 'error';
      const close = (p) => ({
        status: failed ? 'failed' : 'done',
        ...(typeof d.elapsed_time_ms === 'number' ? { ms: Math.round(d.elapsed_time_ms - (p.startedAt || 0)) } : {}),
        ...(failed ? { error: String(d.error || d.message || 'failed') } : {}),
      });
      return patchStep(parts, (p) => same(p) && p.status === 'running', close)
        || patchStep(parts, (p) => same(p) && p.status === 'queued', close)
        || parts;
    }
    case 'interaction_required':
      return [...parts, { kind: 'ask', id: d.request_id, answered: false,
                          form: { type: d.type || 'confirm', question: d.question || '', options: d.options || [], fields: d.fields || [] } }];
    case 'interaction_complete': {
      const i = parts.findLastIndex((p) => p.kind === 'ask' && !p.answered);
      if (i < 0) return parts;
      const next = parts.slice();
      next[i] = { ...parts[i], answered: true };
      return next;
    }
    case 'result_evaluation':
      return [...parts.filter((p) => p.kind !== 'verdict'), verdictOf(d)];
    case 'error':
    case 'stream_error':
      return [...parts, { kind: 'error', reason: d.message || d.error || 'An error occurred' }];
    default:
      return parts;
  }
}

/**
 * 최종 메시지가 정해진 뒤의 조각 목록: 글, 산출물, (아직 없으면) 판정을 더한다.
 * 지도·차트 같은 내용물은 메시지의 기존 칸에 그대로 있고, 조각은 "무엇이 있는지"만 말한다.
 * @param {Part[]} parts
 * @param {{ content?: string, mapData?: any, chartHtml?: string, artifacts?: any[], knowledgeGraph?: any, metadata?: any }} message
 * @returns {Part[]}
 */
export function finishParts(parts, message) {
  const m = message || {};
  /** @type {Part[]} */
  const out = [...parts, { kind: 'text', text: m.content || '' }];
  if (m.mapData) out.push({ kind: 'artifact', type: 'map' });
  if (m.chartHtml) out.push({ kind: 'artifact', type: 'chart' });
  for (const a of m.artifacts || []) out.push({ kind: 'artifact', type: 'file', name: a.file_name || a.filename || a.name });
  if (m.knowledgeGraph && (m.knowledgeGraph.nodes || []).length > 0) out.push({ kind: 'artifact', type: 'graph' });
  const evaluation = m.metadata && m.metadata.result_evaluation;
  if (evaluation && !out.some((p) => p.kind === 'verdict')) out.push(verdictOf(evaluation));
  return out;
}
