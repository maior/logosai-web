/**
 * 랜딩 배경의 3D 그래프 — 배치·회전·투영. 순수 함수 (캔버스는 components/landing/Graph3D.tsx).
 *
 * 라이브러리 없이 직접 투영한다: 점 수십 개와 선 백여 개를 그리는 데 3D 엔진은 과하고,
 * 온프레미스 설치본의 번들도 그만큼 작아진다.
 */

/** 씨앗이 같으면 같은 수열 (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 구 안에 흩어진 노드와, 가까운 것끼리 이은 간선.
 * @param {number} count
 * @param {number} seed
 * @returns {{ nodes: {x:number,y:number,z:number,size:number,hub:boolean}[], edges: [number, number][] }}
 */
export function makeGraph(count, seed) {
  const rand = rng(seed);
  const nodes = [];
  for (let i = 0; i < count; i++) {
    // 구 표면에 고르게 뿌린 방향 × 안쪽으로 조금씩 들어간 반지름 → 껍질이 아니라 덩어리로 보인다
    const u = rand() * 2 - 1, phi = rand() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const radius = 0.62 + 0.38 * Math.cbrt(rand());
    const hub = rand() < 0.12;
    nodes.push({ x: s * Math.cos(phi) * radius, y: u * radius, z: s * Math.sin(phi) * radius,
                 size: hub ? 3.2 : 1.1 + rand() * 0.9, hub });
  }
  const seen = new Set();
  /** @type {[number, number][]} */
  const edges = [];
  const link = (a, b) => {
    if (a === b) return;
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push([a, b]);
  };
  for (let i = 0; i < count; i++) {
    const by = nodes.map((n, j) => [j, (n.x - nodes[i].x) ** 2 + (n.y - nodes[i].y) ** 2 + (n.z - nodes[i].z) ** 2])
      .filter(([j]) => j !== i).sort((p, q) => p[1] - q[1]);
    const k = nodes[i].hub ? 5 : 3;
    for (let n = 0; n < k && n < by.length; n++) link(i, by[n][0]);
  }
  return { nodes, edges };
}

/** y 축으로 yaw, 그다음 x 축으로 pitch 만큼 돌린 점. */
export function rotate(p, yaw, pitch) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const x = p.x * cy + p.z * sy, z0 = -p.x * sy + p.z * cy;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  return { x, y: p.y * cp - z0 * sp, z: p.y * sp + z0 * cp };
}

/**
 * 원근 투영. 카메라는 z = +distance 에서 원점을 본다. 카메라 뒤면 null.
 * @param {{x:number,y:number,z:number}} p
 * @param {{ width:number, height:number, distance:number, zoom:number, cx?:number }} view  cx: 장면의 가운데 x (기본은 화면 가운데)
 */
export function project(p, view) {
  const depth = view.distance - p.z;
  if (depth <= 0.05) return null;
  const unit = Math.min(view.width, view.height) * 0.5 * view.zoom;
  const scale = view.distance / depth;
  return { x: (view.cx ?? view.width / 2) + p.x * unit * scale, y: view.height / 2 - p.y * unit * scale, scale, depth };
}

/**
 * 스크롤 위치마다의 장면. 배경이 그냥 도는 것이 아니라 지금 읽는 절이 말하는 것을 보여 준다:
 * 계획이 서면 경로에 불이 들어오고, 실행 중에는 신호가 빨라지고, 채점을 통과하면 색이 바뀐다.
 *
 *  shift  가운데를 오른쪽으로 옮기는 정도 (화면 폭의 비율)
 *  zoom   크기          lit   계획 경로를 켠 정도 0..1
 *  energy 신호 속도 배율  dim   전체 밝기 0..1 (글이 많은 절에서는 물러난다)
 */
export const SCENES = {
  hero:  { shift: 0.24, zoom: 1.08, lit: 0, energy: 1.0, dim: 1.0, tint: 'none' },
  plan:  { shift: 0.24, zoom: 1.22, lit: 1, energy: 0.6, dim: 1.0, tint: 'none' },
  check: { shift: 0.24, zoom: 1.22, lit: 1, energy: 0.4, dim: 0.9, tint: 'none' },
  ask:   { shift: 0.24, zoom: 1.22, lit: 1, energy: 0.15, dim: 0.75, tint: 'none' },
  run:   { shift: 0.24, zoom: 1.30, lit: 1, energy: 3.2, dim: 1.0, tint: 'none' },
  grade: { shift: 0.24, zoom: 1.22, lit: 1, energy: 1.0, dim: 1.0, tint: 'good' },
  proof: { shift: 0, zoom: 1.75, lit: 0, energy: 0.7, dim: 0.3, tint: 'none' },
  asks:  { shift: 0, zoom: 1.95, lit: 0, energy: 0.7, dim: 0.24, tint: 'none' },
  close: { shift: 0, zoom: 1.0, lit: 1, energy: 1.4, dim: 0.85, tint: 'good' },
};

/** @param {string} name */
export function sceneFor(name) {
  return SCENES[name] || SCENES.hero;
}

/**
 * 계획 경로 — 가장 많이 이어진 노드에서 출발해 간선을 따라 걷는다. 같은 노드는 두 번 지나지 않는다.
 * @param {ReturnType<typeof makeGraph>} graph
 * @param {number} length
 * @returns {number[]}
 */
export function planPath(graph, length) {
  const next = graph.nodes.map(() => []);
  for (const [a, b] of graph.edges) { next[a].push(b); next[b].push(a); }
  const order = graph.nodes.map((_, i) => i).sort((a, b) => next[b].length - next[a].length || a - b);
  for (const start of order) {
    const path = [start], seen = new Set(path);
    while (path.length < length) {
      // 이어 갈 곳이 가장 많은 이웃으로 — 막다른 길을 피한다
      const step = next[path[path.length - 1]].filter((n) => !seen.has(n)).sort((a, b) => next[b].length - next[a].length || a - b)[0];
      if (step === undefined) break;
      path.push(step); seen.add(step);
    }
    if (path.length === length) return path;
  }
  return [];
}

/**
 * 시각 t(초)의 한 장면 — 그릴 것 전부. 노드는 먼 것부터.
 * @param {ReturnType<typeof makeGraph>} graph
 * @param {number} t
 * @param {{ width:number, height:number, distance:number, zoom:number }} view
 * @param {{x:number,y:number}} [pointer]  화면 가운데 기준 -1..1
 * @param {{ path?: number[], lit?: number, pulseT?: number }} [scene]  켤 경로와 켠 정도, 신호 시계
 */
export function frame(graph, t, view, pointer = { x: 0, y: 0 }, scene = {}) {
  const path = scene.path || [];
  const litCount = Math.round((scene.lit || 0) * path.length);
  const litNodes = new Set(path.slice(0, litCount));
  const litEdges = new Set();
  for (let i = 1; i < litCount; i++) litEdges.add(path[i - 1] < path[i] ? `${path[i - 1]}-${path[i]}` : `${path[i]}-${path[i - 1]}`);
  const pt = scene.pulseT ?? t;
  const yaw = t * 0.07 + pointer.x * 0.35;
  const pitch = 0.22 + Math.sin(t * 0.05) * 0.08 + pointer.y * 0.25;
  const far = view.distance + 1, nearest = view.distance - 1;
  const fog = (depth) => Math.max(0.1, Math.min(1, 1 - (depth - nearest) / (far - nearest) * 0.9));

  const at = graph.nodes.map((n) => project(rotate(n, yaw, pitch), view));
  const nodes = graph.nodes.map((n, i) => ({ i, p: at[i], n })).filter((o) => o.p)
    .map(({ i, p, n }) => ({ i, x: p.x, y: p.y, depth: -p.depth, r: n.size * p.scale * 1.6, alpha: fog(p.depth), hub: n.hub, lit: litNodes.has(i) }))
    .sort((a, b) => a.depth - b.depth);

  const edges = [];
  const pulses = [];
  graph.edges.forEach(([a, b], k) => {
    const pa = at[a], pb = at[b];
    if (!pa || !pb) return;
    const alpha = fog((pa.depth + pb.depth) / 2) * 0.7;
    const lit = litEdges.has(a < b ? `${a}-${b}` : `${b}-${a}`);
    edges.push({ x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, alpha, lit });
    // 간선 다섯에 하나꼴로 신호가 지나간다. 간선마다 출발 시각이 다르다. 켜진 경로에는 늘 지나간다.
    if (k % 5 === 0 || lit) {
      const phase = (pt * 0.22 + k * 0.137) % 1;
      pulses.push({ x: pa.x + (pb.x - pa.x) * phase, y: pa.y + (pb.y - pa.y) * phase,
                    alpha: Math.min(1, alpha * 2) * Math.sin(phase * Math.PI) + 0.02, r: (lit ? 2.4 : 1.6) * (pa.scale + pb.scale) / 2, lit });
    }
  });
  return { nodes, edges, pulses };
}
