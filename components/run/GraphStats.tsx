'use client';

import { useMemo } from 'react';
import type { KnowledgeGraphData } from '@/utils/streaming';
import { graphStats } from '@/utils/graphStats.mjs';
import { fmtMs } from '@/utils/runView.mjs';
import { NEO4J_COLORS } from '../KnowledgeGraphViewer';
import type { FlowInput } from './FlowGraph';

/**
 * 그래프 창의 Stats — 이 답이 어떻게 만들어졌는지를 숫자로. 세는 일은 utils/graphStats.mjs 가 한다.
 * 종류의 색은 위 그래프의 점 색과 같다. 글자는 색을 입지 않는다.
 */

const colorOf = (type: string, index: number) =>
  (NEO4J_COLORS.nodes as Record<string, string>)[type] || NEO4J_COLORS.nodeDefaults[index % NEO4J_COLORS.nodeDefaults.length];
const pct = (share: number) => `${Math.round(share * 100)}%`;

function Card({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line-soft bg-panel/40 p-5">
      <h3 className="text-[14px] font-semibold text-ink">{title}</h3>
      {note && <p className="mt-0.5 text-[12px] text-ink-mute">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function GraphStats({ data, flow }: { data: KnowledgeGraphData; flow?: FlowInput | null }) {
  const s = useMemo(() => graphStats(data, flow ? { parts: flow.parts, metadata: flow.metadata } : undefined), [data, flow]);
  const run = s.run;

  const facts: { label: string; value: string; sub?: string; tone?: string }[] = [
    { label: '노드', value: String(s.nodes), sub: `종류 ${s.nodeTypes.length}가지` },
    { label: '관계', value: String(s.edges), sub: `종류 ${s.edgeTypes.length}가지` },
  ];
  if (run) {
    facts.push({ label: '실행 단계', value: String(run.stages), sub: run.parallel ? `그중 ${run.parallel}단계는 동시에` : `에이전트 ${run.steps.length}회` });
    facts.push({ label: '걸린 시간', value: run.ms != null ? fmtMs(run.ms) : '기록 없음', sub: run.failed ? `실패 ${run.failed}회` : '실패 없음' });
    if (run.verdict) {
      facts.push({ label: '평가', value: run.verdict === 'passed' ? '통과' : '미통과',
        sub: typeof run.score === 'number' ? `점수 ${run.score.toFixed(1)}` : undefined, tone: run.verdict === 'passed' ? 'text-good-ink' : 'text-warn-ink' });
    }
  }

  return (
    <div className="force-dark flex-1 overflow-y-auto bg-surface p-6 text-ink">
      {/* 한 줄 요약 — 타일을 늘어놓지 않고 한 띠로 */}
      <dl className="flex flex-wrap rounded-xl border border-line-soft divide-x divide-line-soft">
        {facts.map((f) => (
          <div key={f.label} className="flex-1 min-w-[140px] px-5 py-4">
            <dt className="text-[12px] text-ink-mute">{f.label}</dt>
            <dd className={`mt-1 text-[26px] leading-none font-semibold tabular-nums ${f.tone || 'text-ink'}`}>{f.value}</dd>
            {f.sub && <dd className="mt-1.5 text-[12px] text-ink-dim">{f.sub}</dd>}
          </div>
        ))}
      </dl>

      <div className="mt-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
        {run && (
          <Card title="에이전트별 걸린 시간" note="실행 순서대로. 값은 실행 기록에서 가져옵니다.">
            {run.timed ? (
              <ul className="space-y-2.5">
                {run.steps.map((st: any, i: number) => (
                  <li key={i} className="grid grid-cols-[minmax(0,11rem)_1fr_auto] items-center gap-3 text-[12.5px]">
                    <span className="font-mono text-ink-2 truncate" title={st.agent}>{st.agent}</span>
                    <span className="h-2 rounded-full bg-raised/50">
                      <span className={`block h-2 rounded-full ${st.status === 'failed' ? 'bg-crit-ink' : 'bg-info-ink'}`} style={{ width: `${Math.max(st.ratio * 100, 2)}%` }} />
                    </span>
                    <span className="font-mono tabular-nums text-ink-dim text-right">{st.status === 'failed' ? '실패 · ' : ''}{st.ms != null ? fmtMs(st.ms) : '기록 없음'}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <>
                <p className="text-[12.5px] text-ink-mute leading-relaxed">저장된 대화에는 단계별 시간이 남지 않습니다. 실행한 에이전트만 순서대로 적습니다.</p>
                <ol className="mt-3 flex flex-wrap gap-2 text-[12.5px]">
                  {run.steps.map((st: any, i: number) => <li key={i} className="px-2.5 py-1 rounded-full border border-line font-mono text-ink-2">{i + 1}. {st.agent}</li>)}
                </ol>
              </>
            )}
          </Card>
        )}

        <Card title="노드 종류" note="색은 그래프의 점 색과 같습니다.">
          {s.nodes === 0 ? <p className="text-[12.5px] text-ink-mute">노드가 없습니다.</p> : (
            <>
              <div className="flex h-3 gap-0.5" role="img" aria-label={s.nodeTypes.map((t: any) => `${t.label} ${t.count}`).join(', ')}>
                {s.nodeTypes.map((t: any, i: number) => (
                  <span key={t.type} className="h-3 first:rounded-l-full last:rounded-r-full" style={{ width: `${t.share * 100}%`, background: colorOf(t.type, i) }} />
                ))}
              </div>
              <ul className="mt-4 space-y-1.5 text-[12.5px]">
                {s.nodeTypes.map((t: any, i: number) => (
                  <li key={t.type} className="flex items-center gap-2.5">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: colorOf(t.type, i) }} />
                    <span className="text-ink-2">{t.label}</span>
                    {t.label !== t.type && <span className="font-mono text-[11px] text-ink-mute">{t.type}</span>}
                    <span className="ml-auto font-mono tabular-nums text-ink">{t.count}</span>
                    <span className="w-10 text-right font-mono tabular-nums text-ink-mute">{pct(t.share)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>

        <Card title="연결이 많은 노드" note="들어오는 선과 나가는 선을 합친 수.">
          {s.hubs.length === 0 ? <p className="text-[12.5px] text-ink-mute">이어진 노드가 없습니다.</p> : (
            <ul className="space-y-2 text-[12.5px]">
              {s.hubs.map((h: any) => (
                <li key={h.id} className="flex items-center gap-2.5">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: colorOf(h.type, 0) }} />
                  <span className="min-w-0 flex-1 truncate text-ink-2" title={h.label}>{h.label}</span>
                  <span className="shrink-0 text-ink-mute">들어옴 {h.in} · 나감 {h.out}</span>
                  <span className="w-6 text-right font-mono tabular-nums text-ink">{h.degree}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="관계 종류">
          {s.edges === 0 ? <p className="text-[12.5px] text-ink-mute">관계가 없습니다.</p> : (
            <ul className="space-y-2.5 text-[12.5px]">
              {s.edgeTypes.map((t: any) => (
                <li key={t.type} className="grid grid-cols-[minmax(0,8rem)_1fr_auto] items-center gap-3">
                  <span className="text-ink-2 truncate" title={t.type}>{t.label}</span>
                  <span className="h-2 rounded-full bg-raised/50"><span className="block h-2 rounded-full bg-ink-dim" style={{ width: `${t.share * 100}%` }} /></span>
                  <span className="font-mono tabular-nums text-ink text-right">{t.count}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {(s.isolated > 0 || s.dangling > 0) && (
        <p className="mt-4 text-[12px] text-ink-mute">
          {s.isolated > 0 && `어디에도 이어지지 않은 노드 ${s.isolated}개. `}
          {s.dangling > 0 && `없는 노드를 가리키는 선 ${s.dangling}개(세지 않았습니다).`}
        </p>
      )}
    </div>
  );
}
