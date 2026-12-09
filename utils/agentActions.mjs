/**
 * agentActions.mjs — 관리 조치의 순수 판정 (2026-07-31).
 *
 * 조치는 되돌리기 어렵다. 그래서 **무엇이 가능한가 · 무엇을 확인받아야 하는가 ·
 * 결과를 어떻게 읽을 것인가** 를 렌더러가 아니라 여기서 정한다.
 *
 * 쓰기 경로: 브라우저 → logos_api(:8090) → ACP(:8888).
 * ACP 를 브라우저가 직접 치지 않는다 — ACP 는 인증이 전혀 없다(실측).
 */

import { statusOf } from './agentRoster.mjs';

export const STATUSES = ['draft', 'active', 'deprecated', 'retired'];

/**
 * 전이 규칙. 한 곳에만 둔다 — 화면·CLI·자동 은퇴 규칙이 각자 판단하면 갈린다.
 *
 * `retired → active` 를 직접 허용하지 않는 이유: 은퇴한 것은 대개 이유가 있고
 * (모듈 파일 없음 등) 복귀는 **검증을 거쳐야** 한다. draft 를 지나게 한다.
 */
const ALLOWED = {
  draft: ['active', 'deprecated', 'retired'],
  active: ['deprecated', 'retired'],
  deprecated: ['active', 'retired'],
  retired: ['draft'],
};

export function canTransition(from, to) {
  const f = String(from || 'active').toLowerCase();
  const t = String(to || '').toLowerCase();
  if (!STATUSES.includes(t)) return false;
  return (ALLOWED[f] || []).includes(t);
}

/** 조치 라벨 — 사용자는 상태 이름이 아니라 "무엇을 하는가"로 읽는다. */
const ACTION_META = {
  active: { id: 'promote', label: '운영으로 승격', tone: 'good',
    hint: '라우팅 후보에 포함된다' },
  deprecated: { id: 'deprecate', label: '대체됨으로', tone: 'warn',
    hint: '신규 선택에서 빠진다. 기존 호출은 계속 동작한다' },
  retired: { id: 'retire', label: '은퇴시키기', tone: 'crit',
    hint: '로드하지 않는다. 코드는 보존되고 되돌릴 수 있다' },
  draft: { id: 'restore', label: '초안으로 복원', tone: 'info',
    hint: '다시 검증 대상이 된다. 아직 라우팅 후보는 아니다' },
};

/**
 * 선택된 행들에 **실제로 가능한** 조치.
 * 하나라도 불가능한 대상이 섞이면 그 조치는 내지 않는다 —
 * 절반만 적용되는 일괄 조치가 가장 나쁘다.
 */
export function actionsFor(rows) {
  const list = rows || [];
  if (!list.length) return [];
  const froms = list.map((r) => statusOf(r.agent));
  const out = [];
  for (const to of STATUSES) {
    if (froms.every((f) => canTransition(f, to))) {
      out.push({ ...ACTION_META[to], to, count: list.length });
    }
  }
  // 삭제는 상태 전이가 아니다 — 항상 마지막, 항상 확인
  out.push({
    id: 'delete', to: null, label: '등록에서 삭제', tone: 'crit',
    hint: '코드는 격리 보관되고 되살릴 수 있다', count: list.length,
  });
  return out;
}

/** 되돌리기 어려운 조치인가 — 확인 대화를 띄울 기준. */
export function needsConfirm(action) {
  return !!action && (action.id === 'delete' || action.id === 'retire');
}

/** 확인 문구. 무엇이 몇 개에 일어나는지 **구체적으로** 말한다. */
export function confirmText(action, rows) {
  if (!action) return '';
  const n = (rows || []).length;
  const names = (rows || []).slice(0, 3).map((r) => r.agent.agent_id).join(', ');
  const more = n > 3 ? ` 외 ${n - 3}개` : '';
  if (action.id === 'delete') {
    return `${n}개를 등록에서 삭제합니다 (${names}${more}).\n`
      + '코드 파일은 지우지 않고 quarantine 으로 옮겨 보관합니다 — 되살릴 수 있습니다.';
  }
  return `${n}개를 은퇴시킵니다 (${names}${more}).\n`
    + '로드하지 않게 되지만 코드·이력은 보존되고 되돌릴 수 있습니다.';
}

/** 요청 명세. 렌더러가 URL·메서드를 짜지 않게 한다. */
export function requestFor(action, agentId, reason) {
  if (!action || !agentId) return null;
  if (action.id === 'delete') {
    return { method: 'DELETE', path: `/api/v1/agents/${encodeURIComponent(agentId)}`,
             body: reason ? { reason } : {} };
  }
  return {
    method: 'PATCH', path: `/api/v1/agents/${encodeURIComponent(agentId)}/status`,
    body: reason ? { status: action.to, reason } : { status: action.to },
  };
}

const EFFECT_LABEL = {
  acp_persisted: '등록부 기록', acp_removed: '등록 삭제',
  acp_unloaded: '메모리 반영', quarantined: '코드 격리 보관',
  ontology_resynced: '라우팅 후보 갱신', event_recorded: '감사 기록',
};

/**
 * 응답의 `effects` 를 사람이 읽는 형태로.
 *
 * **부분 성공을 숨기지 않는 것이 요점이다.** 등록부는 바뀌었는데 라우팅 후보
 * 갱신이 실패했다면, 그 에이전트는 **다음 재기동까지 계속 후보**로 남는다.
 * 그 사실이 화면에 떠야 한다.
 */
export function readEffects(result) {
  const eff = (result && result.effects) || null;
  if (!eff) return { known: false, items: [], failed: [], text: '결과를 알 수 없습니다' };
  const items = Object.entries(eff).map(([k, v]) => ({
    key: k, label: EFFECT_LABEL[k] || k,
    ok: v === true || (typeof v === 'string' && !!v),
    value: typeof v === 'string' ? v : null,
  }));
  const failed = items.filter((i) => !i.ok);
  return {
    known: true, items, failed,
    text: failed.length
      ? `일부만 적용됐습니다 — ${failed.map((f) => f.label).join(' · ')} 실패`
      : '모두 적용됐습니다',
    tone: failed.length ? 'warn' : 'good',
  };
}

/** 여러 건 결과 집계. 성공만 세고 끝내지 않는다. */
export function summarizeResults(results) {
  const list = results || [];
  const ok = list.filter((r) => r.ok && !readEffects(r.result).failed.length);
  const partial = list.filter((r) => r.ok && readEffects(r.result).failed.length);
  const failed = list.filter((r) => !r.ok);
  const parts = [];
  if (ok.length) parts.push(`${ok.length}건 완료`);
  if (partial.length) parts.push(`${partial.length}건 일부만 적용`);
  if (failed.length) parts.push(`${failed.length}건 실패`);
  return {
    ok: ok.length, partial: partial.length, failed: failed.length,
    tone: failed.length ? 'crit' : partial.length ? 'warn' : 'good',
    text: parts.join(' · ') || '변경 없음',
  };
}
