'use client';

import { useState, useEffect, useCallback, useRef, useMemo, type ReactNode } from 'react';
import './tokens.css';
import {
  statusOf, isGenerated, attentionReason, applyFilters, sortRows,
  statusCounts, availableActions, rosterHeadline,
} from '@/utils/agentRoster.mjs';
import {
  buildUsageView, barPct, attentionGroups, usageHeadline,
  rowCaption, generatedTailSignal,
} from '@/utils/agentUsage.mjs';
import {
  actionsFor, needsConfirm, confirmText, requestFor, readEffects,
} from '@/utils/agentActions.mjs';
import { authHeaders } from '@/utils/authHeaders.mjs';
import { useSession } from 'next-auth/react';
import { motion, AnimatePresence } from 'framer-motion';
// d3 는 더 이상 쓰지 않는다 — Overview 의 도넛/막대가 유일한 사용처였고
// 둘 다 걷어냈다(2026-08-03). 남겨두면 쓰지도 않는 번들이 /admin 에 실린다.
import {
  loading, ok, unavailable, UNAVAILABLE,
  summarizeExecution, indexAgentStats, joinRoster,
  summarizeDrift, summarizeAssetSources, selectDiscrepancies,
  deriveServices, fmtCount,
} from '@/utils/adminSources.mjs';
import PipelineView from '@/components/admin/PipelineView';
import OverviewView from '@/components/admin/OverviewView';
import HarnessView from '@/components/admin/HarnessView';
import NodeTokensView from '@/components/admin/NodeTokensView';
import { parseAdminEmails, hasAdminAccess } from '@/utils/adminAccess.mjs';

// ══════════════════════════════════════════════════════════════
// Config
// ══════════════════════════════════════════════════════════════
//
// 🎯 이 화면의 경계 (2026-07-31)
//
//   읽기 — 판정:  /admin → LogosPulse(:8095)
//     실행 횟수·성공률·비용, 유령/미사용 판정(drift), 원천별 자산 수와 원천 간
//     불일치(assets), 서비스 가동 여부(topology). 전부 Pulse 가 판정하고
//     /admin 은 읽기만 한다. 판정이 두 벌이 되면 숫자가 갈리고 어느 쪽을 믿을지
//     알 수 없게 된다 — 레지스트리 ↔ 라이브 ↔ KG 가 서로 다른 말을 하던 문제와
//     같은 부류다. 그래서 여기서는 성공률·유휴 목록을 다시 계산하지 않는다.
//
//   읽기 — 명부:  /admin → ACP(:8888)
//     지금 이 순간 살아있는 에이전트 목록(설명·타입 포함), ACP 자신의
//     버전/uptime/auto-select, 파이프라인 원시 이벤트(SSE). 이건 판정이 아니라
//     사실 그 자체이고 Pulse 가 갖고 있지 않아 ACP 가 유일한 원천이다.
//
//   쓰기 — 집행:  /admin → logos_api(:8090) → ACP     ⚠️ 아직 없음
//     에이전트 상태 스키마가 아직 없어 이번엔 쓰기 동작을 만들지 않았다.
//     앞으로 은퇴·비활성·재배포를 붙일 때 브라우저에서 ACP 를 직접 부르면 안 된다.
//     인증도 감사 기록도 없는 경로이기 때문이다. 반드시 logos_api 를 거쳐
//     누가 무엇을 바꿨는지 남게 한다.
//     그리고 Pulse 에는 절대 쓰지 않는다. 관측 도구에 쓰기를 붙이면 그 수치가
//     실측인지 조작된 결과인지 구분할 수 없게 된다. Pulse 는 관측으로 남는다.

const AUTH_MODE = process.env.NEXT_PUBLIC_AUTH_MODE || 'team';
const ADMIN_EMAILS = parseAdminEmails(process.env.NEXT_PUBLIC_ADMIN_EMAILS);
const PERSONAL_EMAIL = process.env.NEXT_PUBLIC_PERSONAL_USER_EMAIL || '';

// 명부·원시 이벤트 원천 (읽기 전용).
// ⚠️ 관리 동작(쓰기)을 이 URL 로 보내지 말 것 — 위 "쓰기" 항목 참조.
//    쓰기가 생기면 NEXT_PUBLIC_API_URL(logos_api :8090) 을 거친다.
const ACP_URL = process.env.NEXT_PUBLIC_ACP_URL || 'http://localhost:8888';
// 판정 원천 (읽기 전용 — Pulse 에는 절대 쓰지 않는다)
const PULSE_API = process.env.NEXT_PUBLIC_PULSE_API || 'http://localhost:8095';
const PULSE_UI = process.env.NEXT_PUBLIC_PULSE_UI || 'http://localhost:8096';
// 쓰기는 logos_api 를 거친다 — 브라우저가 ACP 를 직접 치지 않는다 (ACP 는 무인증)
const LOGOS_API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8090';
// 코드 보기·수정·실행은 FORGE 에디터로 넘긴다 (?acp= 딥링크)
const FORGE_UI = process.env.NEXT_PUBLIC_FORGE_UI || 'http://localhost:8050';

// Pulse 판정 조회 기간 — 모든 판정 원천에 같은 창을 적용해야 서로 비교가 된다
const PULSE_PERIOD = '7d';

// ══════════════════════════════════════════════════════════════
// Types
// ══════════════════════════════════════════════════════════════

/** ACP list_agents 응답. `status` 는 수명주기 (B1, 2026-07-31) — 미기재는 active. */
interface AgentInfo { agent_id: string; name: string; type: string; description: string; status?: string; }
interface ServerInfo { version: string; uptime: string; num_agents: number; auto_agent_selection: boolean; }

/** 판정 원천 1개의 상태 — loading / ok / unavailable (adminSources.mjs 계약) */
interface SourceState<T = Record<string, unknown>> { status: string; data: T | null; error: string | null }

/** Pulse /dashboard 의 에이전트별 판정 (프론트는 재계산하지 않는다) */
interface PulseAgentStats {
  agent_id: string;
  total_calls: number | null;
  successRatePct: number | null;
  error_count: number | null;
  avg_duration_ms: number | null;
  total_cost_usd: number | null;
  last_called?: string | null;
}
interface RosterRow { agent: AgentInfo; stats: PulseAgentStats | null; statsKnown: boolean }
interface DriftGroup {
  id: string; label: string; service: string; severity: string; certain: boolean;
  count: number; shown: number; truncated: boolean; explanation?: string;
  sources?: string[]; items: { id: string; detail: string }[];
}
interface TopologyService {
  id: string; label: string; port: number | null;
  live: boolean | null; observed: boolean | null; declared: boolean;
  spanCount: number | null; spanNames: string[];
}
interface AssetSource {
  id: string; label: string; origin: string; kind: string;
  count: number | null; available: boolean; error: string | null;
}
interface Discrepancy {
  id: string; label: string; delta: number; certain: boolean;
  a: { source: string; count: number }; b: { source: string; count: number };
  examples?: string[];
}

type Section = 'overview' | 'agents' | 'services' | 'harness' | 'nodetokens' | 'pipeline';

const SECTIONS: Section[] = ['overview', 'agents', 'services', 'harness', 'nodetokens', 'pipeline'];

/**
 * 사이드바 하단 바로가기 (2026-08-03).
 *
 * 예전엔 `links` 라는 **섹션**이었다. 하지만 이 다섯은 admin 안의 화면이 아니라
 * **밖으로 나가는 문**이다 — 다른 페이지이거나 아예 다른 서비스(Pulse:8096)다.
 * 섹션 목록에 섞여 있으면 "클릭하면 admin 안에서 뭔가 열린다"로 읽히는데,
 * 실제로는 여기를 떠난다. 카테고리로 분리해 그 차이를 드러낸다.
 *
 * 접힘 상태에선 아이콘만 남는다(사이드바 본 메뉴와 같은 규칙).
 */
const QUICK_LINKS: { label: string; href: string; icon: string; desc: string; external?: boolean }[] = [
  { label: 'Auto Reports', href: '/auto-reports', icon: '⏰', desc: '예약 리포트 생성·발송' },
  { label: 'Architecture', href: '/architecture', icon: '🏗️', desc: '시스템 구조 시각화' },
  { label: 'ML Dashboard', href: '/ml-dashboard', icon: '🧠', desc: '학습 지표·모델' },
  { label: 'Monitoring', href: '/monitoring', icon: '📊', desc: '실시간 시스템 모니터링' },
  { label: 'LogosPulse', href: PULSE_UI, icon: '📈', desc: '관측 — trace · cost · drift', external: true },
];

/**
 * 해시 → 섹션. 딥링크 계약(docs/tracks.md §3-b)이 요구하는 최소 배선이다.
 *
 * `#harness?agent=<id>` 로 들어오면 하네스 섹션이 **열려 있어야** 한다. 섹션은
 * 상태로 갈리므로 `id="harness"` 앵커만으로는 부족하다 — 컴포넌트가 아예
 * 마운트되지 않아 스크롤할 대상이 없다. `?agent=` 자체의 해석·강조는
 * HarnessView 가 맡는다(모르는 id 는 오류가 아니라 그냥 섹션만 연다).
 */
function sectionFromHash(hash: string): Section | null {
  const m = /^#([a-z]+)/.exec(hash || '');
  const id = m?.[1] as Section | undefined;
  return id && SECTIONS.includes(id) ? id : null;
}

const NAV_ITEMS: { id: Section; label: string; icon: ReactNode }[] = [
  {
    id: 'overview', label: 'Overview',
    icon: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-4 0a1 1 0 01-1-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 01-1 1" /></svg>,
  },
  {
    id: 'agents', label: 'Agents',
    icon: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>,
  },
  {
    id: 'services', label: 'Services',
    icon: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M5 12h14M5 12a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2M5 12a2 2 0 00-2 2v4a2 2 0 002 2h14a2 2 0 002-2v-4a2 2 0 00-2-2" /></svg>,
  },
  {
    id: 'harness', label: 'Harness',
    // 방패 — 실행 가드레일(타임아웃·호출·토큰 상한)
    icon: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 3l7 3v6c0 4.2-2.9 7.9-7 9-4.1-1.1-7-4.8-7-9V6l7-3z" /></svg>,
  },
  {
    id: 'nodetokens', label: 'Node Tokens',
    // 열쇠 — 외부 노드의 신원(발급·회수). 관측은 Pulse, 집행은 여기.
    icon: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 7a4 4 0 11-3.9 5H9v2H7v2H4v-3l5.1-5.1A4 4 0 0115 7z" /></svg>,
  },
  {
    id: 'pipeline', label: 'Pipeline',
    icon: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>,
  },
];

// ══════════════════════════════════════════════════════════════
// Sub-components
// ══════════════════════════════════════════════════════════════

function StatCard({ label, value, sub, color = 'text-white' }: { label: string; value: string | number; sub?: string; color?: string }) {
  return (
    <div className="rounded-lg border border-slate-800/60 bg-slate-900/50 p-4">
      <p className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">{label}</p>
      <p className={`text-2xl font-bold ${color}`}>{value}</p>
      {sub && <p className="text-xs text-slate-500 mt-0.5">{sub}</p>}
    </div>
  );
}

/** 서비스 가동 표시 — live 는 3-상태. null 은 "판정 대상 아님"이지 down 이 아니다. */
function ServiceDot({ live }: { live: boolean | null }) {
  const cls = live === true ? 'bg-emerald-500' : live === false ? 'bg-red-500' : 'bg-slate-600';
  return <span className={`inline-block w-2 h-2 rounded-full ${cls}`} />;
}

/**
 * 판정 원천을 읽을 수 없을 때의 자리 표시.
 * 🎯 0 이나 "이상 없음" 으로 렌더하면 장애를 정상으로 오독하게 된다.
 *    "모름"은 반드시 모름이라고 말한다.
 */
function SourceUnavailable({ what, error, compact }: { what: string; error?: string | null; compact?: boolean }) {
  if (compact) {
    return (
      <span className="text-[9px] text-amber-500/70" title={error || undefined}>
        ⚠ {what} 판정 원천 없음
      </span>
    );
  }
  return (
    <div className="rounded-lg border border-amber-500/20 bg-amber-500/[0.03] px-3 py-4 text-center">
      <p className="text-[11px] text-amber-400/90">⚠ {what} 판정 원천을 읽을 수 없습니다</p>
      <p className="text-[9px] text-slate-600 mt-1">
        LogosPulse(:8095) 응답 없음 — 이 값이 0 이라는 뜻이 아니라 <span className="text-slate-500">알 수 없다</span>는 뜻입니다
      </p>
      {error && <p className="text-[9px] text-slate-700 mt-1 font-mono truncate">{error}</p>}
    </div>
  );
}

/** 수명주기 상태 → 배지 (B1). 색·점·라벨이 항상 함께 간다. */
const STATUS_BADGE: Record<string, { cls: string; label: string; hint: string }> = {
  active:     { cls: 'is-mute', label: 'active',     hint: '정상 운영 — 라우팅 후보' },
  draft:      { cls: 'is-info', label: 'draft',      hint: '생성 직후·미검증 — 라우팅 후보 아님' },
  deprecated: { cls: 'is-warn', label: 'deprecated', hint: '신규 선택 안 됨 — 기존 호출은 동작' },
  retired:    { cls: 'is-crit', label: 'retired',    hint: '은퇴 — 로드하지 않음 (가역적)' },
};


// ══════════════════════════════════════════════════════════════
// 사용 빈도 뷰 (2026-07-31)
//
// 실측이 형태를 정했다 (7일): 등록 98 · 사용 31 · 미사용 67,
// 상위 3개가 호출의 37%. 98줄을 **동등하게** 그리면 일하는 7개가 묻힌다.
// 목록의 문제는 길이가 아니라 모두를 같은 무게로 그린다는 것이다.
// ══════════════════════════════════════════════════════════════

type UsageItem = { row: RosterRow; calls: number; share: number };
type UsageView = {
  total: number; working: UsageItem[];
  tail: { rows: RosterRow[]; count: number; calls: number; share: number };
  idle: RosterRow[]; unknown: RosterRow[]; usedCount: number; registered: number;
};
type AttnGroup = { id: string; label: string; tone: string; hint: string; rows: RosterRow[]; count: number };

/** 일하는 에이전트 한 줄 — 이름 · 막대 · 호출 · 점유율. */
function UsageBarRow({ item, selected, onClick }: {
  item: UsageItem; selected?: boolean; onClick?: () => void;
}) {
  const cap = rowCaption(item.row) as { text: string; kind: string } | null;
  const rate = item.row.stats?.successRatePct ?? null;
  return (
    <div onClick={onClick} className="a-row cursor-pointer"
      style={{
        gridTemplateColumns: 'minmax(120px, 200px) minmax(0,1fr) auto',
        background: selected ? 'color-mix(in srgb, var(--a-info-mark) 12%, transparent)' : undefined,
      }}>
      <div className="min-w-0">
        <div className="truncate" style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)', fontWeight: 550 }}>
          {item.row.agent.agent_id}
        </div>
        {cap && (
          <div className="truncate" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)' }}>
            {cap.text}
          </div>
        )}
      </div>

      {/* 막대는 선형 — 3배 차이가 3배로 보여야 비교가 된다.
          단일 측정값이라 색은 하나(순차 계열)만 쓴다. */}
      <div className="a-bar" style={{ height: 8 }}>
        <i style={{ width: `${barPct(item.share)}%`, background: 'var(--a-info-mark)' }} />
      </div>

      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, justifyContent: 'flex-end', minWidth: 128 }}>
        <span className="a-num" style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)' }}>{item.calls}</span>
        <span className="a-num" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', minWidth: 34, textAlign: 'right' }}>
          {Math.round(item.share * 100)}%
        </span>
        <span className="a-num" style={{
          fontSize: 'var(--a-t-body)', minWidth: 38, textAlign: 'right',
          color: rate === null ? 'var(--a-ink-mute)' : rate >= 90 ? 'var(--a-ink-dim)'
               : rate >= 70 ? 'var(--a-warn-ink)' : 'var(--a-crit-ink)',
        }} title={rate === null ? '호출 기록 없음' : '성공률'}>
          {rate === null ? '—' : `${rate.toFixed(0)}%`}
        </span>
      </div>
    </div>
  );
}

/** 접히는 묶음 — 개수와 사유를 먼저, 개체는 펼칠 때. */
function FoldGroup({ title, count, hint, tone, children, defaultOpen = false }: {
  title: string; count: number; hint?: string; tone?: string;
  children: ReactNode; defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const ink: Record<string, string> = {
    crit: 'var(--a-crit-ink)', warn: 'var(--a-warn-ink)',
    info: 'var(--a-info-ink)', mute: 'var(--a-ink-mute)',
  };
  return (
    <div style={{ borderTop: '1px solid var(--a-line-soft)' }}>
      <button type="button" onClick={() => setOpen(!open)}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 'var(--a-s2)',
          padding: 'var(--a-s2) var(--a-s3)', background: 'none', border: 'none',
          cursor: 'pointer', textAlign: 'left',
        }}>
        <span style={{ color: 'var(--a-ink-mute)', fontSize: 'var(--a-t-body)', width: 10 }}>{open ? '▾' : '▸'}</span>
        <span style={{ fontSize: 'var(--a-t-base)', color: ink[tone || 'mute'] || 'var(--a-ink-dim)', fontWeight: 550 }}>
          {title}
        </span>
        <span className="a-num" style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)', fontWeight: 600 }}>{count}</span>
        {hint && (
          <span className="truncate" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginLeft: 'auto' }}>
            {hint}
          </span>
        )}
      </button>
      {open && <div style={{ paddingBottom: 'var(--a-s2)' }}>{children}</div>}
    </div>
  );
}


/**
 * UsagePanel — 사용 빈도로 본 명부 (기본 뷰).
 *
 * 셋으로 나눈다: 일하는 것(막대) → 꼬리(접힘) → 손봐야 할 것(접힘).
 * 98줄을 동등하게 그리지 않는 것이 이 화면의 요점이다.
 */
function UsagePanel({ usage, attn, roster, selectedId, onPick }: {
  usage: UsageView; attn: AttnGroup[]; roster: RosterRow[];
  selectedId?: string; onPick: (a: AgentInfo) => void;
}) {
  const head = usageHeadline(usage) as { text: string; tone: string };
  const genSignal = generatedTailSignal(usage) as { count: number; text: string } | null;
  const headInk: Record<string, string> = {
    ok: 'var(--a-ink-dim)', warn: 'var(--a-warn-ink)', mute: 'var(--a-ink-mute)',
  };

  if (!roster.length) {
    return <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', padding: 'var(--a-s4)' }}>
      명부를 읽을 수 없습니다.
    </p>;
  }

  return (
    <div>
      <div style={{ fontSize: 'var(--a-t-body)', color: headInk[head.tone] || 'var(--a-ink-dim)',
                    marginBottom: 'var(--a-s3)' }}>
        {head.text}
      </div>

      {/* ① 일하는 것 */}
      {usage.working.length > 0 ? (
        <>
          <div className="a-label" style={{ marginBottom: 'var(--a-s2)' }}>
            일하는 에이전트 · 7일 호출 {usage.total}
          </div>
          <div>
            {usage.working.map((it) => (
              <UsageBarRow key={it.row.agent.agent_id} item={it}
                selected={selectedId === it.row.agent.agent_id}
                onClick={() => onPick(it.row.agent)} />
            ))}
          </div>
        </>
      ) : (
        <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)' }}>
          이 기간에 호출된 에이전트가 없습니다.
        </p>
      )}

      {/* ② 꼬리 — 잘게 쓰이는 것들은 합계로 접는다 */}
      <div style={{ marginTop: 'var(--a-s3)' }}>
        {usage.tail.count > 0 && (
          <FoldGroup
            title="잘게 쓰인 나머지" count={usage.tail.count} tone="mute"
            hint={`호출 ${usage.tail.calls} · 전체의 ${Math.round(usage.tail.share * 100)}%`}>
            {usage.tail.rows.map((r) => (
              <UsageBarRow key={r.agent.agent_id}
                item={{ row: r, calls: Number(r.stats?.total_calls ?? 0),
                        share: usage.total ? Number(r.stats?.total_calls ?? 0) / usage.total : 0 }}
                selected={selectedId === r.agent.agent_id}
                onClick={() => onPick(r.agent)} />
            ))}
          </FoldGroup>
        )}

        {/* ③ 손봐야 할 것 */}
        {attn.map((g) => (
          <FoldGroup key={g.id} title={g.label} count={g.count} tone={g.tone} hint={g.hint}>
            {g.rows.slice(0, 60).map((r) => (
              <div key={r.agent.agent_id} onClick={() => onPick(r.agent)}
                className="a-row cursor-pointer" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
                <span className="truncate" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>
                  {r.agent.agent_id}
                </span>
                {isGenerated(r.agent) && <span className="a-label" style={{ fontSize: 10 }}>FORGE</span>}
              </div>
            ))}
            {g.rows.length > 60 && (
              <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', padding: '4px var(--a-s3)' }}>
                … 외 {g.rows.length - 60}개 (전체 목록 보기에서 확인)
              </p>
            )}
          </FoldGroup>
        ))}

        {/* 실측을 못 읽은 것은 미사용과 섞지 않는다 */}
        {usage.unknown.length > 0 && (
          <FoldGroup title="사용 기록 모름" count={usage.unknown.length} tone="warn"
            hint="Pulse 를 읽지 못했다 — 미사용이라는 뜻이 아니다">
            {usage.unknown.slice(0, 30).map((r) => (
              <div key={r.agent.agent_id} className="a-row" style={{ gridTemplateColumns: '1fr' }}>
                <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)' }}>{r.agent.agent_id}</span>
              </div>
            ))}
          </FoldGroup>
        )}
      </div>

      {/* 생성은 쉽고 쓰이기는 어렵다 — 이 신호가 관리의 출발점이다 */}
      {genSignal && (
        <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 'var(--a-s3)' }}>
          {genSignal.text} — 승격 대상인지 은퇴 대상인지 판단이 필요합니다.
        </p>
      )}
    </div>
  );
}

/**
 * 명부 관리 도구 (2026-07-31).
 *
 * 등록 103건이고 계속 는다. 알파벳순 목록 100줄은 **결정을 돕지 않는다** —
 * 관리자는 "무엇을 손봐야 하나"를 묻지 "a 로 시작하는 게 뭐가 있나"를 묻지 않는다.
 * 그래서 기본 정렬이 이름이 아니라 주의도이고, 필터가 상태·출처·활동으로 걸린다.
 *
 * 판정은 전부 `utils/agentRoster.mjs` (node 로 검증). 여기는 얇게 둔다.
 */
const STATUS_TONE: Record<string, string> = {
  active: 'var(--a-ink-mute)', draft: 'var(--a-info-mark)',
  deprecated: 'var(--a-warn-mark)', retired: 'var(--a-crit-mark)',
};

function Chip({ active, onClick, children, dot }: {
  active: boolean; onClick: () => void; children: ReactNode; dot?: string;
}) {
  return (
    <button type="button" onClick={onClick}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6,
        fontSize: 'var(--a-t-body)', padding: '4px 10px', borderRadius: 999,
        border: `1px solid ${active ? 'color-mix(in srgb, var(--a-info-mark) 50%, transparent)' : 'var(--a-line)'}`,
        background: active ? 'color-mix(in srgb, var(--a-info-mark) 16%, transparent)' : 'transparent',
        color: active ? 'var(--a-ink)' : 'var(--a-ink-dim)', cursor: 'pointer', whiteSpace: 'nowrap',
      }}>
      {dot && <i style={{ width: 7, height: 7, borderRadius: 2, background: dot, display: 'inline-block' }} />}
      {children}
    </button>
  );
}

function RosterToolbar({
  all, shown, q, setQ, status, setStatus, origin, setOrigin, activity, setActivity, sort, setSort,
}: {
  all: RosterRow[]; shown: RosterRow[];
  q: string; setQ: (v: string) => void;
  status: string; setStatus: (v: string) => void;
  origin: string; setOrigin: (v: string) => void;
  activity: string; setActivity: (v: string) => void;
  sort: string; setSort: (v: string) => void;
}) {
  const counts = statusCounts(all) as Record<string, number>;
  const head = rosterHeadline(all, shown) as { text: string; tone: string };
  const headInk: Record<string, string> = {
    ok: 'var(--a-ink-dim)', warn: 'var(--a-warn-ink)',
    crit: 'var(--a-crit-ink)', mute: 'var(--a-ink-mute)',
  };
  const order = ['active', 'draft', 'deprecated', 'retired'];
  const total = all.length || 1;

  return (
    <div style={{ display: 'grid', gap: 'var(--a-s3)', marginBottom: 'var(--a-s4)' }}>
      {/* 요약 문장 — 숫자만 던지지 않는다 */}
      <div style={{ fontSize: 'var(--a-t-body)', color: headInk[head.tone] || 'var(--a-ink-dim)' }}>
        {head.text}
      </div>

      {/* 구성 막대 — 폭이 실제 비율. 정상은 중립 톤 */}
      <div className="a-bar" role="img"
        aria-label={order.filter(k => counts[k]).map(k => `${k} ${counts[k]}`).join(', ')}>
        {order.filter(k => counts[k] > 0).map(k => (
          <i key={k} style={{ width: `${(counts[k] / total) * 100}%`, background: STATUS_TONE[k] }} />
        ))}
      </div>

      {/* 검색 + 정렬 */}
      <div style={{ display: 'flex', gap: 'var(--a-s2)', alignItems: 'center', flexWrap: 'wrap' }}>
        <input
          value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="이름·설명·타입으로 검색"
          style={{
            flex: '1 1 220px', minWidth: 180,
            background: 'var(--a-surface)', border: '1px solid var(--a-line)',
            borderRadius: 'var(--a-radius-sm)', padding: '6px 10px',
            fontSize: 'var(--a-t-body)', color: 'var(--a-ink)', outline: 'none',
          }} />
        <select value={sort} onChange={(e) => setSort(e.target.value)}
          style={{
            background: 'var(--a-surface)', border: '1px solid var(--a-line)',
            borderRadius: 'var(--a-radius-sm)', padding: '6px 8px',
            fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)',
          }}>
          <option value="attention">할 일 순</option>
          <option value="name">이름</option>
          <option value="calls">호출 많은 순</option>
          <option value="rate">성공률</option>
          <option value="status">상태</option>
        </select>
      </div>

      {/* 필터 칩 — 상태는 개수를 함께 보여 어디에 몰려 있는지 바로 보이게 */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <Chip active={status === 'all'} onClick={() => setStatus('all')}>전체 {all.length}</Chip>
        {order.filter(k => counts[k] > 0).map(k => (
          <Chip key={k} active={status === k} onClick={() => setStatus(status === k ? 'all' : k)} dot={STATUS_TONE[k]}>
            {k} {counts[k]}
          </Chip>
        ))}
        <span style={{ width: 1, background: 'var(--a-line)', margin: '0 4px' }} />
        <Chip active={origin === 'generated'} onClick={() => setOrigin(origin === 'generated' ? 'all' : 'generated')}>
          FORGE 생성
        </Chip>
        <Chip active={origin === 'handwritten'} onClick={() => setOrigin(origin === 'handwritten' ? 'all' : 'handwritten')}>
          직접 작성
        </Chip>
        <Chip active={activity === 'idle'} onClick={() => setActivity(activity === 'idle' ? 'all' : 'idle')}>
          호출 0
        </Chip>
      </div>
    </div>
  );
}

/** 선택 시 나타나는 조치 막대. 쓰기 경로가 없으므로 **되는 척하지 않는다.** */
function BulkBar({ rows, onClear }: { rows: RosterRow[]; onClear: () => void }) {
  const acts = availableActions(rows) as { id: string; label: string; tone: string }[];
  if (!rows.length) return null;
  const ink: Record<string, string> = {
    good: 'var(--a-good-ink)', warn: 'var(--a-warn-ink)',
    crit: 'var(--a-crit-ink)', info: 'var(--a-info-ink)',
  };
  return (
    <div className="a-card" style={{ padding: 'var(--a-s3)', marginBottom: 'var(--a-s3)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--a-s3)', flexWrap: 'wrap' }}>
        <span className="a-num" style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)', fontWeight: 600 }}>
          {rows.length}건 선택
        </span>
        {acts.map(a => (
          <span key={a.id} title="쓰기 경로 미구현 — 상태 변경 API 는 아직 없습니다"
            style={{
              fontSize: 'var(--a-t-body)', color: ink[a.tone], opacity: .45,
              border: '1px solid currentColor', borderRadius: 999, padding: '3px 10px',
              cursor: 'not-allowed',
            }}>
            {a.label}
          </span>
        ))}
        <button type="button" onClick={onClear}
          style={{ marginLeft: 'auto', fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)',
                   background: 'none', border: 'none', cursor: 'pointer' }}>
          선택 해제
        </button>
      </div>
      <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 8 }}>
        조치는 아직 실행되지 않습니다 — 상태 변경은 <code>logos_api</code> 를 거쳐야 하고
        그 경로가 아직 없습니다. 되는 척하는 버튼은 만들지 않았습니다.
      </p>
    </div>
  );
}

function AgentRow({ row, selected, onClick, checked, onCheck }: {
  row: RosterRow; selected?: boolean; onClick?: () => void;
  checked?: boolean; onCheck?: (e: React.MouseEvent) => void;
}) {
  const { agent, stats, statsKnown } = row;
  const rate = stats?.successRatePct ?? null;

  // 셋을 구분한다: 모름(원천 없음) / 관측 없음(0회) / 실제 수치.
  // 이걸 섞으면 "안 불림"이 "실패"로 읽힌다.
  const rateText = !statsKnown ? '?' : rate === null ? '—' : `${rate.toFixed(0)}%`;
  const rateTitle = !statsKnown
    ? 'Pulse 를 읽을 수 없어 성공률을 알 수 없습니다'
    : rate === null ? '이 기간에 호출 기록이 없습니다' : undefined;
  // 색은 **문제일 때만**. 정상까지 색칠하면 어긋난 곳이 묻힌다.
  const rateInk = !statsKnown || rate === null ? 'var(--a-ink-mute)'
    : rate >= 90 ? 'var(--a-ink)'
    : rate >= 70 ? 'var(--a-warn-ink)' : 'var(--a-crit-ink)';

  const st = STATUS_BADGE[statusOf(agent)] || STATUS_BADGE.active;
  const reason = attentionReason(row) as string | null;

  return (
    <div
      onClick={onClick}
      className="a-row cursor-pointer"
      style={{
        gridTemplateColumns: 'auto minmax(0,1fr) auto auto',
        background: selected ? 'color-mix(in srgb, var(--a-info-mark) 12%, transparent)' : undefined,
        boxShadow: selected ? 'inset 0 0 0 1px color-mix(in srgb, var(--a-info-mark) 34%, transparent)' : undefined,
      }}
    >
      {/* 선택 — 100건을 손보려면 하나씩 클릭할 수 없다 */}
      <span onClick={(e) => { e.stopPropagation(); onCheck?.(e); }}
        style={{
          width: 15, height: 15, borderRadius: 4, cursor: 'pointer', display: 'inline-block',
          border: `1px solid ${checked ? 'var(--a-info-mark)' : 'var(--a-line)'}`,
          background: checked ? 'var(--a-info-mark)' : 'transparent',
        }} />

      <div className="min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate" style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)', fontWeight: 550 }}>
            {agent.agent_id}
          </span>
          {isGenerated(agent) && (
            <span className="a-label" style={{ fontSize: 10, letterSpacing: '.04em' }}>FORGE</span>
          )}
          {/* active 는 배지를 그리지 않는다 — 정상이 기본값이고, 모두에 배지를 달면
              진짜 신호(draft·retired)가 묻힌다 */}
          {st.label !== 'active' && (
            <span className={`a-badge ${st.cls}`} title={st.hint}>{st.label}</span>
          )}
        </div>
        {/* 사유가 있으면 이름보다 먼저 — 관리 화면에서 중요한 건 정체가 아니라 상태다 */}
        {reason ? (
          <p className="truncate" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 2 }}>
            {reason}
          </p>
        ) : agent.name && agent.name !== agent.agent_id ? (
          <p className="truncate" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 2 }}>
            {agent.name}
          </p>
        ) : null}
      </div>

      <span className="a-num" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)' }}>
        {stats ? `${fmtCount(stats.total_calls)} calls` : ''}
      </span>

      <span className="a-num" title={rateTitle}
        style={{ fontSize: 'var(--a-t-base)', color: rateInk, minWidth: 46, textAlign: 'right' }}>
        {rateText}
      </span>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// Donut Chart (SVG)
// ══════════════════════════════════════════════════════════════

function DonutChart({ percentage, size = 120, strokeWidth = 10, color }: { percentage: number; size?: number; strokeWidth?: number; color: string }) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (percentage / 100) * circumference;
  const center = size / 2;

  return (
    <svg width={size} height={size} className="transform -rotate-90">
      <circle cx={center} cy={center} r={radius} fill="none" stroke="rgb(30 41 59 / 0.6)" strokeWidth={strokeWidth} />
      <circle
        cx={center} cy={center} r={radius} fill="none" stroke={color} strokeWidth={strokeWidth}
        strokeDasharray={circumference} strokeDashoffset={offset} strokeLinecap="round"
        className="transition-all duration-700 ease-out"
      />
    </svg>
  );
}

// ══════════════════════════════════════════════════════════════
// Agent Detail Panel
// ══════════════════════════════════════════════════════════════

function getGrade(rate: number): { grade: string; color: string; bg: string; label: string } {
  if (rate >= 95) return { grade: 'A+', color: 'text-emerald-400', bg: 'bg-emerald-500/10 border-emerald-500/20', label: 'Excellent' };
  if (rate >= 90) return { grade: 'A', color: 'text-emerald-400', bg: 'bg-emerald-500/10 border-emerald-500/20', label: 'Great' };
  if (rate >= 80) return { grade: 'B', color: 'text-blue-400', bg: 'bg-blue-500/10 border-blue-500/20', label: 'Good' };
  if (rate >= 70) return { grade: 'C', color: 'text-amber-400', bg: 'bg-amber-500/10 border-amber-500/20', label: 'Fair' };
  if (rate >= 50) return { grade: 'D', color: 'text-orange-400', bg: 'bg-orange-500/10 border-orange-500/20', label: 'Needs Improvement' };
  return { grade: 'F', color: 'text-red-400', bg: 'bg-red-500/10 border-red-500/20', label: 'Critical' };
}


/**
 * AgentActions — 상세 패널의 관리 조치 (2026-07-31).
 *
 * 쓰기는 **logos_api 를 거친다**. 브라우저가 ACP(:8888)를 직접 치지 않는다 —
 * ACP 는 인증이 전혀 없다(실측). logos_api 쪽에 fail-closed 허용 목록 관문이 있다.
 *
 * 결과는 `effects` 를 **그대로 펼쳐 보여준다**. 등록부는 바뀌었는데 라우팅 후보
 * 갱신이 실패하면 그 에이전트는 다음 재기동까지 계속 후보다 — 숨기면 안 된다.
 */
function AgentActions({ agent, actorEmail, onDone }: { agent: AgentInfo; actorEmail: string; onDone: () => void }) {
  const row = useMemo(() => ({ agent, stats: null, statsKnown: true }), [agent]);
  const acts = useMemo(
    () => actionsFor([row]) as { id: string; to: string | null; label: string; tone: string; hint: string }[],
    [row],
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ tone: string; text: string; items: { label: string; ok: boolean; value: string | null }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ink: Record<string, string> = {
    good: 'var(--a-good-ink)', warn: 'var(--a-warn-ink)',
    crit: 'var(--a-crit-ink)', info: 'var(--a-info-ink)',
  };

  const run = useCallback(async (act: { id: string; to: string | null; label: string }) => {
    if (needsConfirm(act) && !window.confirm(confirmText(act, [row]))) return;
    const req = requestFor(act, agent.agent_id) as { method: string; path: string; body: unknown } | null;
    if (!req) return;
    setBusy(act.id); setError(null); setResult(null);
    try {
      const res = await fetch(`${LOGOS_API}${req.path}`, {
        method: req.method,
        headers: { 'Content-Type': 'application/json', ...authHeaders(null, actorEmail) },
        body: JSON.stringify(req.body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        // 실패를 성공처럼 보이게 하지 않는다. 서버가 준 사유를 그대로 옮긴다.
        setError((data && (data.detail || data.message)) || `요청 실패 (HTTP ${res.status})`);
        return;
      }
      setResult(readEffects(data) as { tone: string; text: string; items: { label: string; ok: boolean; value: string | null }[] });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : '요청 실패');
    } finally {
      setBusy(null);
    }
  }, [agent.agent_id, row, actorEmail, onDone]);

  return (
    <div style={{ marginTop: 'var(--a-s4)', paddingTop: 'var(--a-s3)', borderTop: '1px solid var(--a-line)' }}>
      <div className="a-label" style={{ marginBottom: 'var(--a-s2)' }}>관리</div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {acts.map((a) => (
          <button key={a.id} type="button" disabled={!!busy} title={a.hint}
            onClick={() => run(a)}
            style={{
              fontSize: 'var(--a-t-body)', color: ink[a.tone] || 'var(--a-ink-dim)',
              border: '1px solid currentColor', borderRadius: 999, padding: '4px 11px',
              background: 'transparent', cursor: busy ? 'wait' : 'pointer',
              opacity: busy && busy !== a.id ? 0.4 : 1,
            }}>
            {busy === a.id ? '적용 중…' : a.label}
          </button>
        ))}

        {/* FORGE 딥링크 — 코드를 보고 고치고 실행하는 곳으로 넘긴다 */}
        <a href={`${FORGE_UI}/forge?acp=${encodeURIComponent(agent.agent_id)}`}
          target="_blank" rel="noopener noreferrer"
          style={{
            fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginLeft: 'auto',
            border: '1px solid var(--a-line)', borderRadius: 999, padding: '4px 11px',
            textDecoration: 'none',
          }}>
          FORGE 에서 코드 열기 ↗
        </a>
      </div>

      {error && (
        <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-crit-ink)', marginTop: 'var(--a-s2)' }}>
          {error}
        </p>
      )}

      {/* 부분 성공을 펼쳐 보여준다 — 무엇이 실패했는지 이름으로 */}
      {result && (
        <div style={{ marginTop: 'var(--a-s2)' }}>
          <p style={{ fontSize: 'var(--a-t-body)',
                      color: result.tone === 'good' ? 'var(--a-ink-dim)' : 'var(--a-warn-ink)' }}>
            {result.text}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
            {result.items.map((it) => (
              <span key={it.label} style={{
                fontSize: 'var(--a-t-body)',
                color: it.ok ? 'var(--a-ink-mute)' : 'var(--a-crit-ink)',
              }}>
                {it.ok ? '✓' : '✗'} {it.label}{it.value ? ` (${it.value})` : ''}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function AgentDetailPanel({ agent, stats, statsKnown, allStats, totalAgents, onClose, actorEmail, onChanged }: {
  agent: AgentInfo;
  stats: PulseAgentStats | null;
  statsKnown: boolean;
  allStats: Record<string, PulseAgentStats> | null;
  totalAgents: number;
  onClose: () => void;
  actorEmail: string;
  onChanged: () => void;
}) {
  // 수치는 전부 Pulse 판정. 여기서 성공률을 다시 세지 않는다.
  const hasStats = !!stats && (stats.total_calls ?? 0) > 0;
  const rate = hasStats ? (stats.successRatePct ?? 0) : 0;
  const grade = hasStats ? getGrade(rate) : null;

  // 순위는 Pulse 수치를 정렬한 것일 뿐 — 새로운 판정이 아니다.
  // (호출 점유율은 계산하지 않는다: Pulse 의 summary.total_calls 는 "요청 수",
  //  agents[] 합계는 "에이전트별 호출"로 의미가 달라 나눗셈이 거짓말을 한다.)
  const entries = Object.entries(allStats || {});
  const sortedByVolume = entries.sort((a, b) => (b[1].total_calls ?? 0) - (a[1].total_calls ?? 0));
  const volumeRank = sortedByVolume.findIndex(([id]) => id === agent.agent_id) + 1;

  const sortedByRate = entries
    .filter(([, s]) => (s.total_calls ?? 0) > 0)
    .sort((a, b) => (b[1].successRatePct ?? 0) - (a[1].successRatePct ?? 0));
  const rateRank = sortedByRate.findIndex(([id]) => id === agent.agent_id) + 1;

  const top5 = sortedByVolume.slice(0, 5);
  const maxCalls = top5.length > 0 ? (top5[0][1].total_calls ?? 1) : 1;

  const donutColor = !hasStats ? 'rgb(100 116 139)' : rate >= 90 ? 'rgb(52 211 153)' : rate >= 70 ? 'rgb(251 191 36)' : 'rgb(248 113 113)';

  return (
    <motion.div
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      className="rounded-xl border border-slate-800/60 bg-slate-900/30 p-5"
    >
      {/* Header */}
      <div className="flex items-start justify-between mb-5">
        <div>
          <h3 className="text-base font-semibold text-slate-200">{agent.agent_id}</h3>
          {agent.name && agent.name !== agent.agent_id && (
            <p className="text-xs text-slate-500 mt-0.5">{agent.name}</p>
          )}
          <div className="flex items-center gap-2 mt-2">
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400">{agent.type}</span>
            {grade && (
              <span className={`text-[10px] px-2 py-0.5 rounded-full border ${grade.bg} ${grade.color}`}>
                Grade {grade.grade}
              </span>
            )}
          </div>
        </div>
        <button onClick={onClose} className="p-1.5 rounded-md text-slate-500 hover:text-slate-300 hover:bg-slate-800/50 transition-colors">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* 관리 조치 — 쓰기는 logos_api 경유, 결과는 effects 그대로 (2026-07-31) */}
      <AgentActions agent={agent} actorEmail={actorEmail} onDone={onChanged} />

      {/* Description */}
      {agent.description && (
        <div className="mb-5 p-3 rounded-lg bg-slate-800/30 border border-slate-800/40">
          <p className="text-xs text-slate-400 leading-relaxed">{agent.description}</p>
        </div>
      )}

      {hasStats ? (
        <>
          {/* Success Rate Donut + Stats */}
          <div className="flex items-center gap-6 mb-6">
            <div className="relative shrink-0">
              <DonutChart percentage={rate} size={100} strokeWidth={8} color={donutColor} />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-lg font-bold text-slate-200">{rate.toFixed(0)}%</span>
                <span className="text-[9px] text-slate-500">success</span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 flex-1">
              <div className="rounded-lg bg-slate-800/30 p-3">
                <p className="text-[10px] text-slate-500 uppercase tracking-wider">Total Calls</p>
                <p className="text-lg font-bold text-slate-200">{fmtCount(stats!.total_calls)}</p>
              </div>
              <div className="rounded-lg bg-slate-800/30 p-3">
                <p className="text-[10px] text-slate-500 uppercase tracking-wider">Errors</p>
                <p className={`text-lg font-bold ${(stats!.error_count ?? 0) > 0 ? 'text-red-400' : 'text-slate-400'}`}>{fmtCount(stats!.error_count)}</p>
              </div>
              <div className="rounded-lg bg-slate-800/30 p-3">
                <p className="text-[10px] text-slate-500 uppercase tracking-wider">Avg Duration</p>
                <p className="text-lg font-bold text-slate-200">
                  {stats!.avg_duration_ms === null ? '—' : `${(stats!.avg_duration_ms / 1000).toFixed(1)}s`}
                </p>
              </div>
              <div className="rounded-lg bg-slate-800/30 p-3">
                <p className="text-[10px] text-slate-500 uppercase tracking-wider">Cost</p>
                <p className="text-lg font-bold text-blue-400">
                  {stats!.total_cost_usd === null ? '—' : `$${stats!.total_cost_usd.toFixed(4)}`}
                </p>
              </div>
            </div>
          </div>

          {/* Rankings */}
          <div className="grid grid-cols-2 gap-3 mb-6">
            <div className="rounded-lg border border-slate-800/40 p-3">
              <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1">Volume Rank</p>
              <div className="flex items-baseline gap-1">
                <span className="text-xl font-bold text-slate-200">#{volumeRank}</span>
                <span className="text-[10px] text-slate-600">of {entries.length} observed</span>
              </div>
            </div>
            <div className="rounded-lg border border-slate-800/40 p-3">
              <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1">Quality Rank</p>
              <div className="flex items-baseline gap-1">
                <span className="text-xl font-bold text-slate-200">#{rateRank}</span>
                <span className="text-[10px] text-slate-600">of {sortedByRate.length}</span>
              </div>
            </div>
          </div>

          {/* Performance Grade Bar */}
          {grade && (
            <div className="mb-6 p-3 rounded-lg border border-slate-800/40">
              <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">Performance Rating</p>
              <div className="flex items-center gap-3">
                <div className="flex-1">
                  <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-700"
                      style={{
                        width: `${rate}%`,
                        background: rate >= 90 ? 'rgb(52 211 153)' : rate >= 70 ? 'rgb(251 191 36)' : 'rgb(248 113 113)',
                      }}
                    />
                  </div>
                  {/* Grade scale */}
                  <div className="flex justify-between mt-1">
                    {['F', 'D', 'C', 'B', 'A', 'A+'].map((g) => (
                      <span key={g} className={`text-[8px] ${grade.grade === g ? grade.color : 'text-slate-700'}`}>{g}</span>
                    ))}
                  </div>
                </div>
                <span className={`text-2xl font-bold ${grade.color}`}>{grade.grade}</span>
              </div>
              <p className={`text-[10px] mt-1.5 ${grade.color}`}>{grade.label}</p>
            </div>
          )}

          {/* Call Volume Comparison (Top 5) */}
          <div className="rounded-lg border border-slate-800/40 p-3">
            <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-3">Call Volume (Top 5)</p>
            <div className="space-y-2">
              {top5.map(([aid, s]) => {
                const isCurrent = aid === agent.agent_id;
                const barWidth = ((s.total_calls ?? 0) / maxCalls) * 100;
                return (
                  <div key={aid} className="flex items-center gap-2">
                    <span className={`text-[10px] w-32 truncate ${isCurrent ? 'text-blue-400 font-medium' : 'text-slate-500'}`}>{aid}</span>
                    <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${isCurrent ? 'bg-blue-500' : 'bg-slate-600'}`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                    <span className={`text-[10px] w-10 text-right font-mono ${isCurrent ? 'text-blue-400' : 'text-slate-600'}`}>{fmtCount(s.total_calls)}</span>
                  </div>
                );
              })}
              {volumeRank > 5 && (
                <div className="flex items-center gap-2 pt-1 border-t border-slate-800/40">
                  <span className="text-[10px] w-32 truncate text-blue-400 font-medium">{agent.agent_id}</span>
                  <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                    <div className="h-full rounded-full bg-blue-500" style={{ width: `${((stats!.total_calls ?? 0) / maxCalls) * 100}%` }} />
                  </div>
                  <span className="text-[10px] w-10 text-right font-mono text-blue-400">{fmtCount(stats!.total_calls)}</span>
                </div>
              )}
            </div>
          </div>
        </>
      ) : !statsKnown ? (
        /* 🎯 "모름" — Pulse 를 못 읽었다. "호출된 적 없음"과 절대 같지 않다. */
        <SourceUnavailable what="이 에이전트의 실행" />
      ) : (
        <div className="text-center py-8">
          <p className="text-3xl mb-2">📊</p>
          <p className="text-sm text-slate-400">이 기간에 호출 기록 없음</p>
          <p className="text-xs text-slate-600 mt-1">Pulse 는 정상 조회됐고, 실제로 호출이 0 입니다</p>
        </div>
      )}

      {/* Agent Info Footer */}
      <div className="mt-5 pt-4 border-t border-slate-800/40">
        <div className="grid grid-cols-2 gap-2 text-[10px]">
          <div><span className="text-slate-600">Agent ID:</span> <span className="text-slate-400 font-mono">{agent.agent_id}</span></div>
          <div><span className="text-slate-600">Type:</span> <span className="text-slate-400">{agent.type}</span></div>
          <div><span className="text-slate-600">Total Agents:</span> <span className="text-slate-400">{totalAgents}</span></div>
          <div>
            <span className="text-slate-600">Pulse:</span>{' '}
            <span className="text-slate-400">{!statsKnown ? '읽을 수 없음' : hasStats ? '관측됨' : '관측 없음'}</span>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

// ══════════════════════════════════════════════════════════════
// Login Screen
// ══════════════════════════════════════════════════════════════

function AdminLogin({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (username === 'admin' && password === 'admin') {
      sessionStorage.setItem('admin_auth', 'true');
      onLogin();
    } else {
      setError('Invalid credentials');
      setTimeout(() => setError(''), 2000);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-sm"
      >
        <div className="rounded-xl border border-slate-800/60 bg-slate-900/60 p-8">
          <div className="text-center mb-8">
            <div className="w-12 h-12 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center mx-auto mb-4">
              <svg className="w-6 h-6 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
            </div>
            <h1 className="text-lg font-medium text-slate-200">Admin Dashboard</h1>
            <p className="text-xs text-slate-500 mt-1">LogosAI System Administration</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-[11px] text-slate-500 uppercase tracking-wider mb-1.5">Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:border-blue-500/50 focus:ring-1 focus:ring-blue-500/20 transition-colors"
                placeholder="Enter username"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 uppercase tracking-wider mb-1.5">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:border-blue-500/50 focus:ring-1 focus:ring-blue-500/20 transition-colors"
                placeholder="Enter password"
              />
            </div>

            <AnimatePresence>
              {error && (
                <motion.p
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="text-xs text-red-400 text-center"
                >
                  {error}
                </motion.p>
              )}
            </AnimatePresence>

            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition-colors"
            >
              Sign In
            </button>
          </form>

          <div className="mt-6 text-center">
            <a href="/" className="text-xs text-slate-500 hover:text-slate-400 transition-colors">Back to Home</a>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// Access Denied
// ══════════════════════════════════════════════════════════════

function AccessDenied() {
  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center">
      <div className="text-center">
        <p className="text-4xl mb-4">&#x1f512;</p>
        <h1 className="text-xl font-bold text-white mb-2">Access Denied</h1>
        <p className="text-sm text-slate-400">You don&apos;t have permission to access the admin dashboard.</p>
        <a href="/" className="inline-block mt-4 text-sm text-blue-400 hover:text-blue-300">Back to Home</a>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// Main Dashboard
// ══════════════════════════════════════════════════════════════

export default function AdminDashboard() {
  const { data: session, status } = useSession();
  const [adminAuth, setAdminAuth] = useState(false);
  const [section, setSection] = useState<Section>('overview');
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  // 판정 원천 — 각각 loading/ok/unavailable 을 따로 들고 있어야
  // "아직 안 왔다"와 "못 읽는다"를 화면에서 구분할 수 있다.
  const [dashboardSrc, setDashboardSrc] = useState<SourceState>(loading());
  const [driftSrc, setDriftSrc] = useState<SourceState>(loading());
  const [assetsSrc, setAssetsSrc] = useState<SourceState>(loading());
  const [topologySrc, setTopologySrc] = useState<SourceState>(loading());
  // 서브시스템 8칸 + 손봐야 할 것 (subsystems_contract.md, 2026-08-18).
  // 예전엔 dashboard·drift 두 원천만 읽어서 "GNN+RL 채택률 0%"·"병렬 검증
  // 5/10 실패" 가 화면에 아예 없었다 — 둘 다 기존 1위보다 큰 문제였다.
  const [subsystemsSrc, setSubsystemsSrc] = useState<SourceState>(loading());
  // 런타임 이벤트 집계 — Overview 배경 줄(자동 재기동·회로 차단·크래시 루프)
  const [eventsSrc, setEventsSrc] = useState<SourceState>(loading());
  // 하네스 설정 — ACP 만 아는 사실이다(env + 코드 속성). Pulse 는 갖고 있지 않다.
  const [harnessSrc, setHarnessSrc] = useState<SourceState>(loading());
  const [acpReachable, setAcpReachable] = useState<boolean | null>(null);
  // 기간 — Overview 의 컨트롤이 바꾼다. 바뀌면 Pulse 원천 전부를 다시 읽는다.
  // ⚠️ 기간 파라미터가 없는 원천(decisions·test_runs·learning)은 이 선택과
  //    무관하다. 그 사실은 화면이 `누적` 배지로 밝힌다.
  const [period, setPeriod] = useState<string>(PULSE_PERIOD);
  // 마지막 수집 시각 — "언제 본 화면인가"를 머리에 적기 위해서다.
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<AgentInfo | null>(null);

  // ── Check sessionStorage for admin auth ──
  useEffect(() => {
    if (sessionStorage.getItem('admin_auth') === 'true') {
      setAdminAuth(true);
    }
  }, []);

  // ── 딥링크: #harness → 하네스 섹션 (tracks.md §3-b) ──
  // Pulse 의 at_risk 행에서 넘어오는 링크가 착지하는 자리. 모르는 해시는 무시한다.
  useEffect(() => {
    const apply = () => {
      const s = sectionFromHash(window.location.hash);
      if (s) setSection(s);
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, []);

  // ── Access Control ──
  const isPersonalMode = AUTH_MODE === 'personal';
  const userEmail = isPersonalMode ? PERSONAL_EMAIL : session?.user?.email || '';

  // 명단이 비면 아무도 통과하지 못한다 (판정: utils/adminAccess.mjs).
  // ⚠️ 화면을 가릴 뿐이다 — 실제 경계는 logos_api 의 관리자 관문이다.
  const hasAccess = hasAdminAccess({
    authMode: AUTH_MODE,
    hasSession: !!session,
    email: userEmail,
    adminEmails: ADMIN_EMAILS,
  });

  // ⚠️ 훅은 **early return 보다 위**에 있어야 한다 (2026-07-31 사고).
  // 아래 `if (!hasAccess) return …` / `if (!adminAuth) return …` 뒤에 두었더니
  // 로그인 전엔 훅이 적게 실행되고 로그인 후 늘어나
  // "Rendered more hooks than during the previous render" 로 화면이 통째로 죽었다.
  // 프로덕션 빌드에서는 에러 경계가 삼켜 "This page couldn't load" 만 보였다.
  // 훅이 이 값에 의존하므로 함께 위로 올린다 (파생일 뿐 훅은 아니다).
  const agentStats = indexAgentStats(dashboardSrc) as Record<string, PulseAgentStats> | null;
  const roster = joinRoster(agents, agentStats) as RosterRow[];

  // 명부 관리 상태 (2026-07-31) — 기본 정렬은 이름이 아니라 **할 일 순**이다.
  const [rq, setRq] = useState('');
  const [rStatus, setRStatus] = useState('all');
  const [rOrigin, setROrigin] = useState('all');
  const [rActivity, setRActivity] = useState('all');
  const [rSort, setRSort] = useState('attention');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // 기본은 **사용 빈도 뷰**. 전체 목록은 특정 개체를 찾을 때만 필요하다.
  const [rView, setRView] = useState<'usage' | 'list'>('usage');

  const visibleRoster = useMemo(
    () => sortRows(applyFilters(roster, { q: rq, status: rStatus, origin: rOrigin, activity: rActivity }), rSort) as RosterRow[],
    [roster, rq, rStatus, rOrigin, rActivity, rSort],
  );
  const pickedRows = useMemo(
    () => roster.filter(r => picked.has(r.agent.agent_id)),
    [roster, picked],
  );
  const usage = useMemo(() => buildUsageView(roster, { topN: 8 }) as UsageView, [roster]);
  const attn = useMemo(() => attentionGroups(roster) as AttnGroup[], [roster]);

  const togglePick = useCallback((id: string) => {
    setPicked(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }, []);

  // ── Data Fetching ──
  //
  // 두 갈래로만 읽는다:
  //   ACP  → 명부(지금 살아있는 에이전트)와 ACP 자신의 런타임 사실
  //   Pulse → 그 밖의 모든 판정(실행·성공률·비용·유령·불일치·서비스 가동)
  // 두 갈래는 서로의 사실을 다시 계산하지 않는다.

  /** Pulse 판정 원천 1개 조회 — 실패는 반드시 unavailable 로 남긴다(빈 값으로 삼키지 않음) */
  const fetchPulse = useCallback(async (
    path: string,
    setter: (s: SourceState) => void,
  ) => {
    try {
      const r = await fetch(`${PULSE_API}${path}`, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) { setter(unavailable(`HTTP ${r.status}`)); return; }
      setter(ok(await r.json()));
    } catch (e) {
      // 🎯 여기서 조용히 빈 객체를 넣으면 화면이 "이상 없음"으로 보인다.
      //    사유를 붙여 "모름"으로 남긴다.
      setter(unavailable(e instanceof Error ? e.message : String(e)));
    }
  }, []);

  const fetchData = useCallback(async () => {
    const q = `?period=${period}`;
    await Promise.all([
      // ── ACP: 명부 + 런타임 사실 (판정 아님) ──
      (async () => {
        try {
          const [infoResp, agentResp] = await Promise.all([
            fetch(`${ACP_URL}/jsonrpc`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'get_server_info' }),
              signal: AbortSignal.timeout(10000),
            }),
            fetch(`${ACP_URL}/jsonrpc`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'list_agents' }),
              signal: AbortSignal.timeout(10000),
            }),
          ]);
          if (infoResp.ok) setServerInfo((await infoResp.json()).result ?? null);
          if (agentResp.ok) setAgents((await agentResp.json()).result?.agents || []);
          setAcpReachable(infoResp.ok || agentResp.ok);
        } catch (e) {
          console.error('[admin] ACP 명부 조회 실패:', e);
          setAcpReachable(false);
        }
      })(),
      // ── ACP: 실행 가드레일 설정 (판정 아님 — 프로세스 안의 사실) ──
      //    Pulse 로 갈 수 없다. 값이 ACP 프로세스의 env + 에이전트 코드 속성에서
      //    나오므로 그 프로세스만 답할 수 있다. 조회 전용(등급 read).
      (async () => {
        try {
          const r = await fetch(`${ACP_URL}/api/harness`, { signal: AbortSignal.timeout(10000) });
          if (!r.ok) { setHarnessSrc(unavailable(`HTTP ${r.status}`)); return; }
          setHarnessSrc(ok(await r.json()));
        } catch (e) {
          // 빈 값으로 삼키면 화면이 "가드레일 없음"과 "모름"을 구분 못 한다.
          setHarnessSrc(unavailable(e instanceof Error ? e.message : String(e)));
        }
      })(),
      // ── Pulse: 판정 ──
      fetchPulse(`/api/v1/dashboard${q}`, setDashboardSrc),
      fetchPulse(`/api/v1/system/drift${q}`, setDriftSrc),
      fetchPulse(`/api/v1/system/assets${q}`, setAssetsSrc),
      fetchPulse(`/api/v1/system/topology${q}`, setTopologySrc),
      fetchPulse(`/api/v1/system/subsystems${q}`, setSubsystemsSrc),
      fetchPulse(`/api/v1/events/stats${q}`, setEventsSrc),
    ]);
    setUpdatedAt(Date.now());
    setIsLoading(false);
  }, [fetchPulse, period]);

  useEffect(() => {
    if (hasAccess && adminAuth) {
      fetchData();
      const interval = setInterval(fetchData, 30000);
      return () => clearInterval(interval);
    }
  }, [hasAccess, adminAuth, fetchData]);

  // Pipeline 섹션은 PipelineView 컴포넌트가 SSE 수명·재연결·표시를 모두 맡는다.

  // ── Auth Loading ──
  if (!isPersonalMode && status === 'loading') {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-slate-600 border-t-slate-300 rounded-full animate-spin" />
      </div>
    );
  }

  if (!hasAccess) return <AccessDenied />;
  if (!adminAuth) return <AdminLogin onLogin={() => setAdminAuth(true)} />;

  // ── 판정 읽기 (계산이 아니라 선택) ──
  // 아래 값이 null 이면 "그 판정 원천을 읽을 수 없다"는 뜻이다. 0 이 아니다.
  const execution = summarizeExecution(dashboardSrc);

  const drift = summarizeDrift(driftSrc) as {
    groups: DriftGroup[]; totalCount: number; criticalCount: number;
    unavailableSources: { id?: string; error?: string }[]; period: string | null;
  } | null;
  const assetSources = summarizeAssetSources(assetsSrc) as AssetSource[] | null;
  const discrepancies = selectDiscrepancies(assetsSrc, driftSrc) as Discrepancy[] | null;
  const topology = deriveServices(topologySrc) as TopologyService[] | null;

  // 🎯 가동 서비스 수를 여기서 세지 않는다 (2026-08-17).
  //    예전엔 `port !== null` 중 `live === true` 를 여기서 빼기 계산해 Overview 로
  //    넘겼다. 그런데 Overview 는 "어느 서비스가 언제부터 멈췄나"를 말하려고 같은
  //    원문(topologySrc)에서 상태를 다시 읽어야 한다 — 세는 곳이 둘이 되면 두
  //    숫자가 갈린다. 이제 `utils/overviewInsights.classifyServiceHealth` 하나가
  //    집합(ported)과 개수(upCount)를 함께 만든다. 집합 정의는 예전과 동일하다.

  // Pulse 판정 원천 중 하나라도 못 읽으면 화면 상단에 알린다.
  const deadSources = [
    { name: 'dashboard', src: dashboardSrc },
    { name: 'drift', src: driftSrc },
    { name: 'assets', src: assetsSrc },
    { name: 'topology', src: topologySrc },
    // 서브시스템은 8칸 + 손봐야 할 것의 유일한 원천이다. 못 읽으면 화면 절반이
    // 모름이 된다 — 배너 없이 조용히 두면 "이상 없음"으로 오독된다.
    { name: 'subsystems', src: subsystemsSrc },
    // events 는 배경 줄이라 배너까지 올리지 않는다. 대신 그 줄이 직접
    // "이벤트 원천을 읽지 못했습니다" 라고 말한다 (0건이라 말하지 않는다).
  ].filter(s => s.src.status === UNAVAILABLE);

  const handleLogout = () => {
    sessionStorage.removeItem('admin_auth');
    setAdminAuth(false);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 flex">
      {/* ═══ Sidebar ═══ */}
      <aside className={`sticky top-0 h-screen border-r border-slate-800/60 bg-slate-950 flex flex-col transition-all duration-200 ${sidebarCollapsed ? 'w-16' : 'w-56'}`}>
        {/* Logo */}
        <div className="h-14 flex items-center px-4 border-b border-slate-800/60 shrink-0">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center">
                <svg className="w-4 h-4 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </div>
              <span className="text-sm font-medium text-slate-300">Admin</span>
            </div>
          )}
          <button
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className={`p-1.5 rounded-md text-slate-500 hover:text-slate-300 hover:bg-slate-800/50 transition-colors ${sidebarCollapsed ? 'mx-auto' : 'ml-auto'}`}
          >
            <svg className={`w-4 h-4 transition-transform ${sidebarCollapsed ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
            </svg>
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 py-3 px-2 space-y-0.5">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              onClick={() => setSection(item.id)}
              title={sidebarCollapsed ? item.label : undefined}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors ${
                section === item.id
                  ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20'
                  : 'text-slate-500 hover:text-slate-300 hover:bg-slate-800/40 border border-transparent'
              } ${sidebarCollapsed ? 'justify-center' : ''}`}
            >
              {item.icon}
              {!sidebarCollapsed && <span>{item.label}</span>}
              {!sidebarCollapsed && item.id === 'agents' && agents.length > 0 && (
                <span className="ml-auto text-[10px] font-mono text-slate-600">{agents.length}</span>
              )}
            </button>
          ))}

          {/* ═══ 바로가기 — admin 밖으로 나가는 문 ═══
              본 메뉴와 구분선으로 갈라 둔다. 위는 이 화면 안의 섹션,
              아래는 여기를 떠나는 링크다. 같은 목록에 두면 그 차이가 안 보인다. */}
          <div className="pt-3 mt-3 border-t border-slate-800/60">
            {!sidebarCollapsed && (
              <p className="px-3 pb-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-600">
                바로가기
              </p>
            )}
            {QUICK_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                {...(link.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                title={sidebarCollapsed ? `${link.label} — ${link.desc}` : link.desc}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-slate-500 hover:text-slate-300 hover:bg-slate-800/40 border border-transparent transition-colors ${
                  sidebarCollapsed ? 'justify-center' : ''
                }`}
              >
                <span className="text-base leading-none w-4 text-center">{link.icon}</span>
                {!sidebarCollapsed && <span className="truncate">{link.label}</span>}
                {!sidebarCollapsed && link.external && (
                  // 다른 서비스로 나간다는 표시 — 새 탭이 갑자기 뜨는 이유를 미리 알린다.
                  <svg className="w-3 h-3 ml-auto shrink-0 text-slate-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                  </svg>
                )}
              </a>
            ))}
          </div>
        </nav>

        {/* Sidebar footer */}
        <div className="p-3 border-t border-slate-800/60 shrink-0 space-y-1">
          <a
            href="/"
            className={`flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-slate-500 hover:text-slate-300 hover:bg-slate-800/40 transition-colors ${sidebarCollapsed ? 'justify-center' : ''}`}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            {!sidebarCollapsed && <span>Back to Home</span>}
          </a>
          <button
            onClick={handleLogout}
            className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-slate-500 hover:text-red-400 hover:bg-red-500/5 transition-colors ${sidebarCollapsed ? 'justify-center' : ''}`}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            {!sidebarCollapsed && <span>Logout</span>}
          </button>
        </div>
      </aside>

      {/* ═══ Main Content ═══ */}
      <div className="flex-1 flex flex-col min-h-screen">
        {/* Top bar */}
        <header className="sticky top-0 z-40 h-14 border-b border-slate-800/60 bg-slate-950/95 backdrop-blur-sm flex items-center justify-between px-6 shrink-0">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-medium text-slate-200">{NAV_ITEMS.find(n => n.id === section)?.label}</h2>
            {section === 'overview' && serverInfo && (
              <span className="text-[10px] text-slate-600 font-mono">v{serverInfo.version}</span>
            )}
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span>{userEmail || 'admin'}</span>
            <span className="text-slate-700">|</span>
            <span>{AUTH_MODE}</span>
            <button onClick={fetchData} className="ml-2 p-1.5 rounded-md hover:bg-slate-800/50 text-slate-500 hover:text-slate-300 transition-colors" title="Refresh">
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
          </div>
        </header>

        {/* Content */}
        <main className="flex-1 p-6 overflow-y-auto">
          {isLoading ? (
            <div className="flex items-center justify-center h-64">
              <div className="w-6 h-6 border-2 border-slate-600 border-t-slate-300 rounded-full animate-spin" />
            </div>
          ) : (
            <AnimatePresence mode="wait">
              {/* ═══ Overview ═══ */}
              {/* 표시는 전부 OverviewView 가 맡는다 (2026-08-03 재작성).
                  판정 헬퍼는 utils/overviewInsights.mjs + node 테스트 41개.
                  여기서는 이미 읽어둔 판정을 넘기기만 한다. */}
              {section === 'overview' && (
                <motion.div key="overview" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <OverviewView
                    period={period}
                    onPeriodChange={setPeriod}
                    updatedAt={updatedAt}
                    pulseUiUrl={PULSE_UI}
                    deadSources={deadSources}
                    dashboardSrc={dashboardSrc}
                    driftSrc={driftSrc}
                    assetsSrc={assetsSrc}
                    topologySrc={topologySrc}
                    subsystemsSrc={subsystemsSrc}
                    eventsSrc={eventsSrc}
                    execution={execution}
                    drift={drift}
                    assetSources={assetSources}
                    discrepancies={discrepancies}
                    topology={topology}
                    agents={agents}
                    serverInfo={serverInfo}
                    acpReachable={acpReachable}
                  />
                </motion.div>
              )}

              {/* ═══ Agents ═══ */}
              {section === 'agents' && (
                <motion.div key="agents" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <div className={`grid gap-5 ${selectedAgent ? 'grid-cols-1 lg:grid-cols-[1fr_420px]' : 'grid-cols-1'}`}>
                    {/* Agent List */}
                    <div className="rounded-xl border border-slate-800/60 bg-slate-900/30 p-5">
                      <div className="flex items-center justify-between mb-4">
                        {/* 명부는 ACP 직접 조회 — "지금 살아있는 목록"은 판정이 아니라 사실이고,
                            Pulse 는 개수만 알 뿐 설명·타입을 갖고 있지 않다. */}
                        <h3 className="text-sm font-semibold text-slate-300">Live Agents ({agents.length}) <span className="text-[10px] font-normal text-slate-600">· acp</span></h3>
                        <span className="text-[10px] text-slate-600">
                          Auto Selection: {serverInfo?.auto_agent_selection ? '✅ ON' : '❌ OFF'}
                        </span>
                      </div>
                      {agentStats === null && (
                        <div className="mb-2"><SourceUnavailable what="에이전트별 수치" error={dashboardSrc.error} compact /></div>
                      )}
                      {/* 수명주기 구성 (B1) — 목록 위에 한 줄. 어떤 상태가 몇 건인지
                          먼저 보이지 않으면 100줄을 스크롤해야 알 수 있다.
                          막대 폭 = 실제 비율, 라벨은 언제나 동반한다. */}
                      {/* 보기 전환 — 기본은 빈도, 전체 목록은 찾을 때만 */}
                      <div style={{ display: 'flex', gap: 6, marginBottom: 'var(--a-s3)' }}>
                        <Chip active={rView === 'usage'} onClick={() => setRView('usage')}>사용 빈도</Chip>
                        <Chip active={rView === 'list'} onClick={() => setRView('list')}>전체 목록</Chip>
                      </div>

                      {rView === 'usage' && (
                        <UsagePanel
                          usage={usage} attn={attn} roster={roster}
                          selectedId={selectedAgent?.agent_id}
                          onPick={(a) => setSelectedAgent(selectedAgent?.agent_id === a.agent_id ? null : a)}
                        />
                      )}

                      {rView === 'list' && <>
                      <RosterToolbar
                        all={roster} shown={visibleRoster}
                        q={rq} setQ={setRq}
                        status={rStatus} setStatus={setRStatus}
                        origin={rOrigin} setOrigin={setROrigin}
                        activity={rActivity} setActivity={setRActivity}
                        sort={rSort} setSort={setRSort}
                      />
                      <BulkBar rows={pickedRows} onClear={() => setPicked(new Set())} />

                      <div className="space-y-0.5 max-h-[calc(100vh-320px)] overflow-y-auto">
                        {visibleRoster.map((row) => (
                          <AgentRow
                            key={row.agent.agent_id}
                            row={row}
                            selected={selectedAgent?.agent_id === row.agent.agent_id}
                            checked={picked.has(row.agent.agent_id)}
                            onCheck={() => togglePick(row.agent.agent_id)}
                            onClick={() => setSelectedAgent(selectedAgent?.agent_id === row.agent.agent_id ? null : row.agent)}
                          />
                        ))}
                        {/* 빈 상태도 화면이다 — 왜 비었는지 말한다 */}
                        {!visibleRoster.length && (
                          <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', padding: 'var(--a-s4)' }}>
                            조건에 맞는 에이전트가 없습니다. 검색어나 필터를 지워 보세요.
                          </p>
                        )}
                      </div>
                      </>}
                    </div>

                    {/* Agent Detail Panel */}
                    <AnimatePresence>
                      {selectedAgent && (
                        <AgentDetailPanel
                          key={selectedAgent.agent_id}
                          agent={selectedAgent}
                          stats={agentStats?.[selectedAgent.agent_id] ?? null}
                          statsKnown={agentStats !== null}
                          allStats={agentStats}
                          totalAgents={agents.length}
                          onClose={() => setSelectedAgent(null)}
                          actorEmail={userEmail}
                          onChanged={fetchData}
                        />
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>
              )}

              {/* ═══ Services ═══ */}
              {section === 'services' && (
                <motion.div key="services" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <div className="space-y-4">
                    {/* 가동 여부·관측 span 모두 Pulse topology 판정. 브라우저가 포트를 직접 찌르지 않는다. */}
                    {topology === null ? (
                      <SourceUnavailable what="서비스 토폴로지" error={topologySrc.error} />
                    ) : topology.map((svc) => (
                      <div key={svc.id} className="rounded-xl border border-slate-800/60 bg-slate-900/30 p-5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <ServiceDot live={svc.live} />
                            <h3 className="text-sm font-semibold text-slate-200">{svc.label}</h3>
                            {svc.port !== null && <span className="text-xs font-mono text-slate-600">:{svc.port}</span>}
                          </div>
                          <div className="flex items-center gap-4">
                            <span className="text-[10px] text-slate-600" title="이 기간에 이 서비스에서 관측된 span 수">
                              {fmtCount(svc.spanCount)} spans
                            </span>
                            <span className={`text-xs px-2 py-0.5 rounded ${
                              svc.live === true ? 'bg-emerald-500/10 text-emerald-400'
                                : svc.live === false ? 'bg-red-500/10 text-red-400'
                                  : 'bg-slate-500/10 text-slate-500'
                            }`}
                              title={svc.live === null ? '포트가 없는 논리 구성요소 — 가동 판정 대상이 아님' : undefined}>
                              {svc.live === true ? 'Running' : svc.live === false ? 'Stopped' : '판정 대상 아님'}
                            </span>
                          </div>
                        </div>
                        {svc.observed === false && (
                          <p className="mt-2 text-[10px] text-slate-600">이 기간에 관측된 실행이 없습니다 (가동 여부와 별개)</p>
                        )}
                        {svc.port !== null && (
                          <div className="mt-3 text-xs text-slate-500">
                            <a href={`http://localhost:${svc.port}`} target="_blank" rel="noopener noreferrer"
                              className="text-blue-400/60 hover:text-blue-400">
                              http://localhost:{svc.port}
                            </a>
                          </div>
                        )}
                      </div>
                    ))}

                    {serverInfo && (
                      <div className="rounded-xl border border-slate-800/60 bg-slate-900/30 p-5">
                        <h3 className="text-sm font-semibold text-slate-300 mb-3">ACP Server Details</h3>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                          <div><span className="text-slate-500">Version:</span> <span className="text-slate-300">{serverInfo.version}</span></div>
                          <div><span className="text-slate-500">Agents:</span> <span className="text-slate-300">{serverInfo.num_agents}</span></div>
                          <div><span className="text-slate-500">Uptime:</span> <span className="text-slate-300">{serverInfo.uptime?.split('.')[0]}</span></div>
                          <div><span className="text-slate-500">Auto Select:</span> <span className="text-slate-300">{serverInfo.auto_agent_selection ? 'ON' : 'OFF'}</span></div>
                        </div>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}

              {/* ═══ Harness — 실행 가드레일 (조회 전용) ═══ */}
              {section === 'harness' && (
                <motion.div key="harness" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <HarnessView source={harnessSrc} actorEmail={userEmail}
                    allAgentIds={agents.length ? agents.map((a) => a.agent_id) : null} />
                </motion.div>
              )}

              {/* ═══ Node Tokens — 외부 노드 신원 발급·회수 (쓰기: logos_api 경유) ═══
                  딥링크 `#nodetokens` 는 Pulse 의 관측 탭이 가리키는 주소다
                  (tracks.md 5차). 섹션 id 를 바꾸면 그 링크가 죽는다. */}
              {section === 'nodetokens' && (
                <motion.div key="nodetokens" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <NodeTokensView actorEmail={userEmail} />
                </motion.div>
              )}

              {/* ═══ Pipeline Monitor ═══ */}
              {section === 'pipeline' && (
                <motion.div key="pipeline" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <PipelineView acpUrl={ACP_URL} active={section === 'pipeline'} />
                </motion.div>
              )}

              {/* Quick Links 는 더 이상 섹션이 아니다 — 사이드바 하단 '바로가기'
                  카테고리로 옮겼다(QUICK_LINKS). admin 안의 화면이 아니라 밖으로
                  나가는 문이라, 섹션 목록에 섞여 있으면 그 차이가 안 보인다. */}
            </AnimatePresence>
          )}
        </main>
      </div>
    </div>
  );
}
