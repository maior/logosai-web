'use client';

/**
 * 실행 1건의 **실제 흐름**을 SVG 로 그린다.
 *
 * 🎯 지난번 SVG 는 왜 지워졌나 (커밋 d46c394)
 *   데이터와 무관하게 늘 같은 그림을 그렸다. 파이프라인이 어떻게 흘렀든 화면은
 *   똑같았다 — 정보가 아니라 벽지였다. 그래서 이번 그림은 좌표 한 점까지
 *   `utils/pipelineFlow.mjs` 의 순수 함수가 **실제 이벤트에서 계산**한다.
 *   판정 기준: 다른 실행을 고르면 그림이 달라지는가. (테스트로 고정 —
 *   `node utils/pipelineFlow.test.mjs`)
 *
 * 🎯 애니메이션은 의미가 있을 때만
 *   · 훑기(sweep) — 완료된 실행에서 **한 번만** 지나간다. 이동 속도는 실측 구간
 *     소요에 비례한다(오래 걸린 구간에서 느리게 간다). 끝나면 멈춘다.
 *   · 맥동(pulse) — 마지막 이벤트가 방금 들어온 실행의 **마지막 단계**에만.
 *     "여기서 이어질 수 있다"는 뜻이고, 시간이 지나면 저절로 멎는다.
 *   · 무한 반복 장식은 없다. `prefers-reduced-motion` 이면 전부 끈다.
 *
 * 🎯 병렬은 선언이 아니라 **실측 겹침**에서 그린다
 *   `execution_mode: 'parallel'` 이라 적혀 있어도 실제로는 하나씩 돌 수 있다.
 *   그래서 `agent_started`~`agent_completed` 구간이 정말 겹쳤을 때만 레인을 가른다.
 *   덕분에 "환율은 930ms 에 끝났는데 날씨가 6.5초를 잡고 있었다"가 눈에 보인다.
 *
 * 🎯 색만으로 말하지 않는다
 *   실패=삼각형, FORGE=마름모, 판정=사각형, 정상/미상=원. 색각 이상이나
 *   흑백 출력에서도 실패가 눈에 띄어야 한다. 모든 마크에 라벨이 붙는다.
 *   팔레트는 app/admin/tokens.css 의 검증 통과 세트만 쓴다 — 새 색을 만들지 않는다.
 */

import { useEffect, useMemo, useState } from 'react';
import { layoutFlow, flowCaption, isRecentRun } from '@/utils/pipelineFlow.mjs';

interface FlowEvent { type: string; data: Record<string, unknown>; timestamp: number }

type Tone = 'ok' | 'warn' | 'crit' | 'info' | 'forge' | 'mute';

interface FlowNode {
  id: string; index: number; type: string; known: boolean; icon: string;
  tone: Tone; shape: 'circle' | 'triangle' | 'diamond' | 'square'; dashed: boolean;
  label: string; labelShort: string; detail: string; detailShort: string; title: string;
  x: number; y: number; lane: number; slot: number; ts: number; relMs: number;
  callIndex: number; isCallStart: boolean;
  isStageStart: boolean; stage: number | null; totalStages: number | null; mode: string | null;
}
interface FlowEdge {
  id: string; from: string; to: string; gapMs: number; label: string;
  x1: number; y1: number; x2: number; y2: number; crossesCall: boolean;
}
interface Flow {
  nodes: FlowNode[]; edges: FlowEdge[]; width: number; height: number; maxLane: number;
  totalMs: number | null; maxGapMs: number | null; calls: number; parallel: boolean;
  sweep: { keyPoints: string; keyTimes: string; durMs: number; path: string } | null;
}

/** 의미 → 잉크. tokens.css 의 검증 통과 값만 참조한다. */
const INK: Record<Tone, string> = {
  ok: 'var(--a-good-ink)',
  warn: 'var(--a-warn-ink)',
  crit: 'var(--a-crit-ink)',
  info: 'var(--a-info-ink)',
  forge: 'var(--a-note-ink)',
  mute: 'var(--a-ink-mute)',
};

const R = 11;               // 마크 기본 반지름
const SWEEP_R = 4.5;        // 훑는 점
const LIVE_WINDOW_MS = 15000;

/** 모양별 경로. 전부 같은 시각 크기(R)로 맞춘다. */
function markPath(shape: FlowNode['shape'], x: number, y: number): { el: 'circle' | 'polygon' | 'rect'; attrs: Record<string, string | number> } {
  switch (shape) {
    case 'triangle': {
      const h = R * 1.25;
      return { el: 'polygon', attrs: { points: `${x},${y - h} ${x + h * 0.95},${y + h * 0.72} ${x - h * 0.95},${y + h * 0.72}` } };
    }
    case 'diamond': {
      const d = R * 1.18;
      return { el: 'polygon', attrs: { points: `${x},${y - d} ${x + d},${y} ${x},${y + d} ${x - d},${y}` } };
    }
    case 'square': {
      const s = R * 1.62;
      return { el: 'rect', attrs: { x: x - s / 2, y: y - s / 2, width: s, height: s, rx: 2 } };
    }
    default:
      return { el: 'circle', attrs: { cx: x, cy: y, r: R } };
  }
}

/** 사용자가 움직임을 원치 않으면 그리지 않는다 (숨기는 게 아니라 만들지 않는다). */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => setReduced(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  return reduced;
}

function NodeMark({ node, animate, beginMs }: { node: FlowNode; animate: boolean; beginMs: number }) {
  const ink = INK[node.tone] ?? INK.mute;
  const { el, attrs } = markPath(node.shape, node.x, node.y);
  const common = {
    ...attrs,
    fill: 'var(--a-panel)',
    stroke: ink,
    strokeWidth: 2,
    ...(node.dashed ? { strokeDasharray: '3 3' } : {}),
  } as Record<string, string | number>;

  // 훑는 점이 이 단계를 지나는 순간 마크가 한 번 굵어진다 — 시각이 실측에서 나온다.
  const flash = animate ? (
    <animate
      attributeName="stroke-width"
      values="2;4.5;2"
      dur="0.5s"
      begin={`${Math.round(beginMs)}ms`}
      repeatCount="1"
      fill="remove"
    />
  ) : null;

  if (el === 'circle') return <circle {...common}>{flash}</circle>;
  if (el === 'rect') return <rect {...common}>{flash}</rect>;
  return <polygon {...common}>{flash}</polygon>;
}

export default function PipelineFlow({
  events, nowMs, chainedCalls = 0,
}: {
  events: FlowEvent[];
  nowMs: number;
  /** 이어 붙인 핸드오프 후속 호출 수 — 그림의 출처를 캡션에 밝힌다. */
  chainedCalls?: number;
}) {
  const reduced = usePrefersReducedMotion();
  const flow = useMemo(() => layoutFlow(events) as Flow, [events]);

  const last = flow.nodes[flow.nodes.length - 1];
  const recent = !!last && isRecentRun(last.ts, nowMs, LIVE_WINDOW_MS);
  // 훑기는 "다 지나간 흐름"을 한 번 재생하는 것이다. 아직 이어질 수 있으면 재생하지 않는다.
  const canSweep = !reduced && !!flow.sweep && !recent;
  const canPulse = !reduced && recent;

  // 이벤트가 늘어나면 SMIL 을 다시 태운다 (remount 로 처음부터).
  const animKey = `${flow.nodes.length}:${last?.ts ?? 0}`;

  const beginAt = useMemo(() => {
    if (!flow.sweep) return [];
    const times = flow.sweep.keyTimes.split(';').map(Number);
    return times.map((t) => t * flow.sweep!.durMs);
  }, [flow.sweep]);

  if (flow.nodes.length === 0) return null;

  const ariaSteps = flow.nodes.map((n, i) => {
    const e = flow.edges[i - 1];
    return `${i + 1}. ${n.label}${n.detail ? ` (${n.detail})` : ''}${e ? ` — 앞 단계로부터 ${e.label}` : ''}`;
  }).join(', ');

  return (
    <div>
      <style dangerouslySetInnerHTML={{ __html: PF_CSS }} />

      <div
        style={{
          overflowX: 'auto', overflowY: 'hidden',
          background: 'var(--a-surface)',
          border: '1px solid var(--a-line-soft)',
          borderRadius: 'var(--a-radius-sm)',
        }}
      >
        <svg
          key={animKey}
          width={flow.width}
          height={flow.height}
          viewBox={`0 0 ${flow.width} ${flow.height}`}
          role="img"
          aria-label={`실행 흐름 ${flow.nodes.length}단계: ${ariaSteps}`}
          style={{ display: 'block' }}
        >
          {/* ── 경계선: ACP 호출이 바뀌는 지점 / 워크플로 단계가 바뀌는 지점 ── */}
          {flow.nodes.filter((n) => (n.isCallStart || n.isStageStart) && n.index > 0).map((n) => (
            <g key={`bound-${n.id}`}>
              <line
                x1={n.x - R - 14} y1={12} x2={n.x - R - 14} y2={flow.height - 8}
                stroke="var(--a-line)" strokeWidth={1} strokeDasharray="2 4"
              />
              <text
                x={n.x - R - 10} y={18}
                fontSize={11} fill="var(--a-ink-mute)" letterSpacing=".06em"
              >
                {n.isStageStart && n.stage !== null && n.totalStages !== null
                  ? `단계 ${n.stage + 1}/${n.totalStages}${n.mode ? ` · ${n.mode === 'parallel' ? '병렬' : '순차'}` : ''}`
                  : `호출 ${n.callIndex}`}
              </text>
            </g>
          ))}

          {/* ── 간선: 얇게. 호출 경계를 넘으면 점선. 레인이 갈리면 대각선 ── */}
          {flow.edges.map((e) => {
            // 마크에 파묻히지 않도록 양 끝을 반지름만큼 물린다
            const dx = e.x2 - e.x1, dy = e.y2 - e.y1;
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len, uy = dy / len;
            const sx = e.x1 + ux * (R + 3), sy = e.y1 + uy * (R + 3);
            const tx = e.x2 - ux * (R + 6), ty = e.y2 - uy * (R + 6);
            return (
              <g key={e.id}>
                <line
                  x1={sx} y1={sy} x2={tx} y2={ty}
                  stroke="var(--a-line)" strokeWidth={2}
                  strokeDasharray={e.crossesCall ? '4 4' : undefined}
                />
                {/* 화살촉 — 방향을 색이 아니라 형태로 말한다 */}
                <polygon
                  points={`${tx},${ty} ${tx - ux * 6 - uy * 3.4},${ty - uy * 6 + ux * 3.4} ${tx - ux * 6 + uy * 3.4},${ty - uy * 6 - ux * 3.4}`}
                  fill="var(--a-line)"
                />
                {/* 소요 라벨: 왜곡 없는 사실. 폭은 압축돼도 숫자는 실측 그대로 */}
                <text
                  x={(e.x1 + e.x2) / 2} y={(e.y1 + e.y2) / 2 - 14}
                  textAnchor="middle" fontSize={11}
                  fill={e.gapMs >= 1000 ? 'var(--a-ink-dim)' : 'var(--a-ink-mute)'}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >{e.label}</text>
              </g>
            );
          })}

          {/* ── 훑기: 완료된 흐름을 한 번 재생. 속도 = 실측 구간 소요 ── */}
          {canSweep && flow.sweep && (
            <circle r={SWEEP_R} fill="var(--a-info-ink)" opacity={0.9}>
              <animateMotion
                path={flow.sweep.path}
                keyPoints={flow.sweep.keyPoints}
                keyTimes={flow.sweep.keyTimes}
                calcMode="linear"
                dur={`${flow.sweep.durMs}ms`}
                repeatCount="1"
                fill="freeze"
              />
              <animate attributeName="opacity" values="0.9;0.9;0" keyTimes="0;0.92;1"
                dur={`${flow.sweep.durMs}ms`} repeatCount="1" fill="freeze" />
            </circle>
          )}

          {/* ── 노드 ── */}
          {flow.nodes.map((n, i) => {
            const ink = INK[n.tone] ?? INK.mute;
            const isLast = i === flow.nodes.length - 1;
            return (
              <g key={n.id}>
                <title>{`${n.title}${n.known ? '' : ' (미해석 이벤트 타입)'}`}</title>

                {/* 맥동: 방금 들어온 실행의 마지막 단계에만. 저절로 멎는다 */}
                {canPulse && isLast && (
                  <circle cx={n.x} cy={n.y} r={R} fill="none" stroke={ink} strokeWidth={1.5} opacity={0.6}>
                    <animate attributeName="r" values={`${R};${R + 11}`} dur="1.8s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.55;0" dur="1.8s" repeatCount="indefinite" />
                  </circle>
                )}

                <NodeMark node={n} animate={canSweep} beginMs={beginAt[i] ?? 0} />

                {/* 라벨 1줄: 무슨 단계인가 */}
                <text
                  x={n.x} y={n.y + R + 17} textAnchor="middle" fontSize={11}
                  fill={ink} fontWeight={600}
                >
                  <tspan aria-hidden>{n.icon} </tspan>{n.labelShort}
                </text>
                {/* 라벨 2줄: 누가/무엇이 */}
                {n.detailShort && (
                  <text
                    x={n.x} y={n.y + R + 31} textAnchor="middle" fontSize={11}
                    fill="var(--a-ink-dim)"
                  >{n.detailShort}</text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* ── 그림의 출처와 한계를 글로 남긴다 ── */}
      <p style={{
        margin: '6px 0 0', fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', lineHeight: 1.6,
      }}>
        {flowCaption(flow)}
        {chainedCalls > 0 && ` · 핸드오프 후속 ${chainedCalls}회를 이어 붙였습니다`}
      </p>
      <p style={{
        margin: '2px 0 0', fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', lineHeight: 1.6,
      }}>
        가로 간격은 실측 소요를 따르되 라벨이 겹치지 않도록 최소 폭을 둡니다 — 정확한 값은 간선 위 숫자입니다.
        {canPulse && ' 마지막 단계가 맥동하는 것은 방금 이벤트가 들어왔다는 뜻이며, ACP 는 완료 이벤트를 내보내지 않아 끝났는지는 알 수 없습니다.'}
        {reduced && ' (움직임 최소화 설정이 감지되어 애니메이션을 끕니다.)'}
      </p>

      {/* ── 범례: 색 단독으로 정보를 전달하지 않는다는 약속의 실물 ── */}
      <div style={{
        display: 'flex', flexWrap: 'wrap', gap: 'var(--a-s3)', marginTop: 6,
      }}>
        {([
          ['circle', 'ok', '정상 단계'],
          ['triangle', 'crit', '실행 실패'],
          ['square', 'warn', '공백 판정'],
          ['diamond', 'forge', 'FORGE 계열'],
          ['circle', 'mute', '미해석 타입(점선)'],
        ] as [FlowNode['shape'], Tone, string][]).map(([shape, tone, text]) => (
          <span key={text} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <svg width={16} height={16} aria-hidden>
              {(() => {
                const { el, attrs } = markPath(shape, 8, 8);
                const p = { ...attrs, fill: 'none', stroke: INK[tone], strokeWidth: 1.6,
                  ...(tone === 'mute' ? { strokeDasharray: '2 2' } : {}) } as Record<string, string | number>;
                const scaled = el === 'circle' ? { ...p, r: 5 } : p;
                if (el === 'circle') return <circle {...scaled} />;
                if (el === 'rect') return <rect {...shrinkRect(p)} />;
                return <polygon {...shrinkPoly(p)} />;
              })()}
            </svg>
            <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>{text}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** 범례용 축소 — 본문 마크(R=11)를 16px 상자에 맞춘다. */
function shrinkRect(p: Record<string, string | number>) {
  const s = 9;
  return { ...p, x: 8 - s / 2, y: 8 - s / 2, width: s, height: s, rx: 1.5 };
}
function shrinkPoly(p: Record<string, string | number>) {
  const pts = String(p.points).split(' ').map((pair) => {
    const [x, y] = pair.split(',').map(Number);
    return `${8 + (x - 8) * 0.45},${8 + (y - 8) * 0.45}`;
  }).join(' ');
  return { ...p, points: pts };
}

/**
 * SVG 안에서는 CSS 변수 상속이 필요하고, 텍스트는 시스템 폰트를 따라야 한다.
 * 파일 하나로 자족하도록 여기 둔다 (tokens.css 는 공용이라 건드리지 않는다).
 */
const PF_CSS = `
svg text { font-family: inherit; }
@media (prefers-reduced-motion: reduce) {
  svg animate, svg animateMotion { animation-play-state: paused; }
}
`;
