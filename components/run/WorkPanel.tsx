'use client';

import { useEffect } from 'react';
import type { Message } from '@/hooks/useChat';
import type { KnowledgeGraphData } from '@/utils/streaming';
import { fmtMs, runSummary, storedParts, panelTabs, resultPreview } from '@/utils/runView.mjs';
import { RunTrace } from './RunTrace';
import ArtifactCard from '../ArtifactCard';

export type PanelTab = 'run' | 'verdict' | 'outputs';
const TAB_LABEL: Record<PanelTab, string> = { run: '실행 과정', verdict: '판정', outputs: '산출물' };

/**
 * 작업 패널 — 답 하나가 어떻게 만들어졌는지. 넓은 화면에서는 오른쪽 칸, 좁은 화면에서는 아래에서 올라오는 판.
 * 탭은 내용이 있는 것만 나온다.
 */
export function WorkPanel({ message, tab, onTab, onClose, onShowKnowledgeGraph }: {
  message: Message;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
  onShowKnowledgeGraph?: (data: KnowledgeGraphData) => void;
}) {
  const parts = storedParts(message);
  const tabs = panelTabs(message) as PanelTab[];
  const active = tabs.includes(tab) ? tab : tabs[0];
  const s = runSummary(parts, message.metadata);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!active) return null;
  return (
    <aside aria-label="작업 패널"
      className="fixed inset-x-0 bottom-0 z-30 max-h-[72vh] rounded-t-2xl border-t border-line bg-surface shadow-2xl
                 lg:static lg:z-auto lg:max-h-none lg:w-[400px] lg:shrink-0 lg:rounded-none lg:border-t-0 lg:border-l lg:shadow-none
                 flex flex-col">
      <div className="flex items-center gap-1 px-3 pt-3 pb-2 border-b border-line-soft">
        <div role="tablist" className="flex items-center gap-1">
          {tabs.map((t) => (
            <button key={t} role="tab" aria-selected={t === active} onClick={() => onTab(t)}
              className={`px-3 py-1.5 rounded-lg text-[13px] transition-colors ${t === active ? 'bg-panel text-ink' : 'text-ink-mute hover:text-ink-2'}`}>
              {TAB_LABEL[t]}
            </button>
          ))}
        </div>
        <button onClick={onClose} aria-label="작업 패널 닫기" title="닫기 (Esc)"
          className="ml-auto p-1.5 rounded-lg text-ink-mute hover:text-ink hover:bg-panel transition-colors">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {active === 'run' && (
          <>
            <dl className="grid grid-cols-3 gap-2 text-center">
              {[['단계', String(s.steps)], ['걸린 시간', s.ms != null ? fmtMs(s.ms) : '기록 없음'], ['실패', String(s.failed)]].map(([k, v]) => (
                <div key={k} className="rounded-lg bg-panel/60 px-2 py-2">
                  <dt className="text-[11px] text-ink-mute">{k}</dt>
                  <dd className="mt-0.5 text-[14px] text-ink font-mono tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
            <RunTrace parts={parts} detail />
            {(message.agentResults || []).some((ar) => resultPreview(ar)) && (
              <section className="space-y-2">
                <h4 className="text-[12px] text-ink-mute">에이전트가 돌려준 것</h4>
                {(message.agentResults || []).map((ar, i) => {
                  const text = resultPreview(ar);
                  if (!text) return null;
                  return (
                    <details key={i} className="rounded-lg border border-line-soft">
                      <summary className="cursor-pointer px-3 py-2 text-[12px] font-mono text-ink-2">{ar.agent_id || ar.agent_name}</summary>
                      <p className="px-3 pb-3 text-[12.5px] text-ink-dim leading-relaxed whitespace-pre-wrap break-words">{text}</p>
                    </details>
                  );
                })}
              </section>
            )}
          </>
        )}

        {active === 'verdict' && (
          <div className="space-y-3">
            <div className={`rounded-lg border px-3 py-3 ${s.verdict === 'passed' ? 'border-good-ink/30 bg-good-ink/[0.07]' : 'border-warn-ink/35 bg-warn-ink/[0.08]'}`}>
              <p className={`text-[14px] font-medium ${s.verdict === 'passed' ? 'text-good-ink' : 'text-warn-ink'}`}>
                {s.verdict === 'passed' ? '평가 통과' : '평가 미통과'}
                {typeof s.score === 'number' && <span className="ml-2 font-mono tabular-nums text-[13px] opacity-80">점수 {s.score.toFixed(1)}</span>}
              </p>
              {s.reason && <p className="mt-2 text-[13px] text-ink-2 leading-relaxed">{s.reason}</p>}
            </div>
            <p className="text-[12px] text-ink-mute leading-relaxed">
              최종 답을 처음 요청에 비추어 채점한 결과입니다. 답이 그럴듯한지가 아니라 요청한 것을 했는지를 봅니다.
              {s.fallback && ' 정리된 답이 통과하지 못해 전체 결과를 대신 보여 드렸습니다.'}
            </p>
          </div>
        )}

        {active === 'outputs' && (
          <div className="space-y-3">
            {(message.artifacts || []).map((a: any, i: number) => <ArtifactCard key={i} artifact={a} />)}
            {message.knowledgeGraph && message.knowledgeGraph.nodes?.length > 0 && (
              <button onClick={() => onShowKnowledgeGraph?.(message.knowledgeGraph!)}
                className="w-full text-left rounded-lg border border-line-soft px-3 py-3 hover:border-line-strong transition-colors">
                <p className="text-[13px] text-ink">지식 그래프</p>
                <p className="mt-0.5 text-[12px] text-ink-mute">노드 {message.knowledgeGraph.nodes.length}개 · 눌러서 열기</p>
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
