/**
 * 파이프라인 실행 1건 → SVG 흐름도 레이아웃 (순수 함수).
 *
 * 🎯 이 파일이 존재하는 이유 (2026-08-03)
 *   직전 커밋(d46c394)에서 장식용 SVG 다이어그램을 **지웠다**. 데이터와 무관하게
 *   늘 같은 그림을 그렸기 때문이다 — 그건 정보가 아니라 벽지였다.
 *   그래서 여기서 되살리는 그림은 **전부 실제 이벤트에서 유도**한다:
 *
 *     노드 개수·종류  ← 그 실행에서 실제로 발생한 이벤트
 *     노드 사이 거리  ← 실제 소요 시간 (아래 '가로축' 절)
 *     노드 모양       ← 이벤트의 의미(정상/실패/FORGE/미상)
 *     애니메이션 속도 ← 실제 구간 소요 (keyTimes 를 실측에서 만든다)
 *
 *   판정 기준은 하나다 — **다른 실행을 고르면 그림이 달라지는가.**
 *   실측(2026-08-03): 명시 지정 호출은 두 이벤트가 같은 밀리초에 찍혀 최소 폭,
 *   분류기가 도는 auto-select 호출은 1.98초가 걸려 최대 폭까지 늘어난다.
 *
 * 🎯 가로축 = 시간. 축은 하나뿐이다.
 *   다만 순수 선형이면 1ms 간격 노드가 겹쳐 읽을 수 없다. 그래서
 *   **최소 폭을 보장한 단조 스케일**을 쓴다(간격이 크면 반드시 더 넓다).
 *   왜곡을 숨기지 않으려고 각 간선에 **실측 소요를 그대로 라벨**로 적는다.
 *
 * 🎯 모르는 이벤트 타입이 와도 깨지지 않는다.
 *   `/stream/multi` 계열 이벤트가 곧 추가된다. 알 수 없는 타입은
 *   중립(mute) 점선 원 + 원본 type 을 라벨로 표시한다 (metaFor 계약).
 */

import { describeEvent, metaFor, formatDuration, EVENT_META } from './pipelineEvents.mjs';

/** 기하 상수. 컴포넌트가 아니라 여기서 정한다 — 레이아웃은 테스트로 고정한다. */
export const FLOW_GEOM = {
  padX: 34,        // 좌우 여백 (첫/마지막 노드 라벨이 잘리지 않을 만큼)
  rowY: 58,        // 노드 중심선
  height: 150,     // SVG 총 높이 (소요 라벨 + 노드 + 2줄 라벨)
  nodeR: 13,       // 노드 반지름(원 기준). 다른 모양도 이 크기에 맞춘다
  // 간선 최소 폭. 66 이었을 때 한글 라벨이 3글자까지 잘려 읽을 수 없었다
  // ('📥 질의 …'). 한글 8자(88px)가 들어갈 폭을 하한으로 잡는다.
  minEdge: 104,
  maxEdge: 240,    // 간선 최대 폭 — 넘으면 가로 스크롤이 감당한다
  // 병렬 레인 간격. 라벨 둘째 줄 기준선이 노드 중심 +31, 아래 레인 노드 윗변이
  // laneH-11 이므로 62 이어야 겹치지 않는다 (52 는 같은 x 에서 스칠 수 있었다).
  laneH: 62,
};

/**
 * 실제로 동시에 돈 에이전트를 레인으로 가른다.
 *
 * 🎯 **선언이 아니라 실측에서 유도한다.** `execution_mode: 'parallel'` 이라고
 *    적혀 있어도 실제로는 하나씩 돌 수 있다. 그래서 `agent_started` ~
 *    `agent_completed|agent_failed` 구간이 **겹쳤는지**를 직접 본다.
 *    겹친 적이 없으면 레인을 만들지 않는다 — 한 줄 그대로다.
 *
 * @returns {{lanes: Map<number, number>, maxLane: number}} 이벤트 인덱스 → 레인
 */
export function assignLanes(sorted) {
  const openBy = new Map();   // agent_id → {lane, indices[]}
  const lanes = new Map();
  let used = new Set();
  let peak = 0;

  const CLOSE = new Set(['agent_completed', 'agent_failed']);
  const spans = [];

  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    const id = typeof e?.data?.agent_id === 'string' ? e.data.agent_id : '';
    if (!id) continue;
    if (e.type === 'agent_started') {
      let lane = 1;
      while (used.has(lane)) lane += 1;
      used.add(lane);
      peak = Math.max(peak, used.size);
      const span = { lane, indices: [i] };
      openBy.set(id, span);
      spans.push(span);
    } else if (CLOSE.has(e.type) && openBy.has(id)) {
      const span = openBy.get(id);
      span.indices.push(i);
      used.delete(span.lane);
      openBy.delete(id);
    }
  }

  // 동시에 둘 이상 열린 적이 없으면 한 줄로 둔다 (평소 화면을 흔들지 않는다).
  if (peak < 2) return { lanes, maxLane: 0 };

  let maxLane = 0;
  for (const span of spans) {
    for (const i of span.indices) lanes.set(i, span.lane);
    maxLane = Math.max(maxLane, span.lane);
  }
  return { lanes, maxLane };
}

/** 애니메이션 길이 하한/상한 (ms). 실제 소요에 비례하되 무한정 늘어나지 않게. */
const SWEEP_MIN = 700;
const SWEEP_MAX = 3200;
/** 실측 리듬 : 균등 = 3 : 1. 균등 성분이 있어야 keyTimes 가 항상 증가한다. */
const SWEEP_BLEND = 0.25;

/**
 * 11px 기준 글자 폭(px). **한글은 영문의 두 배 가까이 넓다** —
 * 한 값(6.4px)으로 잡았더니 "에이전트 선택" 같은 라벨이 안 잘려 옆 노드를 덮었다.
 */
const CHAR_PX_WIDE = 11;   // 한글·한자·전각
const CHAR_PX_NARROW = 6.2; // 영문·숫자·기호
/** 이모지 아이콘이 첫 줄 앞에 붙는다 — 그만큼 미리 뺀다. */
const ICON_PX = 16;

const WIDE_RE = /[ᄀ-ᇿ㄰-㆏가-힯　-〿＀-｠一-鿿぀-ヿ]/;
const charPx = (ch) => (WIDE_RE.test(ch) ? CHAR_PX_WIDE : CHAR_PX_NARROW);

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clamp = (lo, hi, v) => Math.min(hi, Math.max(lo, v));

/**
 * 의미(tone) → 마크 모양.
 * **색만으로 구분하지 않는다** — 색각 이상·흑백 인쇄에서도 실패가 눈에 띄어야 한다.
 */
export const SHAPE_BY_TONE = {
  crit: 'triangle',  // 실패 — 경고 삼각형
  warn: 'square',    // 판정/분석 단계
  forge: 'diamond',  // FORGE 계열(생성·등록·개선)
  ok: 'circle',
  info: 'circle',
  mute: 'circle',    // 알 수 없는 타입 — dashed 로 한 번 더 구분한다
};

export function shapeForTone(tone) {
  return SHAPE_BY_TONE[tone] || 'circle';
}

/** 실제 글자 폭으로 자른다. 자른 사실을 '…' 로 명시한다(원문은 title 로 준다). */
export function measureText(text) {
  let w = 0;
  for (const ch of String(text ?? '')) w += charPx(ch);
  return w;
}

export function truncateToWidth(text, px) {
  const s = String(text ?? '');
  const limit = Math.max(CHAR_PX_WIDE * 2, px);
  if (measureText(s) <= limit) return s;
  const ellipsis = CHAR_PX_WIDE; // '…' 도 전각 폭을 차지한다
  let w = 0;
  let out = '';
  for (const ch of s) {
    const next = w + charPx(ch);
    if (next + ellipsis > limit) break;
    out += ch;
    w = next;
  }
  return `${out}…`;
}

/**
 * "아직 이어질 수 있는 실행"인가.
 *
 * ⚠️ ACP 는 완료 이벤트를 내보내지 않는다. 따라서 "진행 중"을 단정할 수 없다.
 *    최근 수신 여부만 말할 수 있다 — 화면 문구도 그렇게 쓴다.
 */
export function isRecentRun(lastEventSec, nowMs, windowMs = 15000) {
  const t = num(lastEventSec);
  if (t === null || !Number.isFinite(nowMs)) return false;
  const age = nowMs - t * 1000;
  return age >= 0 ? age <= windowMs : true; // 시계 오차로 미래면 최신으로 본다
}

/**
 * 기준 run 과 그 뒤에 이어 붙은 핸드오프 후속 run 들의 이벤트를 하나로 잇는다.
 * 다단계 워크플로는 ACP 호출이 여러 번이라 run 이 쪼개져 있는데,
 * 사람이 보고 싶은 건 "한 요청이 어떻게 흘렀나" 하나다.
 *
 * @param {Array} runs  groupRuns() 결과 (시간 오름차순)
 * @param {number} index 기준 run 의 위치
 */
export function chainRunEvents(runs, index) {
  const list = Array.isArray(runs) ? runs : [];
  const base = list[index];
  if (!base) return { events: [], chained: 0 };
  const events = [...(base.events || [])];
  let chained = 0;
  for (let i = index + 1; i < list.length; i++) {
    if (!list[i]?.handoff) break;
    events.push(...(list[i].events || []));
    chained += 1;
  }
  return { events, chained };
}

/**
 * 이벤트 배열 → SVG 좌표.
 *
 * @returns {{
 *   nodes: Array, edges: Array, width: number, height: number,
 *   totalMs: number|null, maxGapMs: number|null, calls: number,
 *   sweep: {keyPoints: string, keyTimes: string, durMs: number, x1: number, x2: number, y: number}|null
 * }}
 */
export function layoutFlow(events, opts = {}) {
  const g = { ...FLOW_GEOM, ...(opts.geom || {}) };
  const list = (Array.isArray(events) ? events : [])
    .filter((e) => e && typeof e === 'object')
    .slice()
    .sort((a, b) => (num(a.timestamp) ?? 0) - (num(b.timestamp) ?? 0));

  const empty = {
    nodes: [], edges: [], width: g.padX * 2, height: g.height, maxLane: 0,
    totalMs: null, maxGapMs: null, calls: 0, parallel: false, sweep: null,
  };
  if (list.length === 0) return empty;

  const ts = list.map((e) => num(e.timestamp) ?? 0);
  const t0 = ts[0];

  // ── 간격(ms) → 간선 폭. 최대 간격이 최대 폭을 가져간다(실행 내부 상대 스케일) ──
  const gaps = [];
  for (let i = 1; i < list.length; i++) gaps.push(Math.max(0, (ts[i] - ts[i - 1]) * 1000));
  const maxGap = gaps.length ? Math.max(...gaps) : 0;
  const lengths = gaps.map((ms) => (maxGap > 0
    ? g.minEdge + (g.maxEdge - g.minEdge) * (ms / maxGap)
    : g.minEdge));

  const xs = [g.padX];
  for (const len of lengths) xs.push(xs[xs.length - 1] + len);

  // ── 병렬 레인 (실측 겹침에서 유도) ──
  const { lanes, maxLane } = assignLanes(list);

  // ── 노드 ──
  let call = 0;
  const nodes = list.map((evt, i) => {
    const d = describeEvent(evt);
    const meta = metaFor(evt.type);
    const isCallStart = evt.type === 'query_received';
    if (isCallStart) call += 1;
    // 라벨은 노드 중심에 **가운데 정렬**이라, 좌우로 같은 폭만큼 뻗는다.
    // 따라서 쓸 수 있는 폭은 좌우 여유의 **합이 아니라 작은 쪽의 두 배**다.
    // (합으로 잡았더니 앞이 넓고 뒤가 좁은 노드의 라벨이 다음 노드를 덮었다 —
    //  실측: 2.6초 뒤에 <1ms 로 붙은 agent_selected 두 개가 겹쳐 보였다)
    const left = i > 0 ? lengths[i - 1] / 2 : g.padX;
    const right = i < lengths.length ? lengths[i] / 2 : g.padX;
    const slot = Math.max(g.minEdge * 0.9, Math.min(left, right) * 2 - 8);
    // ⚠️ tone 은 타입이 아니라 **그 이벤트의 데이터**에서 온다.
    //    agent_completed 는 success:false 를 싣고 오므로, 타입만 보고 초록으로
    //    칠하면 실패한 완료가 성공처럼 보인다 (describeEvent 가 판정한다).
    const tone = d.tone || meta.tone;
    return {
      id: `n${i}`,
      index: i,
      type: evt.type,
      // 아직 이름을 모르는 타입인가 — 화면에서 "미해석" 임을 밝히기 위한 플래그
      known: Object.prototype.hasOwnProperty.call(EVENT_META, evt.type),
      icon: meta.icon,
      tone,
      shape: shapeForTone(tone),
      dashed: tone === 'mute',
      label: meta.label,
      labelShort: truncateToWidth(meta.label, slot - ICON_PX),
      detail: d.headline || '',
      detailShort: truncateToWidth(d.headline || '', slot),
      title: [meta.label, d.headline].filter(Boolean).join(' — '),
      x: xs[i],
      lane: lanes.get(i) ?? 0,
      y: g.rowY + (lanes.get(i) ?? 0) * g.laneH,
      slot,
      ts: ts[i],
      relMs: (ts[i] - t0) * 1000,
      callIndex: call,
      isCallStart,
      // 다단계 워크플로의 단계 경계 (멀티 경로에서만 나온다)
      isStageStart: evt.type === 'stage_started',
      stage: num(evt.data?.stage),
      totalStages: num(evt.data?.total_stages),
      mode: typeof evt.data?.mode === 'string' ? evt.data.mode
        : typeof evt.data?.execution_mode === 'string' ? evt.data.execution_mode : null,
    };
  });

  // ── 간선 ──
  const edges = gaps.map((ms, i) => ({
    id: `e${i}`,
    from: nodes[i].id,
    to: nodes[i + 1].id,
    gapMs: ms,
    // 0.4ms 를 '0ms' 로 적으면 "즉시"로 읽힌다. 잰 값 그대로가 아니면 그렇게 쓴다.
    label: ms === 0 ? '0ms' : ms < 1 ? '<1ms' : formatDuration(ms),
    x1: nodes[i].x,
    y1: nodes[i].y,
    x2: nodes[i + 1].x,
    y2: nodes[i + 1].y,
    // 호출 경계를 넘는 간선 = 다른 ACP 호출로 넘어가는 지점
    crossesCall: nodes[i + 1].isCallStart,
  }));

  const totalMs = list.length >= 2 ? (ts[ts.length - 1] - t0) * 1000 : null;

  // ── 훑기(sweep) 타이밍: 실제 구간 소요를 그대로 재생한다 ──
  //    경로는 노드를 잇는 꺾은선(레인이 갈리면 대각선). keyPoints 는 **경로 길이**
  //    비율이라야 점이 노드 위에 정확히 얹힌다 — x 비율로 하면 레인이 있을 때 어긋난다.
  //    keyTimes 는 실측 시간 비율. 다만 간격 0 구간에서 값이 같아지면 SMIL 이
  //    흔들리므로 균등 성분을 25% 섞어 항상 증가하게 만든다(리듬은 유지).
  let sweep = null;
  if (nodes.length >= 2) {
    const segLen = nodes.slice(1).map((n, i) => Math.hypot(n.x - nodes[i].x, n.y - nodes[i].y));
    const total = segLen.reduce((a, b) => a + b, 0);
    let acc = 0;
    const keyPoints = [0];
    for (const len of segLen) { acc += len; keyPoints.push(total > 0 ? acc / total : 0); }
    const n = nodes.length - 1;
    const keyTimes = ts.map((t, i) => {
      const uniform = i / n;
      const real = totalMs && totalMs > 0 ? ((t - t0) * 1000) / totalMs : uniform;
      return real * (1 - SWEEP_BLEND) + uniform * SWEEP_BLEND;
    });
    sweep = {
      keyPoints: keyPoints.map((v) => round4(v)).join(';'),
      keyTimes: keyTimes.map((v) => round4(v)).join(';'),
      durMs: Math.round(clamp(SWEEP_MIN, SWEEP_MAX, SWEEP_MIN + (totalMs ?? 0) * 0.35)),
      path: `M ${nodes.map((nd) => `${round4(nd.x)},${round4(nd.y)}`).join(' L ')}`,
    };
  }

  return {
    nodes,
    edges,
    width: Math.round(xs[xs.length - 1] + g.padX),
    height: g.height + maxLane * g.laneH,
    maxLane,
    totalMs,
    maxGapMs: gaps.length ? maxGap : null,
    calls: call,
    // 실제로 겹쳐 돈 에이전트가 있었는가 (선언이 아니라 실측)
    parallel: maxLane > 0,
    sweep,
  };
}

function round4(v) {
  const r = Math.round(v * 10000) / 10000;
  return Number.isFinite(r) ? r : 0;
}

/**
 * 흐름도 아래에 붙일 한 줄 설명 — 이 그림이 무엇에서 나왔는지 말한다.
 * 그림만 두면 "왜 이렇게 생겼나"를 다시 묻게 된다.
 */
export function flowCaption(flow) {
  if (!flow || flow.nodes.length === 0) return '표시할 이벤트가 없습니다';
  const parts = [`단계 ${flow.nodes.length}개`];
  if (flow.calls > 1) parts.push(`ACP 호출 ${flow.calls}회`);
  if (flow.parallel) parts.push(`에이전트 ${flow.maxLane}개가 실제로 겹쳐 돌았습니다 — 레인으로 갈랐습니다`);
  if (flow.totalMs !== null) parts.push(`관측 구간 ${formatDuration(flow.totalMs)}`);
  else parts.push('구간 측정 불가 (이벤트 1개)');
  if (flow.maxGapMs !== null && flow.maxGapMs > 0) {
    parts.push(`가장 긴 간격 ${formatDuration(flow.maxGapMs)} — 가로 폭이 여기에 맞춰집니다`);
  } else if (flow.maxGapMs === 0) {
    parts.push('모든 간격이 1ms 미만이라 폭은 균등합니다');
  }
  return parts.join(' · ');
}
