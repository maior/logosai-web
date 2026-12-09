'use client';

import { useMemo } from 'react';
import type { KnowledgeGraphData, Part } from '@/utils/streaming';
import { flowLayout, matchGraphNodes } from '@/utils/flowGraph.mjs';
import { fmtMs, resultPreview } from '@/utils/runView.mjs';

/**
 * 실행 흐름 — 질문에서 답까지를 왼쪽에서 오른쪽으로. 그래프 창에서 기존 그래프 아래에 놓인다.
 * 배치와 짝짓기는 utils/flowGraph.mjs 가 정한다. 상자를 고르면 위 그래프의 같은 점이 함께 골라진다.
 */

export interface FlowInput {
  query: string;
  parts: Part[];
  answer: string;
  metadata?: any;
  agentResults?: any[];
}

const STATUS: Record<string, { label: string; dot: string }> = {
  queued: { label: '대기', dot: 'border border-ink-mute' },
  running: { label: '실행 중', dot: 'bg-info-ink' },
  done: { label: '완료', dot: 'bg-good-ink' },
  failed: { label: '실패', dot: 'bg-crit-ink' },
};

export function FlowGraph({ flow: input, graph, selectedNodeId, onSelectNode }: {
  flow: FlowInput;
  graph: KnowledgeGraphData | null;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
}) {
  const flow = useMemo(() => flowLayout(input as any), [input]);
  const match = useMemo(() => matchGraphNodes(flow, graph) as { toNode: Record<string, string>; toBox: Record<string, string> }, [flow, graph]);
  if (!flow) return null;

  const selectedBoxId: string | undefined = selectedNodeId ? match.toBox[selectedNodeId] : undefined;
  const selected = flow.boxes.find((b: any) => b.id === selectedBoxId);
  // 고른 단계가 돌려준 글: 같은 에이전트가 여러 번이면 순서로 맞춘다
  const steps = flow.boxes.filter((b: any) => b.kind === 'step');
  const nth = selected?.kind === 'step' ? steps.filter((b: any) => b.agent === selected.agent).indexOf(selected) : -1;
  const returned = nth >= 0
    ? resultPreview((input.agentResults || []).filter((r) => (r.agent_id || r.agent_name) === selected.agent)[nth], 500)
    : '';

  return (
    <section aria-label="실행 흐름" className="force-dark border-t border-line bg-surface text-ink">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-6 pt-4">
        <h3 className="text-[15px] font-semibold">실행 흐름</h3>
        <p className="text-[12.5px] text-ink-mute">질문에서 답까지, 왼쪽에서 오른쪽으로</p>
        <span className="ml-auto flex flex-wrap items-center gap-2 text-[12px]">
          {flow.verdict === 'passed' && <span className="px-2.5 py-0.5 rounded-full bg-good-ink/10 text-good-ink">평가 통과{typeof flow.score === 'number' ? ` · ${flow.score.toFixed(1)}` : ''}</span>}
          {flow.verdict === 'failed' && <span className="px-2.5 py-0.5 rounded-full bg-warn-ink/10 text-warn-ink">평가 미통과{typeof flow.score === 'number' ? ` · ${flow.score.toFixed(1)}` : ''}</span>}
          {flow.ms != null && <span className="px-2.5 py-0.5 rounded-full border border-line text-ink-dim font-mono tabular-nums">전체 {fmtMs(flow.ms)}</span>}
        </span>
      </div>

      <div className="flex flex-wrap">
        <div className="flex-[1_1_480px] min-w-0 overflow-x-auto px-6 py-4">
          <div className="relative" style={{ width: flow.width, height: flow.height }}>
            {flow.columns.map((c: any, i: number) => (
              <span key={i} className="absolute top-0 text-[11px] text-ink-mute" style={{ left: c.x }}>{c.label}</span>
            ))}
            {flow.columns.filter((c: any) => c.kind === 'stage').map((c: any, i: number) => (
              <span key={i} aria-hidden="true" className="absolute rounded-xl border border-dashed border-line"
                style={{ left: c.x - 8, top: 20, width: c.w + 16, height: flow.height - 22 }} />
            ))}
            <svg aria-hidden="true" className="absolute inset-0 text-ink-mute" width={flow.width} height={flow.height}>
              <defs>
                <marker id="flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M0 0L8 4L0 8z" fill="currentColor" />
                </marker>
              </defs>
              {flow.edges.map((e: any, i: number) => (
                <path key={i} d={e.d} fill="none" stroke="currentColor" strokeWidth={1.3} markerEnd="url(#flow-arrow)"
                  opacity={!selectedBoxId || e.from === selectedBoxId || e.to === selectedBoxId ? 0.9 : 0.3} />
              ))}
            </svg>
            {flow.boxes.map((b: any) => {
              const nodeId: string | undefined = match.toNode[b.id];
              const on = b.id === selectedBoxId;
              const st = STATUS[b.status] || STATUS.done;
              const body = b.kind === 'step' ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${st.dot}`} />
                    <span className="font-mono text-[12px] text-ink truncate">{b.agent}</span>
                  </span>
                  <span className="block text-[11px] text-ink-dim truncate">{b.query || ' '}</span>
                  <span className={`block text-[11px] font-mono tabular-nums ${b.status === 'failed' ? 'text-crit-ink' : 'text-ink-mute'}`}>
                    {st.label}{b.ms != null ? ` · ${fmtMs(b.ms)}` : ''}
                  </span>
                </>
              ) : (
                <>
                  <span className="block text-[12px] text-ink leading-snug line-clamp-2">{b.text || (b.kind === 'answer' ? '답 없음' : '')}</span>
                  {b.kind === 'answer' && b.verdict && (
                    <span className={`block text-[11px] ${b.verdict === 'passed' ? 'text-good-ink' : 'text-warn-ink'}`}>
                      {b.verdict === 'passed' ? '평가 통과' : '평가 미통과'}{typeof b.score === 'number' ? ` · ${b.score.toFixed(1)}` : ''}
                    </span>
                  )}
                </>
              );
              const cls = `absolute flex flex-col justify-center gap-0.5 px-3 rounded-lg border text-left bg-panel transition-colors ${
                on ? 'border-accent-ink ring-1 ring-accent-ink' : b.status === 'failed' ? 'border-crit-ink/60' : 'border-line'}`;
              const style = { left: b.x, top: b.y, width: b.w, height: b.h };
              return nodeId
                ? <button key={b.id} type="button" aria-pressed={on} onClick={() => onSelectNode(on ? null : nodeId)} className={`${cls} hover:border-line-strong`} style={style}>{body}</button>
                : <div key={b.id} className={cls} style={style}>{body}</div>;
            })}
          </div>
          {flow.abandoned > 0 && <p className="mt-2 text-[11.5px] text-ink-mute">다시 계획하면서 버려진 단계 {flow.abandoned}개는 그리지 않았습니다.</p>}
        </div>

        <div className="flex-[1_1_240px] min-w-0 border-l border-line-soft px-5 py-4 text-[12.5px]">
          {selected?.kind === 'step' ? (
            <>
              <h4 className="font-mono text-[13px] text-ink">{selected.agent}</h4>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                <dt className="text-ink-mute">상태</dt><dd className="text-ink-2">{(STATUS[selected.status] || STATUS.done).label}</dd>
                <dt className="text-ink-mute">걸린 시간</dt><dd className="text-ink-2 font-mono tabular-nums">{selected.ms != null ? fmtMs(selected.ms) : '기록 없음'}</dd>
                {selected.query && (<><dt className="text-ink-mute">받은 질문</dt><dd className="text-ink-2 break-words">{selected.query}</dd></>)}
              </dl>
              {selected.error && <p className="mt-2 text-crit-ink break-words">{selected.error}</p>}
              {returned && <p className="mt-3 rounded-lg border border-line bg-panel/60 px-3 py-2 text-ink-2 leading-relaxed whitespace-pre-wrap break-words max-h-48 overflow-y-auto">{returned}</p>}
            </>
          ) : selected?.kind === 'query' ? (
            <><h4 className="text-[13px] text-ink">질문</h4><p className="mt-2 text-ink-2 leading-relaxed break-words">{input.query}</p></>
          ) : (
            <p className="text-ink-mute leading-relaxed">상자나 위 그래프의 점을 누르면 그 에이전트가 받은 질문과 돌려준 글이 여기에 나옵니다. 단계와 시간은 실행 기록에서 가져온 값입니다.</p>
          )}
        </div>
      </div>
    </section>
  );
}
