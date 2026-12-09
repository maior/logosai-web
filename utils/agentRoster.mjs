/**
 * agentRoster.mjs — 에이전트 명부의 순수 판정 (2026-07-31).
 *
 * 왜 필요한가: 등록 103건이고 계속 는다. 목록을 알파벳순으로 100줄 쌓아 두면
 * **"무엇을 손봐야 하는가"** 를 사람이 스크롤로 찾아야 한다. 관리 화면의 일은
 * 데이터를 보여주는 게 아니라 **결정을 돕는 것**이다.
 *
 * 그래서 기본 정렬이 이름이 아니라 **주의도(attention)** 다.
 *
 * 판정 규칙은 전부 여기 순수 함수로 모은다 — 렌더러는 얇게 두고,
 * 규칙은 node 로 검증한다 (이 저장소 관례).
 */

/** 수명주기 상태. 미기재는 active (ACP agent_lifecycle 과 같은 계약). */
export function statusOf(agent) {
  const s = String((agent && agent.status) || '').trim().toLowerCase();
  return s || 'active';
}

/** FORGE 가 만든 것인가. 관리 화면에서 "직접 만든 것"과 나눠 봐야 한다. */
export function isGenerated(agent) {
  return String((agent && agent.agent_id) || '').startsWith('forge_generated');
}

/**
 * 주의도 — 낮을수록 위로 온다.
 *
 * 순서의 근거: 관리자가 실제로 물어보는 질문 순서다.
 *   1. 지워야 할 게 있나        (retired — 로드조차 안 되는데 등록엔 남아 있다)
 *   2. 대체된 게 있나            (deprecated)
 *   3. 승격시킬 게 있나          (draft — 검증 후 active 로 올릴 대상)
 *   4. 안 쓰이는 게 있나         (active 인데 호출 0)
 *   5. 나머지 (정상 운영)
 */
export function attentionRank(row) {
  const st = statusOf(row.agent);
  if (st === 'retired') return 0;
  if (st === 'deprecated') return 1;
  if (st === 'draft') return 2;
  const calls = row.stats ? Number(row.stats.total_calls || 0) : null;
  if (row.statsKnown && (calls === null || calls === 0)) return 3;
  return 4;
}

/** 한 줄로 읽히는 주의 사유. 없으면 null — 정상까지 문구를 달지 않는다. */
export function attentionReason(row) {
  const st = statusOf(row.agent);
  if (st === 'retired') return '로드되지 않음 — 등록만 남아 있다';
  if (st === 'deprecated') return '대체됨 — 신규 선택 안 됨';
  if (st === 'draft') return '미검증 — 라우팅 후보 아님';
  const calls = row.stats ? Number(row.stats.total_calls || 0) : null;
  if (row.statsKnown && (calls === null || calls === 0)) return '이 기간에 호출 없음';
  return null;
}

const _norm = (v) => String(v || '').toLowerCase();

/** 검색 — id·이름·설명·타입을 함께 본다 (사람은 아무 단서로나 찾는다). */
export function matchesQuery(row, q) {
  const needle = _norm(q).trim();
  if (!needle) return true;
  const a = row.agent || {};
  return [a.agent_id, a.name, a.description, a.type]
    .some((f) => _norm(f).includes(needle));
}

/**
 * 필터. `status` 는 상태값 또는 'all',
 * `origin` 은 'all' | 'generated' | 'handwritten',
 * `activity` 는 'all' | 'idle'(호출 0) | 'used'.
 *
 * ⚠️ `idle` 은 **실측을 아는 경우에만** 판정한다. Pulse 를 못 읽으면
 * "호출 0"과 "모름"을 구별할 수 없고, 섞으면 멀쩡한 에이전트가
 * 은퇴 후보로 올라간다.
 */
export function applyFilters(rows, { q = '', status = 'all', origin = 'all', activity = 'all' } = {}) {
  return (rows || []).filter((row) => {
    if (!matchesQuery(row, q)) return false;
    if (status !== 'all' && statusOf(row.agent) !== status) return false;
    if (origin === 'generated' && !isGenerated(row.agent)) return false;
    if (origin === 'handwritten' && isGenerated(row.agent)) return false;
    if (activity !== 'all') {
      if (!row.statsKnown) return false;               // 모름은 어느 쪽도 아니다
      const calls = row.stats ? Number(row.stats.total_calls || 0) : 0;
      if (activity === 'idle' && calls > 0) return false;
      if (activity === 'used' && calls === 0) return false;
    }
    return true;
  });
}

const _calls = (r) => (r.stats ? Number(r.stats.total_calls || 0) : -1);
const _rate = (r) => {
  const v = r.stats && r.stats.successRatePct;
  return typeof v === 'number' ? v : -1;    // 모름은 맨 뒤로
};

/** 정렬. 기본은 이름이 아니라 주의도 — 관리 화면의 기본값은 "할 일"이다. */
export function sortRows(rows, key = 'attention') {
  const out = [...(rows || [])];
  const byId = (a, b) => String(a.agent.agent_id).localeCompare(String(b.agent.agent_id));
  const cmp = {
    attention: (a, b) => (attentionRank(a) - attentionRank(b)) || byId(a, b),
    name: byId,
    calls: (a, b) => (_calls(b) - _calls(a)) || byId(a, b),
    rate: (a, b) => (_rate(b) - _rate(a)) || byId(a, b),
    status: (a, b) => statusOf(a.agent).localeCompare(statusOf(b.agent)) || byId(a, b),
  }[key] || cmp_fallback;
  function cmp_fallback(a, b) { return byId(a, b); }
  return out.sort(cmp);
}

/** 상태별 집계 — 스트립·필터 칩이 함께 쓴다. */
export function statusCounts(rows) {
  const c = { active: 0, draft: 0, deprecated: 0, retired: 0 };
  for (const r of rows || []) {
    const s = statusOf(r.agent);
    c[s] = (c[s] ?? 0) + 1;
  }
  return c;
}

/**
 * 선택된 것들에 무슨 조치가 **말이 되는가**.
 * 쓰기 경로가 아직 없으므로 "가능한 조치"만 계산하고 실행하지 않는다 —
 * 되는 척하는 버튼은 만들지 않는다.
 */
export function availableActions(selectedRows) {
  const rows = selectedRows || [];
  if (!rows.length) return [];
  const st = new Set(rows.map((r) => statusOf(r.agent)));
  const acts = [];
  if (st.has('draft')) acts.push({ id: 'promote', label: 'active 로 승격', tone: 'good' });
  if (st.has('active') || st.has('draft')) acts.push({ id: 'deprecate', label: 'deprecated 로', tone: 'warn' });
  if (!st.has('retired')) acts.push({ id: 'retire', label: 'retired 로', tone: 'crit' });
  if (st.has('retired')) acts.push({ id: 'restore', label: 'draft 로 복원', tone: 'info' });
  return acts;
}

/** 요약 문장 — 숫자만 던지지 않는다. */
export function rosterHeadline(all, shown) {
  const total = (all || []).length;
  const c = statusCounts(all);
  const needs = c.retired + c.deprecated + c.draft;
  const n = (shown || []).length;
  const scope = n === total ? `${total}건` : `${total}건 중 ${n}건 표시`;
  if (!total) return { text: '등록된 에이전트가 없습니다', tone: 'mute' };
  if (!needs) return { text: `${scope} · 손볼 것 없음`, tone: 'ok' };
  const parts = [];
  if (c.retired) parts.push(`은퇴 ${c.retired}`);
  if (c.deprecated) parts.push(`대체됨 ${c.deprecated}`);
  if (c.draft) parts.push(`미검증 ${c.draft}`);
  return { text: `${scope} · ${parts.join(' · ')}`, tone: c.retired ? 'crit' : 'warn' };
}
