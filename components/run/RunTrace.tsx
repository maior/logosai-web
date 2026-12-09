'use client';

import { fmtMs, stageRows, runSummary } from '@/utils/runView.mjs';
import type { Part } from '@/utils/streaming';

/**
 * 실행 과정 — 계획과 단계, 판정을 그린다. 무엇을 어떻게 묶을지는 utils/runView.mjs 가 정한다.
 * 색만으로 상태를 말하지 않는다: 모든 상태에 글이 붙는다.
 */

const STATUS: Record<string, { label: string; dot: string; text: string }> = {
  queued: { label: '대기', dot: 'border border-ink-faint', text: 'text-ink-mute' },
  running: { label: '실행 중', dot: 'bg-info-ink animate-pulse', text: 'text-info-ink' },
  done: { label: '완료', dot: 'bg-good-ink', text: 'text-ink-dim' },
  failed: { label: '실패', dot: 'bg-crit-ink', text: 'text-crit-ink' },
  abandoned: { label: '다시 계획해 버려짐', dot: 'border border-ink-faint', text: 'text-ink-faint' },
};

/** 단계 목록. detail 이면 하위 질문과 실패 사유까지 보인다. */
export function RunTrace({ parts, detail = false }: { parts: Part[]; detail?: boolean }) {
  const rows = stageRows(parts);
  const plan = parts.find((p) => p.kind === 'plan');
  if (!rows.length && !plan) return null;
  return (
    <div className="space-y-2">
      {detail && plan && plan.kind === 'plan' && plan.reasoning && (
        <p className="text-[12px] text-ink-dim leading-relaxed">{plan.reasoning}</p>
      )}
      <ol className="space-y-1.5">
        {rows.map((row, i) => (
          <li key={i} className="flex gap-2.5">
            <span className="mt-[3px] w-4 shrink-0 text-[11px] font-mono text-ink-mute tabular-nums text-right">{i + 1}</span>
            <div className="min-w-0 flex-1 space-y-1">
              {row.parallel && <p className="text-[10.5px] text-ink-mute">동시에 실행</p>}
              {row.steps.map((s: any, k: number) => {
                const st = STATUS[s.status] || STATUS.queued;
                return (
                  <div key={k} className="min-w-0">
                    <div className="flex items-center gap-2 text-[12px]">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${st.dot}`} />
                      <span className={`font-mono truncate ${s.status === 'abandoned' ? 'text-ink-faint line-through' : 'text-ink-2'}`}>{s.agent}</span>
                      <span className={`shrink-0 ${st.text}`}>{st.label}</span>
                      {s.ms != null && <span className="ml-auto shrink-0 font-mono tabular-nums text-ink-mute">{fmtMs(s.ms)}</span>}
                    </div>
                    {(detail || s.status === 'running') && s.query && (
                      <p className="pl-3.5 text-[11.5px] text-ink-mute leading-relaxed truncate" title={s.query}>{s.query}</p>
                    )}
                    {s.error && <p className="pl-3.5 text-[11.5px] text-crit-ink leading-relaxed break-words">{s.error}</p>}
                  </div>
                );
              })}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

const VERDICT = {
  passed: { mark: '✓', label: '평가 통과', cls: 'text-good-ink border-good-ink/30 bg-good-ink/[0.07]' },
  failed: { mark: '!', label: '평가 미통과', cls: 'text-warn-ink border-warn-ink/35 bg-warn-ink/[0.08]' },
};

/** 답 아래 한 줄: 단계 수 · 걸린 시간 · 판정. 누르면 작업 패널이 열린다. */
export function RunBar({ parts, metadata, onOpen }: { parts: Part[]; metadata?: any; onOpen?: (tab: 'run' | 'verdict') => void }) {
  const s = runSummary(parts, metadata);
  if (!s.steps && !s.verdict) return null;
  const v = s.verdict === 'passed' || s.verdict === 'failed' ? VERDICT[s.verdict] : null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12px]">
      {s.steps > 0 && (
        <button type="button" onClick={() => onOpen?.('run')}
          className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border border-line text-ink-dim hover:text-ink hover:border-line-strong transition-colors">
          <span>에이전트 {s.steps}단계</span>
          {s.failed > 0 && <span className="text-crit-ink">실패 {s.failed}</span>}
          {s.ms != null && <span className="font-mono tabular-nums text-ink-mute">{fmtMs(s.ms)}</span>}
          <span aria-hidden="true" className="text-ink-mute">›</span>
        </button>
      )}
      {v && (
        <button type="button" onClick={() => onOpen?.('verdict')}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition-opacity hover:opacity-80 ${v.cls}`}>
          <span aria-hidden="true">{v.mark}</span>
          <span>{v.label}</span>
          {typeof s.score === 'number' && <span className="font-mono tabular-nums opacity-80">{s.score.toFixed(1)}</span>}
        </button>
      )}
      {s.fallback && <span className="text-ink-mute">정리된 답 대신 전체 결과를 보여 드립니다</span>}
    </div>
  );
}

/** 통과하지 못한 답에는 사유를 답 바로 아래에 붙인다 — 패널을 열지 않아도 보이게. */
export function VerdictNote({ parts }: { parts: Part[] }) {
  const s = runSummary(parts);
  if (s.verdict !== 'failed' || !s.reason) return null;
  return (
    <div className="rounded-lg border border-warn-ink/35 bg-warn-ink/[0.08] px-3 py-2">
      <p className="text-[12px] text-warn-ink font-medium">이 답은 요청에 비춘 평가를 통과하지 못했습니다</p>
      <p className="mt-1 text-[12.5px] text-ink-2 leading-relaxed">{s.reason}</p>
    </div>
  );
}
