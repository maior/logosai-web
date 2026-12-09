// 그래프 창 Stats 의 숫자 — 그래프 데이터에서 세는 것과, 실행 기록에서 가져오는 것.
// 단계와 시간은 실행 기록(조각)의 값이다. 서버 그래프 데이터의 시간은 쓰지 않는다.
import { stageRows, runSummary } from './runView.mjs';

const LABELS = {
  task: '질문', workflow: '워크플로', agent: '에이전트', result: '결과', domain: '분야',
  capability: '능력', entity: '개체', concept: '개념',
  TRIGGERS: '시작', EXECUTES: '실행', PRODUCES: '결과 생성', THEN: '다음 단계', BELONGS_TO: '분야 소속',
};

/** 종류의 한국어 이름. 모르는 종류는 원래 이름 그대로. */
export function typeLabel(type) {
  return LABELS[type] || String(type ?? '');
}

function tally(items, total) {
  const counts = new Map();
  for (const it of items) counts.set(it.type, (counts.get(it.type) || 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([type, count]) => ({ type, label: typeLabel(type), count, share: total ? count / total : 0 }));
}

const oneLine = (text) => String(text || '').replace(/\s+/g, ' ').trim();

export function graphStats(kg, run) {
  const nodes = Array.isArray(kg?.nodes) ? kg.nodes : [];
  const edges = Array.isArray(kg?.edges) ? kg.edges : [];
  const ids = new Set(nodes.map((n) => n.id));
  const deg = new Map(nodes.map((n) => [n.id, { in: 0, out: 0 }]));
  let dangling = 0;
  for (const e of edges) {
    if (!ids.has(e.source) || !ids.has(e.target)) { dangling++; continue; }
    deg.get(e.source).out++; deg.get(e.target).in++;
  }
  const withDegree = nodes.map((n) => {
    const d = deg.get(n.id);
    return { id: n.id, label: oneLine(n.label) || n.id, type: n.type, in: d.in, out: d.out, degree: d.in + d.out };
  });

  let runStats = null;
  const live = (run?.parts || []).filter((p) => p.kind !== 'step' || p.status !== 'abandoned');
  const rows = stageRows(live);
  if (rows.length) {
    const steps = rows.flatMap((r) => r.steps);
    const longest = Math.max(0, ...steps.map((s) => s.ms || 0));
    const s = runSummary(run.parts, run.metadata);
    runStats = {
      steps: steps.map((st) => ({ agent: st.agent, status: st.status, ms: st.ms ?? null, ratio: longest && st.ms ? st.ms / longest : 0 })),
      stages: rows.length,
      parallel: rows.filter((r) => r.parallel).length,
      failed: steps.filter((st) => st.status === 'failed').length,
      timed: steps.some((st) => st.ms != null),
      ms: steps.some((st) => st.ms != null) || run.metadata?.elapsed_time_ms ? s.ms : null,
      verdict: s.verdict === 'passed' || s.verdict === 'failed' ? s.verdict : null,
      score: s.score,
    };
  }

  return {
    nodes: nodes.length,
    edges: edges.length,
    nodeTypes: tally(nodes, nodes.length),
    edgeTypes: tally(edges, edges.length),
    hubs: withDegree.filter((n) => n.degree > 0).sort((a, b) => b.degree - a.degree).slice(0, 5),
    isolated: withDegree.filter((n) => n.degree === 0).length,
    dangling,
    run: runStats,
  };
}
