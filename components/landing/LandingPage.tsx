'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { GoogleIcon } from './GoogleIcon';
import { Graph3D } from './Graph3D';
import { HERO, RUN, MISS, STAGES, ASKS, FOUNDATIONS, ROSTER, CLOSING, MODELS, RUN_NOTES } from './content.mjs';

/**
 * 랜딩 — 3D 그래프가 무대다. 스크롤하면 그래프가 요청 하나의 일생을 보여 준다
 * (계획 → 검사 → 묻기 → 실행 → 채점). 글은 그 위에 유리판으로 얹는다.
 *
 * 문구는 content.mjs 에서 온다. 시연은 지어낸 것이 아니라 녹화된 실제 실행이다.
 * 이 화면은 어두운 한 가지 모습만 갖는다(테마를 따르지 않는다) — 3D 장면이 어두운 바탕을 전제한다.
 */

interface LandingPageProps {
  onSignIn: () => void;
  isConnected: boolean;
  isCheckingConnection: boolean;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const STORY = STAGES.map((s) => s.id);
const GLASS = 'rounded-2xl border border-white/[0.08] bg-slate-950/55 backdrop-blur-md shadow-[0_1px_0_0_rgba(255,255,255,0.04)_inset]';
const EYEBROW = 'text-[11px] font-mono uppercase tracking-[0.18em] text-indigo-300/80';
const WRAP = 'max-w-6xl mx-auto px-6 md:px-10';
const RISE = { initial: { opacity: 0, y: 18 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-80px' } as const, transition: { duration: 0.5 } };

// 녹화된 실행의 시간표: 같은 단계의 에이전트는 함께 시작하고, 다음 단계는 앞 단계가 끝난 뒤 시작한다.
const TIMELINE = (() => {
  const stageEnd: Record<number, number> = {};
  const rows = RUN.steps.map((s) => {
    const start = Object.entries(stageEnd).filter(([st]) => Number(st) < s.stage).reduce((m, [, end]) => Math.max(m, end), 0);
    stageEnd[s.stage] = Math.max(stageEnd[s.stage] || 0, start + s.ms);
    return { ...s, start };
  });
  return { rows, total: Math.max(...Object.values(stageEnd)) };
})();

/** 지금 화면 가운데에 걸친 절의 장면 이름. */
function useActiveScene() {
  const [scene, setScene] = useState('hero');
  useEffect(() => {
    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setScene((e.target as HTMLElement).dataset.scene || 'hero');
      },
      { rootMargin: '-48% 0px -48% 0px' },      // 화면 한가운데의 얇은 띠를 지나는 절만 센다
    );
    document.querySelectorAll('[data-scene]').forEach((el) => seen.observe(el));
    return () => seen.disconnect();
  }, []);
  return scene;
}

/** 녹화된 실행을 읽고 있는 단계까지 보여 주는 판. upTo: 0 계획 … 4 채점. */
function RunPanel({ upTo }: { upTo: number }) {
  const row = (i: number) => `transition-all duration-500 ${upTo >= i ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1 pointer-events-none'}`;
  const label = (i: number) => `text-[10px] font-mono uppercase tracking-[0.16em] ${upTo === i ? 'text-sky-300' : 'text-slate-500'}`;
  return (
    <div className={`${GLASS} overflow-hidden`}>
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/[0.06]">
        <span className="text-[11px] text-slate-400 font-mono">Recorded run · {RUN.recordedOn}</span>
        <span className="text-[11px] text-slate-500 font-mono">not a mock-up</span>
      </div>
      <div className="p-4 space-y-3.5">
        <div>
          <p className="text-[13px] text-slate-100">{RUN.query}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">{RUN.gloss}</p>
        </div>

        <div className={row(0)}>
          <p className={label(0)}>Plan</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {RUN.plan.map((stage, i) => (
              <span key={i} className="inline-flex items-center gap-1.5">
                {i > 0 && <span className="text-slate-600 text-xs">→</span>}
                <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-white/[0.08] bg-white/[0.03] text-[11px] text-slate-200 font-mono">
                  {stage.agents.join(' + ')}
                  {stage.agents.length > 1 && <span className="text-sky-300/90">parallel</span>}
                </span>
              </span>
            ))}
          </div>
        </div>

        <div className={row(1)}>
          <p className={label(1)}>Check</p>
          <p className="mt-1 text-[12px] text-slate-300">{RUN_NOTES.check}</p>
        </div>

        <div className={row(2)}>
          <p className={label(2)}>Ask</p>
          <p className="mt-1 text-[12px] text-slate-400">{RUN_NOTES.ask}</p>
        </div>

        <div className={row(3)}>
          <p className={label(3)}>Run</p>
          <div className="mt-1.5 space-y-1.5">
            {TIMELINE.rows.map((s, i) => (
              <div key={i} className="grid grid-cols-[9.5rem_1fr_2.5rem] items-center gap-2 text-[11px] font-mono">
                <span className="text-slate-300 truncate">{s.agent} <span className="text-slate-500">{s.note}</span></span>
                <span className="relative h-1.5 rounded-full bg-white/[0.05]">
                  <span className="absolute inset-y-0 rounded-full bg-sky-400/80"
                    style={{ left: `${(s.start / TIMELINE.total) * 100}%`, width: `${(s.ms / TIMELINE.total) * 100}%` }} />
                </span>
                <span className="text-slate-400 tabular-nums text-right">{seconds(s.ms)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className={row(4)}>
          <p className={label(4)}>Grade</p>
          <p className="mt-1 text-[13px] text-slate-100 leading-relaxed">{RUN.answer}</p>
          <p className="text-[11px] text-slate-500 leading-relaxed">{RUN.answerGloss}</p>
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-emerald-400/25 bg-emerald-400/[0.07] px-3 py-2">
            <span className="text-emerald-300 text-xs">✓</span>
            <span className="text-[12px] text-emerald-200">Graded against the request: pass</span>
            <span className="ml-auto text-[11px] text-emerald-300/80 font-mono tabular-nums">score {RUN.verdict.score.toFixed(1)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 통과하지 못한 답 — 녹화된 실제 판정. */
function MissCard() {
  return (
    <div className="space-y-3">
      <div>
        <p className="text-[13px] text-slate-100">{MISS.query}</p>
        <p className="text-[11px] text-slate-500 mt-0.5">{MISS.gloss}</p>
      </div>
      <div className="flex items-center gap-2 text-[11px] font-mono">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
        <span className="text-slate-300">{MISS.agent}</span>
        <span className="text-slate-500">ran without error</span>
      </div>
      <div className="rounded-lg border border-amber-400/30 bg-amber-400/[0.07] px-3 py-2.5 space-y-1.5">
        <div className="flex items-center gap-2">
          <span className="text-amber-300 text-xs">!</span>
          <span className="text-[12px] text-amber-200">Graded against the request: did not pass</span>
          <span className="ml-auto text-[11px] text-amber-300/90 font-mono tabular-nums">score {MISS.verdict.score.toFixed(1)}</span>
        </div>
        <p className="text-[12px] text-slate-200 leading-relaxed">{MISS.verdict.reason}</p>
        <p className="text-[11px] text-slate-500 leading-relaxed">{MISS.verdict.reasonGloss}</p>
      </div>
    </div>
  );
}

export function LandingPage({ onSignIn, isConnected, isCheckingConnection }: LandingPageProps) {
  const scene = useActiveScene();
  const storyAt = STORY.indexOf(scene);
  // 이야기 절 밖에서는(휴대폰에서 판이 아래에 따로 놓일 때 포함) 실행 전체를 보여 준다
  const upTo = storyAt >= 0 ? storyAt : scene === 'hero' ? -1 : STORY.length - 1;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-300 selection:bg-indigo-400/30">
      <Graph3D scene={scene} className="fixed inset-0 w-full h-full" />
      <div className="fixed inset-0 pointer-events-none bg-[radial-gradient(ellipse_90%_55%_at_50%_-10%,rgba(99,102,241,0.14),transparent)]" />

      {/* 떠 있는 내비게이션 */}
      <header className="fixed top-4 inset-x-0 z-40 flex justify-center px-4">
        <nav className={`${GLASS} !rounded-full flex items-center gap-1 pl-5 pr-1.5 py-1.5`}>
          <span className="text-sm font-semibold text-white tracking-tight mr-3">LogosAI</span>
          {[['#request', 'How it works'], ['#proof', 'Foundations'], ['#asks', 'What to ask'], ['/docs', 'Docs']].map(([href, text]) => (
            <a key={href} href={href} className="hidden sm:block px-3 py-1.5 text-[13px] text-slate-400 hover:text-white transition-colors rounded-full">{text}</a>
          ))}
          <button onClick={onSignIn} className="ml-2 px-4 py-1.5 text-[13px] font-medium text-slate-900 bg-white hover:bg-slate-200 rounded-full transition-colors">
            Sign in
          </button>
        </nav>
      </header>

      <main className="relative">
        {/* ─── 첫 화면: 왼쪽에 글, 오른쪽은 그래프에 내준다 ─── */}
        <section data-scene="hero" className="relative min-h-[92vh] flex items-center pt-28 pb-16 bg-[linear-gradient(90deg,rgba(2,6,23,0.88),rgba(2,6,23,0.5)_48%,transparent_72%)]">
          <div className={`${WRAP} w-full`}>
            <div className="max-w-2xl">
              <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}
                className="inline-flex items-center gap-2 mb-7">
                <span className={`w-1.5 h-1.5 rounded-full ${isCheckingConnection ? 'bg-yellow-400' : isConnected ? 'bg-emerald-400' : 'bg-red-400'}`} />
                <span className={EYEBROW}>{isCheckingConnection ? 'Connecting' : isConnected ? HERO.badge : 'Server offline'}</span>
              </motion.div>

              <motion.h1 initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.05 }}
                className="font-semibold text-white leading-[0.98] tracking-[-0.035em] text-[clamp(2.6rem,6.4vw,5.25rem)] [text-wrap:balance]">
                {HERO.title}
                <span className="block mt-2 text-slate-500">{HERO.titleDim}</span>
              </motion.h1>

              <motion.p initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.12 }}
                className="mt-7 text-[17px] sm:text-lg text-slate-300 max-w-xl leading-relaxed">
                {HERO.lead}
              </motion.p>

              <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.18 }}
                className="mt-9 flex flex-wrap items-center gap-4">
                <button onClick={onSignIn}
                  className="flex items-center gap-3 px-6 py-3 bg-white hover:bg-slate-200 text-slate-900 text-sm font-medium rounded-full transition-colors">
                  <GoogleIcon className="w-4 h-4" />
                  <span>{HERO.cta}</span>
                </button>
                <a href="#request" className="text-sm text-slate-300 hover:text-white transition-colors px-2">{HERO.secondary} &darr;</a>
              </motion.div>

              {/* 녹화된 실행 한 줄 — 아래 이야기의 예고 */}
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6, delay: 0.35 }}
                className="mt-14 pt-5 border-t border-white/[0.08] max-w-xl">
                <p className="text-[11px] font-mono text-slate-500 mb-2">Recorded run · {RUN.recordedOn} · {RUN.gloss}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] font-mono">
                  {RUN.steps.map((s, i) => (
                    <span key={i} className="text-slate-300">{s.agent} <span className="text-slate-500 tabular-nums">{seconds(s.ms)}</span></span>
                  ))}
                  <span className="text-emerald-300">graded pass · {RUN.verdict.score.toFixed(1)}</span>
                </div>
              </motion.div>
            </div>
            <p className="hidden lg:block mt-16 text-[11px] font-mono text-slate-500">{HERO.scroll}</p>
          </div>
        </section>

        {/* ─── 요청 하나의 일생: 글이 흐르고, 그래프와 판이 따라온다 ─── */}
        <section id="request" className="relative bg-[linear-gradient(90deg,rgba(2,6,23,0.88),rgba(2,6,23,0.5)_48%,transparent_72%)]">
          <div className={`${WRAP} grid grid-cols-1 lg:grid-cols-2 gap-x-16`}>
            <div>
              <div className="pt-24 pb-6">
                <p className={EYEBROW}>One request, start to finish</p>
                <h2 className="mt-4 text-3xl sm:text-[2.6rem] font-semibold text-white tracking-[-0.03em] leading-[1.05] [text-wrap:balance]">
                  Five things happen between your question and the answer.
                </h2>
                <p className="mt-4 text-slate-400 max-w-md leading-relaxed">None of them are hidden. Keep scrolling — the graph on the right is doing each one.</p>
              </div>
              <ol>
                {STAGES.map((stage, i) => (
                  <li key={stage.id} data-scene={stage.id} className="lg:min-h-[64vh] py-10 lg:py-0 flex items-center">
                    <div className={`max-w-md transition-opacity duration-500 ${scene === stage.id || storyAt < 0 ? 'opacity-100' : 'lg:opacity-35'}`}>
                      <p className="text-[11px] font-mono text-indigo-300/80 tabular-nums">{i + 1} / {STAGES.length}</p>
                      <h3 className="mt-2 text-2xl sm:text-3xl font-semibold text-white tracking-[-0.02em]">{stage.title}</h3>
                      <p className="mt-3 text-[16px] text-slate-300 leading-relaxed">{stage.body}</p>
                      <p className="hidden lg:block mt-4 text-[12px] font-mono text-sky-300/80">→ {stage.scene}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            {/* 오른쪽: 그래프는 위에 보이고, 판은 아래에 붙어 따라온다 */}
            <div className="pb-16 lg:pb-0">
              <div className="lg:sticky lg:top-0 lg:h-screen flex items-end lg:pb-10">
                <div className="w-full max-w-md lg:ml-auto"><RunPanel upTo={upTo} /></div>
              </div>
            </div>
          </div>
        </section>

        {/* ─── 기반: 크기가 다른 칸 ─── */}
        <section id="proof" data-scene="proof" className="relative py-24 sm:py-32">
          <div className={WRAP}>
            <motion.div {...RISE} className="max-w-2xl mb-12">
              <p className={EYEBROW}>Foundations</p>
              <h2 className="mt-4 text-3xl sm:text-[2.6rem] font-semibold text-white tracking-[-0.03em] leading-[1.05] [text-wrap:balance]">
                Built to run where your data already is.
              </h2>
              <p className="mt-4 text-slate-400 leading-relaxed">A framework and a runtime, not a hosted chatbot. You install it, choose the model, and keep the records.</p>
            </motion.div>

            <div className="grid grid-cols-1 md:grid-cols-6 lg:grid-cols-12 gap-4">
              <motion.div {...RISE} className={`${GLASS} p-6 md:col-span-6 lg:col-span-6 lg:row-span-2 flex flex-col`}>
                <p className={EYEBROW}>When it falls short</p>
                <h3 className="mt-3 text-2xl font-semibold text-white tracking-[-0.02em]">A miss looks like a miss.</h3>
                <p className="mt-3 text-[15px] text-slate-400 leading-relaxed">
                  A fluent answer and a correct answer are not the same thing. Every final answer is graded against what you
                  actually asked, and the grade is shown whether it flatters the system or not. This one is real, recorded
                  the same day as the run above.
                </p>
                <div className="mt-6 lg:mt-auto pt-2"><MissCard /></div>
              </motion.div>

              {FOUNDATIONS.map((f, i) => {
                const wide = f.key === 'model' || f.key === 'record';
                return (
                  <motion.div key={f.key} {...RISE} transition={{ duration: 0.5, delay: 0.04 * i }}
                    className={`${GLASS} p-6 ${wide ? 'md:col-span-6 lg:col-span-6' : 'md:col-span-3 lg:col-span-3'}`}>
                    <h3 className="text-[15px] font-medium text-white">{f.title}</h3>
                    <p className="mt-2 text-[13.5px] text-slate-400 leading-relaxed">{f.body}</p>

                    {f.key === 'model' && (
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        {MODELS.map((m) => (
                          <span key={m} className="px-2 py-1 rounded-md border border-white/[0.08] bg-white/[0.03] text-[11px] font-mono text-slate-300">{m}</span>
                        ))}
                      </div>
                    )}

                    {f.key === 'record' && (
                      <figure className="mt-4">
                        <div className="space-y-1.5">
                          {TIMELINE.rows.map((s, k) => (
                            <div key={k} className="grid grid-cols-[9.5rem_1fr_2.5rem] items-center gap-2 text-[11px] font-mono">
                              <span className="text-slate-300 truncate">{s.agent}</span>
                              <span className="relative h-2 rounded-full bg-white/[0.05]">
                                <span className="absolute inset-y-0 rounded-full bg-indigo-400/80"
                                  style={{ left: `${(s.start / TIMELINE.total) * 100}%`, width: `${(s.ms / TIMELINE.total) * 100}%` }} />
                              </span>
                              <span className="text-slate-400 tabular-nums text-right">{seconds(s.ms)}</span>
                            </div>
                          ))}
                        </div>
                        <figcaption className="mt-2 text-[11px] text-slate-500">
                          Step durations from the recorded run: two lookups side by side, then the comparison. {seconds(TIMELINE.total)} of agent work end to end.
                        </figcaption>
                      </figure>
                    )}
                  </motion.div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ─── 무엇을 물을 수 있나: 카드가 아니라 줄 ─── */}
        <section id="asks" data-scene="asks" className="relative py-24 sm:py-32">
          <div className={WRAP}>
            <motion.div {...RISE} className="max-w-2xl mb-10">
              <p className={EYEBROW}>What to ask</p>
              <h2 className="mt-4 text-3xl sm:text-[2.6rem] font-semibold text-white tracking-[-0.03em] leading-[1.05] [text-wrap:balance]">
                Requests that need more than one kind of work.
              </h2>
            </motion.div>

            <motion.div {...RISE} className={`${GLASS} divide-y divide-white/[0.06]`}>
              {ASKS.map((a) => (
                <div key={a.title} className="grid grid-cols-1 md:grid-cols-[11rem_1fr_1fr] gap-x-8 gap-y-2 px-6 py-5 hover:bg-white/[0.02] transition-colors">
                  <h3 className="text-[14px] font-medium text-white">{a.title}</h3>
                  <div>
                    <p className="text-[14px] text-slate-200 leading-relaxed">&ldquo;{a.ask}&rdquo;</p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {a.agents.map((id) => (
                        <span key={id} className="text-[11px] font-mono px-1.5 py-0.5 rounded border border-white/[0.08] text-slate-400">{id}</span>
                      ))}
                    </div>
                  </div>
                  <p className="text-[13.5px] text-slate-400 leading-relaxed">{a.get}</p>
                </div>
              ))}
            </motion.div>

            <motion.div {...RISE} className="mt-12">
              <p className="text-[13px] text-slate-400 mb-4">Some of the specialists in the reference deployment. The planner picks among them per request; you can add your own.</p>
              <div className="flex flex-wrap gap-2">
                {ROSTER.map((r) => (
                  <span key={r.id} title={r.id}
                    className="px-3 py-1.5 rounded-full border border-white/[0.08] bg-slate-950/50 backdrop-blur-sm text-[12px] text-slate-300 hover:text-white hover:border-white/20 transition-colors">
                    {r.name}
                  </span>
                ))}
              </div>
            </motion.div>
          </div>
        </section>

        {/* ─── 맺음: 그래프가 다시 앞으로 나온다 ─── */}
        <section data-scene="close" className="relative min-h-[80vh] flex items-center py-24">
          <div className={`${WRAP} w-full text-center`}>
            <motion.div {...RISE}>
              <h2 className="font-semibold text-white tracking-[-0.035em] leading-[1] text-[clamp(2.4rem,6vw,4.75rem)]">
                {CLOSING.title}
                <span className="block mt-2 text-slate-500">{CLOSING.titleDim}</span>
              </h2>
              <p className="mt-6 text-slate-300 max-w-lg mx-auto leading-relaxed">{CLOSING.lead}</p>
              <button onClick={onSignIn}
                className="mt-9 inline-flex items-center gap-3 px-7 py-3.5 bg-white hover:bg-slate-200 text-slate-900 text-sm font-medium rounded-full transition-colors">
                <GoogleIcon className="w-4 h-4" />
                {HERO.cta}
              </button>
            </motion.div>
          </div>
        </section>

        <footer className="relative border-t border-white/[0.06] bg-slate-950/70 backdrop-blur-sm">
          <div className={`${WRAP} py-8 flex flex-col sm:flex-row items-center justify-between gap-4`}>
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium text-slate-300">LogosAI</span>
              <span className="text-xs text-slate-500">Multi-agent framework and runtime</span>
            </div>
            <div className="flex items-center gap-5 text-xs text-slate-400">
              <a href="/architecture" className="hover:text-white transition-colors">Architecture</a>
              <a href="/docs" className="hover:text-white transition-colors">Docs</a>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
