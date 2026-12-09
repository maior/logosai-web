/**
 * agentUsage.mjs — 사용 빈도로 본 에이전트 (2026-07-31).
 *
 * 왜 목록이 힘든가 — 실측이 답한다 (7일):
 *
 *     등록 98 · 사용 31 · 미사용 67
 *     상위 3 = 호출의 37% · 상위 7 = 63%
 *     나머지 24개는 1~3회씩 (대부분 FORGE 생성분)
 *
 * 98줄을 **동등하게** 그리면 일하는 7개가 나머지 91개에 묻힌다.
 * 목록의 문제는 길이가 아니라 **모두를 같은 무게로 그린다는 것**이다.
 *
 * 그래서 셋으로 나눈다:
 *   ① 일하는 것    — 사용량 순, 막대로 크기를 보여준다
 *   ② 꼬리          — 잘게 쓰이는 것들은 **접어서 합계로** (개별로 볼 이유가 적다)
 *   ③ 손봐야 할 것  — 은퇴·미검증·미사용. 개수와 사유만, 펼치면 개체
 *
 * 판정은 전부 여기 순수 함수로. 렌더러는 얇게 둔다.
 */

import { statusOf, isGenerated, attentionReason } from './agentRoster.mjs';

/** 호출 수. 실측을 모르면 null — 0 과 구별한다. */
export function callsOf(row) {
  if (!row || !row.statsKnown) return null;
  return Number((row.stats && row.stats.total_calls) || 0);
}

/**
 * 사용량 뷰.
 *
 * `topN` 은 "몇 개를 개별로 볼 것인가"다. 기본 8 — 실측에서 상위 7이 63%를
 * 차지하므로 그 언저리에서 개별/합계의 경계가 자연스럽다.
 *
 * ⚠️ **실측을 모르는 행은 어디에도 넣지 않는다.** Pulse 를 못 읽었을 때
 * 전부 "미사용"으로 몰면 멀쩡한 에이전트가 은퇴 후보가 된다 —
 * `unknown` 으로 따로 보고한다.
 */
export function buildUsageView(rows, { topN = 8 } = {}) {
  const all = rows || [];
  const unknown = all.filter((r) => callsOf(r) === null);
  const known = all.filter((r) => callsOf(r) !== null);

  const used = known.filter((r) => callsOf(r) > 0)
    .sort((a, b) => callsOf(b) - callsOf(a)
      || String(a.agent.agent_id).localeCompare(String(b.agent.agent_id)));
  const idle = known.filter((r) => callsOf(r) === 0);

  const total = used.reduce((s, r) => s + callsOf(r), 0);
  const working = used.slice(0, topN);
  const tailRows = used.slice(topN);
  const tailCalls = tailRows.reduce((s, r) => s + callsOf(r), 0);

  return {
    total,
    working: working.map((r) => ({
      row: r,
      calls: callsOf(r),
      share: total ? callsOf(r) / total : 0,
    })),
    tail: {
      rows: tailRows,
      count: tailRows.length,
      calls: tailCalls,
      share: total ? tailCalls / total : 0,
    },
    idle,
    unknown,
    usedCount: used.length,
    registered: all.length,
  };
}

/**
 * 막대 폭(%). **선형**이다 — 이 막대의 일은 크기 비교이고,
 * 로그를 쓰면 3배 차이가 1.5배로 보인다.
 * 다만 하한을 둔다: 1회짜리가 0px 이면 "없는 것"으로 읽힌다.
 */
export function barPct(share, min = 1.5) {
  const v = Number(share || 0) * 100;
  return v <= 0 ? 0 : Math.max(min, Math.min(100, v));
}

/** 집중도 한 줄 — "상위 N개가 M%" 는 목록이 못 하는 말이다. */
export function concentrationLine(view, k = 3) {
  if (!view || !view.total) return null;
  const top = view.working.slice(0, k);
  if (!top.length) return null;
  const share = top.reduce((s, w) => s + w.share, 0);
  return {
    k: top.length,
    pct: Math.round(share * 100),
    text: `상위 ${top.length}개가 호출의 ${Math.round(share * 100)}%`,
  };
}

/**
 * 손봐야 할 묶음. 개수와 사유만 내고 개체는 펼칠 때 쓴다.
 * 순서는 관리자가 묻는 순서 — 지울 것 → 대체된 것 → 승격할 것 → 안 쓰이는 것.
 */
export function attentionGroups(rows) {
  const all = rows || [];
  const by = (f) => all.filter(f);
  const groups = [
    {
      id: 'retired', label: '은퇴 상태', tone: 'crit',
      hint: '로드되지 않는다 — 등록만 남아 있다',
      rows: by((r) => statusOf(r.agent) === 'retired'),
    },
    {
      id: 'deprecated', label: '대체됨', tone: 'warn',
      hint: '신규 선택 안 됨 — 기존 호출은 동작한다',
      rows: by((r) => statusOf(r.agent) === 'deprecated'),
    },
    {
      id: 'draft', label: '미검증', tone: 'info',
      hint: '생성 직후 — 라우팅 후보가 아니다. 검증 후 승격 대상',
      rows: by((r) => statusOf(r.agent) === 'draft'),
    },
    {
      id: 'idle', label: '이 기간 미사용', tone: 'mute',
      // 결함이 아니다 — 기간이 짧거나 계절성 업무일 수 있다
      hint: '호출 기록이 없다. 결함이 아니라 관측 사실이다',
      rows: by((r) => statusOf(r.agent) === 'active' && callsOf(r) === 0),
    },
  ];
  return groups.filter((g) => g.rows.length > 0)
    .map((g) => ({ ...g, count: g.rows.length }));
}

/** 요약 한 문장. 숫자만 던지지 않는다. */
export function usageHeadline(view) {
  if (!view) return { text: '', tone: 'mute' };
  const { registered, usedCount, unknown } = view;
  if (!registered) return { text: '등록된 에이전트가 없습니다', tone: 'mute' };
  if (unknown.length === registered) {
    return { text: `${registered}개 등록 · 사용 기록을 읽을 수 없습니다`, tone: 'warn' };
  }
  const conc = concentrationLine(view, 3);
  const head = `${registered}개 중 ${usedCount}개가 일했다`;
  return { text: conc ? `${head} · ${conc.text}` : head, tone: 'ok' };
}

/** 한 행의 보조 설명 — 사유가 있으면 사유, 없으면 이름. */
export function rowCaption(row) {
  const reason = attentionReason(row);
  if (reason) return { text: reason, kind: 'reason' };
  const a = row.agent || {};
  if (a.name && a.name !== a.agent_id) return { text: a.name, kind: 'name' };
  return null;
}

/** FORGE 생성분이 꼬리에 몰려 있는지 — 생성은 쉽고 쓰이기는 어렵다는 신호. */
export function generatedTailSignal(view) {
  if (!view) return null;
  const tailGen = view.tail.rows.filter((r) => isGenerated(r.agent)).length;
  const idleGen = view.idle.filter((r) => isGenerated(r.agent)).length;
  const n = tailGen + idleGen;
  if (!n) return null;
  return {
    count: n,
    text: `FORGE 생성분 ${n}개가 거의 안 쓰인다`,
  };
}
