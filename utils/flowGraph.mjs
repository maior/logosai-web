// 실행 흐름 그림의 배치 — 질문 → 단계(같은 단계는 위아래) → 답. 그리기는 components/run/FlowGraph.tsx.
// 단계와 시간은 실행 기록(조각)에서 온다. 서버가 보내는 그래프 데이터는 순서·시간이 달라 쓰지 않는다.
import { stageRows, runSummary } from './runView.mjs';

const BOX_W = 176, BOX_H = 68, GAP_X = 46, GAP_Y = 14, PAD = 12, TOP = 26;

/** 마크다운 표시를 떼어 한 줄로. */
export function plainLine(text, limit = 60) {
  const t = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*[#>\-*|]+\s*/gm, '')
    .replace(/[*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > limit ? t.slice(0, limit) + '…' : t;
}

/** 배치. 그릴 단계가 없으면 null. */
export function flowLayout({ query, parts, answer, metadata }) {
  const all = (parts || []).filter((p) => p.kind === 'step');
  const live = (parts || []).filter((p) => p.kind !== 'step' || p.status !== 'abandoned');
  const rows = stageRows(live);
  if (!rows.length) return null;
  const s = runSummary(parts, metadata);

  const cols = [
    { kind: 'query', label: '질문', parallel: false, items: [{ kind: 'query', text: plainLine(query, 44) }] },
    ...rows.map((r, i) => ({
      kind: 'stage', label: `${i + 1}단계${r.parallel ? ' · 동시에' : ''}`, parallel: r.parallel,
      items: r.steps.map((st) => ({ kind: 'step', agent: st.agent, query: st.query, status: st.status, ms: st.ms ?? null, error: st.error })),
    })),
    { kind: 'answer', label: '답', parallel: false,
      items: [{ kind: 'answer', text: plainLine(answer, 44), verdict: s.verdict === 'passed' || s.verdict === 'failed' ? s.verdict : null, score: s.score, reason: s.reason }] },
  ];

  const tallest = Math.max(...cols.map((c) => c.items.length));
  const inner = tallest * BOX_H + (tallest - 1) * GAP_Y;
  const boxes = [];
  const columns = cols.map((c, ci) => {
    const x = PAD + ci * (BOX_W + GAP_X);
    const h = c.items.length * BOX_H + (c.items.length - 1) * GAP_Y;
    const y0 = TOP + (inner - h) / 2;
    const placed = c.items.map((it, k) => {
      const box = { id: `c${ci}b${k}`, x, y: y0 + k * (BOX_H + GAP_Y), w: BOX_W, h: BOX_H, ...it };
      boxes.push(box);
      return box;
    });
    return { kind: c.kind, label: c.label, parallel: c.parallel, x, w: BOX_W, boxes: placed };
  });

  const edges = [];
  for (let i = 1; i < columns.length; i++) {
    for (const a of columns[i - 1].boxes) for (const b of columns[i].boxes) {
      const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2, mx = (x1 + x2) / 2;
      edges.push({ from: a.id, to: b.id, d: `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2 - 3} ${y2}` });
    }
  }
  return {
    width: PAD * 2 + columns.length * BOX_W + (columns.length - 1) * GAP_X,
    height: TOP + inner + PAD,
    columns, boxes, edges,
    abandoned: all.filter((p) => p.status === 'abandoned').length,
    ms: s.ms, verdict: s.verdict, score: s.score,
  };
}

/**
 * 실행 흐름의 상자와 서버 그래프의 점을 짝짓는다. 같은 에이전트가 여러 번이면 순서대로.
 * 그래프에 없는 것은 짝을 만들지 않는다.
 */
export function matchGraphNodes(flow, kg) {
  const toNode = {}, toBox = {};
  if (!flow || !kg || !Array.isArray(kg.nodes)) return { toNode, toBox };
  const agents = kg.nodes
    .filter((n) => n.type === 'agent' && n.properties?.agent_id)
    .sort((a, b) => (a.properties.order ?? 0) - (b.properties.order ?? 0));
  const used = new Set();
  for (const box of flow.boxes) {
    if (box.kind !== 'step') continue;
    const node = agents.find((n) => !used.has(n.id) && n.properties.agent_id === box.agent);
    if (!node) continue;
    used.add(node.id); toNode[box.id] = node.id; toBox[node.id] = box.id;
  }
  const q = kg.nodes.find((n) => n.properties?.type === 'user_query' || n.type === 'task');
  const qb = flow.boxes.find((b) => b.kind === 'query');
  if (q && qb) { toNode[qb.id] = q.id; toBox[q.id] = qb.id; }
  return { toNode, toBox };
}
