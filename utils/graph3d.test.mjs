/**
 * 랜딩 배경의 3D 그래프 — 배치·회전·투영(순수 함수) 시험.
 * 실행: node utils/graph3d.test.mjs
 *
 * 화면은 캔버스가 그리지만, 어디에 무엇을 그릴지는 여기서 정한다.
 */
import assert from 'node:assert';
import { makeGraph, rotate, project, frame, planPath, sceneFor, SCENES } from './graph3d.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const VIEW = { width: 1200, height: 700, distance: 3.2, zoom: 1 };

t('같은 씨앗이면 같은 그래프, 다른 씨앗이면 다른 그래프', () => {
  assert.deepStrictEqual(makeGraph(40, 7), makeGraph(40, 7));
  assert.notDeepStrictEqual(makeGraph(40, 7).nodes, makeGraph(40, 8).nodes);
});

t('노드는 요청한 수만큼이고 모두 반지름 1 안에 있다', () => {
  const g = makeGraph(60, 1);
  assert.strictEqual(g.nodes.length, 60);
  for (const n of g.nodes) assert.ok(Math.hypot(n.x, n.y, n.z) <= 1 + 1e-9);
});

t('간선은 실제 노드를 잇고, 자기 자신·중복이 없고, 모든 노드가 하나 이상 이어져 있다', () => {
  const g = makeGraph(60, 1);
  const seen = new Set(); const touched = new Set();
  for (const [a, b] of g.edges) {
    assert.ok(a !== b && a >= 0 && b >= 0 && a < 60 && b < 60);
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    assert.ok(!seen.has(key), `중복 ${key}`); seen.add(key);
    touched.add(a); touched.add(b);
  }
  assert.strictEqual(touched.size, 60);
  assert.ok(g.edges.length >= 60 && g.edges.length <= 60 * 4);
});

t('회전은 원점까지의 거리를 바꾸지 않고, 0 도 회전은 제자리다', () => {
  const p = { x: 0.3, y: -0.5, z: 0.7 };
  const q = rotate(p, 1.1, 0.4);
  assert.ok(near(Math.hypot(q.x, q.y, q.z), Math.hypot(p.x, p.y, p.z)));
  const same = rotate(p, 0, 0);
  assert.ok(near(same.x, p.x) && near(same.y, p.y) && near(same.z, p.z));
  assert.ok(!near(q.x, p.x));                          // 대조군: 실제로 움직였다
});

t('원점은 화면 가운데에 투영되고, 가까운 점이 더 크게 보인다', () => {
  const c = project({ x: 0, y: 0, z: 0 }, VIEW);
  assert.ok(near(c.x, 600) && near(c.y, 350));
  const front = project({ x: 0.5, y: 0, z: 0.8 }, VIEW);
  const back = project({ x: 0.5, y: 0, z: -0.8 }, VIEW);
  assert.ok(front.scale > back.scale);
  assert.ok(front.x - 600 > back.x - 600);             // 같은 x 라도 가까우면 가운데서 더 멀다
});

t('카메라 뒤의 점은 그리지 않는다', () => {
  assert.strictEqual(project({ x: 0, y: 0, z: 5 }, VIEW), null);
  assert.ok(project({ x: 0, y: 0, z: 1 }, VIEW) !== null);
});

t('한 장면: 노드는 먼 것부터 정렬되고, 멀수록 흐리다', () => {
  const f = frame(makeGraph(50, 3), 0.8, VIEW);
  assert.strictEqual(f.nodes.length, 50);
  for (let i = 1; i < f.nodes.length; i++) assert.ok(f.nodes[i - 1].depth <= f.nodes[i].depth);
  const far = f.nodes[0], close = f.nodes[f.nodes.length - 1];
  assert.ok(close.alpha > far.alpha);
  assert.ok(f.nodes.every((n) => n.alpha > 0 && n.alpha <= 1 && n.r > 0));
  assert.ok(f.edges.length > 0 && f.edges.every((e) => e.alpha > 0 && e.alpha <= 1));
});

t('시간이 흐르면 장면이 돈다 — 같은 시각이면 같은 장면', () => {
  const g = makeGraph(30, 5);
  assert.deepStrictEqual(frame(g, 1.5, VIEW), frame(g, 1.5, VIEW));
  assert.notDeepStrictEqual(frame(g, 1.5, VIEW).nodes[0], frame(g, 4.5, VIEW).nodes[0]);
});

t('포인터 위치에 따라 장면이 기운다', () => {
  const g = makeGraph(30, 5);
  const a = frame(g, 1, VIEW, { x: 0, y: 0 });
  const byId = (f) => [...f.nodes].sort((p, q) => p.i - q.i);
  const side = byId(frame(g, 1, VIEW, { x: 0.8, y: 0 }));      // 좌우로만 — 좌우 기울기를 따로 본다
  const up = byId(frame(g, 1, VIEW, { x: 0, y: -0.5 }));       // 위아래로만
  assert.notDeepStrictEqual(byId(a).map((n) => n.x), side.map((n) => n.x));
  assert.notDeepStrictEqual(byId(a).map((n) => n.y), up.map((n) => n.y));
});

t('신호는 간선 위를 따라 움직인다', () => {
  const g = makeGraph(30, 5);
  const f = frame(g, 2.25, VIEW);
  assert.ok(f.pulses.length > 0);
  for (const p of f.pulses) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && p.alpha > 0);
});

// ── 스크롤에 따라 바뀌는 장면 ────────────────────────────────────────────────
t('계획 경로는 실제 간선을 따라가고 같은 노드를 두 번 지나지 않는다', () => {
  const g = makeGraph(150, 20261209);
  const path = planPath(g, 7);
  assert.strictEqual(path.length, 7);
  assert.strictEqual(new Set(path).size, 7);
  const has = new Set(g.edges.map(([a, b]) => (a < b ? `${a}-${b}` : `${b}-${a}`)));
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    assert.ok(has.has(a < b ? `${a}-${b}` : `${b}-${a}`), `${a}-${b} 는 간선이 아니다`);
  }
  assert.deepStrictEqual(planPath(g, 7), path);            // 같은 그래프면 같은 경로
});

t('장면 이름마다 값이 다 있고, 모르는 이름은 첫 화면 장면이다', () => {
  for (const name of ['hero', 'plan', 'check', 'ask', 'run', 'grade', 'proof', 'asks', 'close']) {
    const sc = sceneFor(name);
    for (const k of ['shift', 'zoom', 'lit', 'energy', 'dim']) assert.ok(Number.isFinite(sc[k]), `${name}.${k}`);
    assert.ok(sc.dim > 0 && sc.dim <= 1 && sc.lit >= 0 && sc.lit <= 1);
  }
  assert.deepStrictEqual(sceneFor('no-such-scene'), SCENES.hero);
  assert.strictEqual(sceneFor('hero').lit, 0);              // 첫 화면에는 아직 계획이 없다
  assert.ok(sceneFor('run').energy > sceneFor('ask').energy);   // 실행 중에는 신호가 빨라지고, 묻는 동안은 잦아든다
  assert.strictEqual(sceneFor('grade').tint, 'good');
  assert.ok(sceneFor('proof').dim < sceneFor('hero').dim);  // 글이 많은 절에서는 물러난다
});

t('경로를 켠 만큼만 노드와 간선에 불이 들어온다', () => {
  const g = makeGraph(150, 20261209);
  const path = planPath(g, 7);
  const lit = (amount) => frame(g, 3, VIEW, { x: 0, y: 0 }, { path, lit: amount });
  assert.strictEqual(lit(0).nodes.filter((n) => n.lit).length, 0);
  assert.strictEqual(lit(0).edges.filter((e) => e.lit).length, 0);
  assert.strictEqual(lit(1).nodes.filter((n) => n.lit).length, 7);
  assert.strictEqual(lit(1).edges.filter((e) => e.lit).length, 6);
  const half = lit(0.5);
  assert.ok(half.nodes.filter((n) => n.lit).length > 0 && half.nodes.filter((n) => n.lit).length < 7);
  assert.deepStrictEqual(lit(1).nodes.filter((n) => n.lit).map((n) => n.i).sort((a, b) => a - b), [...path].sort((a, b) => a - b));
});

t('장면을 주지 않으면 예전과 같은 장면이다', () => {
  const g = makeGraph(30, 5);
  const a = frame(g, 1.5, VIEW), b = frame(g, 1.5, VIEW, { x: 0, y: 0 }, {});
  assert.deepStrictEqual(a.nodes.map((n) => [n.x, n.y]), b.nodes.map((n) => [n.x, n.y]));
  assert.ok(a.nodes.every((n) => !n.lit));
});

t('가운데를 옮기면 장면 전체가 그만큼 옮겨진다', () => {
  const c = project({ x: 0, y: 0, z: 0 }, { ...VIEW, cx: 900 });
  assert.ok(near(c.x, 900) && near(c.y, 350));
});

t('신호 시계를 따로 주면 신호만 움직이고 노드는 그대로다', () => {
  const g = makeGraph(30, 5);
  const a = frame(g, 2, VIEW, { x: 0, y: 0 }, { pulseT: 2 }), b = frame(g, 2, VIEW, { x: 0, y: 0 }, { pulseT: 9.3 });
  assert.deepStrictEqual(a.nodes, b.nodes);
  assert.notDeepStrictEqual(a.pulses.map((p) => p.x), b.pulses.map((p) => p.x));
});

if (fail.length) { console.error(`graph3d: ${pass} 통과, ${fail.length} 실패`); for (const f of fail) console.error('  ✗ ' + f); process.exit(1); }
console.log(`graph3d: ${pass} 통과`);
