/**
 * harnessOverrides.mjs — 에이전트별 하네스 재정의의 순수 판정 (Track H3, 2026-08-03).
 *
 * ── 무엇을 푸는 문제인가 ─────────────────────────────────────
 *
 * 성격이 전혀 다른 121개가 **하나의 전역 한도**(120초 / 25호출 / 200,000토큰)를
 * 공유한다. PowerPoint 를 몰고 Word 를 만드는 일은 본성상 느리다 — 30일 실측에서
 * 한도에 근접한 상위 4개가 전부 데스크톱·문서 계열이다(desktop_agent 101.8초 =
 * 한도의 84.8%). 반면 calculator 는 1초에 끝나면서 같은 120초를 받는다.
 * 이 파일은 그 **특정 에이전트에게만** 여유를 주는 판정을 담는다.
 *
 * ── 왜 판정이 여기에 있나 ───────────────────────────────────
 *
 * 경계 검증·사유 검증·차이 계산·code_pinned 판정을 컴포넌트에 두면 규칙이
 * 두 벌이 된다(화면 한 벌, 서버 한 벌). 그러면 어느 날 조용히 갈린다.
 * 여기 있는 규칙은 전부 `docs/tracks.md` 의 🔒 동결 계약에서 **그대로** 왔고,
 * node 테스트가 문자열·코드·숫자를 고정한다.
 *
 * ── 설계에서 가장 중요한 한 줄 ──────────────────────────────
 *
 * **한도는 걸리라고 있다.** 올리기가 클릭 한 번이 되면 "왜 느려졌나" 대신
 * "한도를 올리자"가 먼저 나오고, 그게 가드레일이 죽는 방식이다. 그래서
 * 이 모듈은 세 가지를 **구조로** 강제한다:
 *
 *   · 실측을 곁에 둔다 — `mergeAgentRows` 는 재정의가 없어도 한도에 근접한
 *     에이전트를 표에 올리고, 행마다 실제 지속시간을 붙인다. 입력칸보다
 *     추세가 먼저 눈에 들어와야 한다.
 *   · 근거를 요구한다 — `validateReason` 이 공백을 막고(서버와 같은 판정),
 *     `recommendTimeout` 은 감이 아니라 **실측 최대값**에서 숫자를 낸다.
 *   · 완화를 표시한다 — `diffOverride` 가 방향(raise/lower)을 내고
 *     `raiseFlags` 가 완화에만 경고를 붙인다.
 *
 * ── 함정 하나 (harnessConfig.mjs 와 정반대) ─────────────────
 *
 * 전역 노브에서 `0`/`null` 은 **제한 없음**이었다. 재정의에서 `null` 은
 * **"이 항목은 미설정 — 상위 규칙을 따름"** 이다. 같은 모양을 같은 뜻으로
 * 읽으면 가장 보수적인 설정이 화면에서 가장 위험해 보인다. 정확히 반대다.
 * 그리고 UI 로는 0 을 넣을 수 없다(하한 1) — **하네스 끄기는 API 로 불가**하고,
 * 그건 빠진 기능이 아니라 결정이다.
 */

// ══════════════════════════════════════════════════════════════
// 계약 상수 — tracks.md §3 과 한 글자도 다르면 안 된다
// ══════════════════════════════════════════════════════════════

/** 경계. 서버가 `bounds` 를 주면 그걸 쓰고, 못 주면 여기로 떨어진다. */
export const DEFAULT_BOUNDS = {
  timeout_s: [1, 600],
  max_llm_calls: [1, 200],
  max_tokens: [1000, 2000000],
};

/**
 * 편집 가능한 항목. **`enabled` 가 없는 것이 요점이다** —
 * 하네스 비활성화는 API 로 불가하고 코드/env 결정으로 남긴다.
 */
export const FIELDS = [
  {
    id: 'timeout_s',
    label: '실행 타임아웃',
    unit: '초',
    integer: false,
    help: '이 시간을 넘으면 실행을 끊는다',
  },
  {
    id: 'max_llm_calls',
    label: 'LLM 호출 상한',
    unit: '회',
    integer: true,
    help: '실행 하나가 부를 수 있는 LLM 호출 수',
  },
  {
    id: 'max_tokens',
    label: '토큰 상한',
    unit: '토큰',
    integer: true,
    help: '실행 하나가 태울 수 있는 토큰',
  },
];

const FIELD_BY_ID = Object.fromEntries(FIELDS.map((f) => [f.id, f]));

/** 사유가 이보다 짧으면 "부실"로 표시한다(막지는 않는다 — 계약이 막는 건 공백뿐). */
export const THIN_REASON_CHARS = 8;

// ── 내부 유틸 ─────────────────────────────────────────────────

function comma(n) {
  const [i, f] = String(n).split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? `.${f}` : '');
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function one(n) {
  return Math.round(n * 10) / 10;
}

// ══════════════════════════════════════════════════════════════
// 정규화 — 모름 ≠ 없음
// ══════════════════════════════════════════════════════════════

/** 서버 bounds → `{field:{min,max}}`. 망가진 값은 계약 기본값으로 되돌린다. */
export function normalizeBounds(raw) {
  const out = {};
  for (const [id, [dmin, dmax]] of Object.entries(DEFAULT_BOUNDS)) {
    const pair = Array.isArray(raw?.[id]) ? raw[id] : null;
    const min = num(pair?.[0]);
    const max = num(pair?.[1]);
    out[id] = {
      min: min === null ? dmin : min,
      max: max === null ? dmax : max,
    };
  }
  return out;
}

function normalizeRow(raw) {
  const agentId = String(raw?.agent_id || '');
  return {
    agentId,
    timeoutS: num(raw?.timeout_s),
    maxLlmCalls: num(raw?.max_llm_calls),
    maxTokens: num(raw?.max_tokens),
    reason: raw?.reason == null ? '' : String(raw.reason),
    updatedBy: raw?.updated_by == null ? null : String(raw.updated_by),
    updatedAt: raw?.updated_at == null ? null : String(raw.updated_at),
    // 서버가 빠뜨리면 false 가 아니라 **모름**이 맞지만, 계약이 필수 필드로
    // 못박았으므로 false 로 읽되 mergeAgentRows 가 코드 목록으로 한 번 더 덮는다.
    codePinned: raw?.code_pinned === true,
  };
}

/**
 * ACP `GET /api/harness/overrides` 응답 → 화면이 읽는 형태.
 * `source` 는 adminSources.mjs 의 3-상태 계약(`{status,data,error}`).
 */
export function normalizeOverrides(source) {
  const status = source?.status || 'unavailable';
  const data = source?.data || null;
  if (status !== 'ok' || data == null || !Array.isArray(data.overrides)) {
    return {
      known: false,
      loading: status === 'loading',
      error: status === 'loading' ? null : (source?.error || null),
      rows: [],
      bounds: normalizeBounds(null),
      byAgent: {},
    };
  }
  const rows = data.overrides.map(normalizeRow).filter((r) => r.agentId);
  const byAgent = {};
  for (const r of rows) byAgent[r.agentId] = r;
  return {
    known: true,
    loading: false,
    error: null,
    rows,
    bounds: normalizeBounds(data.bounds),
    byAgent,
  };
}

// ══════════════════════════════════════════════════════════════
// 표시
// ══════════════════════════════════════════════════════════════

/**
 * 재정의 값 → 사람이 읽는 문자열.
 * ⚠️ `null` 은 "제한 없음"이 아니라 **"전역값 따름"**이다 (파일 상단 함정 참조).
 */
export function formatFieldValue(id, value) {
  const n = num(value);
  if (n === null) return '전역값 따름';
  if (id === 'timeout_s') return `${comma(n)}초`;
  if (id === 'max_llm_calls') return `${comma(n)}회`;
  return `${comma(n)} 토큰`;
}

/** 경계를 화면에 그대로 적는다 — 천장이 사고가 아니라 의도임을 읽히게. */
export function formatBoundHint(id, bounds) {
  const b = Array.isArray(bounds?.[id])
    ? { min: bounds[id][0], max: bounds[id][1] }
    : (bounds?.[id] || {});
  const unit = FIELD_BY_ID[id]?.unit || '';
  const suffix = id === 'max_tokens' ? ` ${unit}` : unit;
  return `${comma(b.min)} ~ ${comma(b.max)}${suffix}`;
}

export function formatDurationMs(ms) {
  const n = num(ms);
  if (n === null) return '—';
  // 소수 첫째 자리를 항상 남긴다 — "94초"와 "94.0초"가 섞이면 같은 표에서
  // 정밀도가 다른 값처럼 읽힌다(실제로는 둘 다 밀리초 실측이다).
  return `${comma((n / 1000).toFixed(1))}초`;
}

export function formatPct(pct) {
  const n = num(pct);
  return n === null ? '—' : `${one(n)}%`;
}

/**
 * 갱신 시각. 로캘·타임존에 따라 흔들리지 않게 UTC 로 못박고 그렇다고 말한다
 * (관측 화면에서 "몇 시인지 애매한 시각"은 오독의 씨앗이다).
 */
export function formatUpdatedAt(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} `
    + `${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

// ══════════════════════════════════════════════════════════════
// 검증 — 서버 400 을 기다리지 않는다
// ══════════════════════════════════════════════════════════════

/**
 * 값 한 칸. 빈 문자열은 오류가 아니라 **미설정(null)** 이다.
 * 오류 코드는 서버(`out_of_bounds`)와 같은 문자열을 쓴다 — 같은 사실에 이름이
 * 두 개면 어느 쪽 로그를 봐야 할지 알 수 없게 된다.
 */
export function validateValue(id, raw, bounds) {
  const field = FIELD_BY_ID[id];
  const b = Array.isArray(bounds?.[id])
    ? { min: bounds[id][0], max: bounds[id][1] }
    : (bounds?.[id] || { min: DEFAULT_BOUNDS[id]?.[0], max: DEFAULT_BOUNDS[id]?.[1] });

  const text = raw == null ? '' : String(raw).trim();
  if (text === '') return { ok: true, value: null, error: null, field: id };

  const n = Number(text);
  if (!Number.isFinite(n)) {
    return {
      ok: false, value: null, error: 'not_a_number', field: id,
      message: '숫자만 입력할 수 있습니다.',
    };
  }
  if (field?.integer && !Number.isInteger(n)) {
    return {
      ok: false, value: null, error: 'not_an_integer', field: id,
      message: `${field.label}은 정수여야 합니다.`,
    };
  }
  if (n < b.min || n > b.max) {
    return {
      ok: false, value: null, error: 'out_of_bounds', field: id,
      min: b.min, max: b.max,
      message: `${comma(b.min)} ~ ${comma(b.max)} 범위만 허용됩니다`
        + `${id === 'timeout_s' ? ' — 상한은 의도적입니다. 더 필요하면 원인을 먼저 보십시오.' : '.'}`,
    };
  }
  return { ok: true, value: n, error: null, field: id };
}

/**
 * 사유. 계약이 막는 것은 **공백뿐**이다 — 그 이상을 막으면 운영자가 형식을
 * 맞추느라 진짜 이유를 안 쓴다. 대신 부실한 사유는 '부실'이라고 말해 준다.
 */
export function validateReason(text) {
  const t = text == null ? '' : String(text).trim();
  if (!t) {
    return {
      ok: false, error: 'reason_required', value: '',
      message: '사유는 필수입니다 — "왜 이 값인가"에 답할 수 있어야 합니다.',
    };
  }
  if (t.length < THIN_REASON_CHARS) {
    return {
      ok: true, error: null, value: t, quality: 'thin',
      hint: '몇 달 뒤에도 읽힐 사유인지 보십시오 — 무엇이 느렸고 왜 이 값인지.',
    };
  }
  return { ok: true, error: null, value: t, quality: 'ok' };
}

/**
 * 폼 전체. 반환의 `body` 는 **PUT 본문 그대로**다(계약 §3).
 * 미설정 항목을 빼지 않고 `null` 로 명시하는 이유: 빠진 키와 "상위 규칙을
 * 따르라"는 지시를 서버가 구분할 수 있어야 한다.
 */
export function validateDraft(draft, bounds) {
  const errors = {};
  const values = {};
  for (const f of FIELDS) {
    const r = validateValue(f.id, draft?.[f.id], bounds);
    if (!r.ok) errors[f.id] = r;
    values[f.id] = r.ok ? r.value : null;
  }

  const reason = validateReason(draft?.reason);
  const allNull = FIELDS.every((f) => values[f.id] === null);
  // 값이 하나도 없으면 저장할 게 없다. 서버도 같은 코드로 거절한다.
  const formError = (allNull && !Object.keys(errors).length) ? 'empty_override' : null;

  const ok = !Object.keys(errors).length && reason.ok && !formError;
  return {
    ok,
    errors,
    reasonError: reason.ok ? null : reason.error,
    reasonMessage: reason.ok ? null : reason.message,
    reasonQuality: reason.quality || null,
    reasonHint: reason.hint || null,
    formError,
    formMessage: formError === 'empty_override'
      ? '세 항목이 전부 비어 있습니다 — 하나 이상 지정해야 저장할 것이 있습니다.'
      : null,
    body: ok ? { ...values, reason: reason.value } : null,
  };
}

// ══════════════════════════════════════════════════════════════
// 요청 명세 — 렌더러가 URL·메서드를 짜지 않는다
// ══════════════════════════════════════════════════════════════

/**
 * **읽기와 쓰기가 다른 서비스로 간다** — 우연이 아니라 등급 차이다.
 *
 * 읽기는 read 등급이라 루프백(브라우저와 ACP 가 같은 기기)이면 통과하므로
 * ACP 를 직접 읽는다. 쓰기는 **파괴 등급**이라 유효한 토큰이 필요한데,
 * 그 토큰을 브라우저에 두는 순간 XSS 하나로 가드레일을 여는 열쇠가 유출된다
 * (전 출처 CORS 로 실제 사고를 겪은 직후다). 그래서 쓰기는 logos_api 가
 * 대신 인증하고 넘긴다 — 이 저장소의 원래 규약이기도 하다.
 */
export const READ_PATH = '/api/harness/overrides';          // ACP (:8888)
const WRITE_BASE = '/api/v1/harness/overrides';             // logos_api (:8090)

/**
 * ⚠️ `updated_by` 를 본문에 넣지 않는다. 브라우저가 자기 신원을 스스로 주장하면
 * 감사 추적이 아니라 자기 신고가 된다 — logos_api 가 인증된 사용자로 채운다.
 */
export function buildSaveRequest(agentId, body) {
  if (!agentId || !body) return null;
  return {
    method: 'PUT',
    path: `${WRITE_BASE}/${encodeURIComponent(agentId)}`,
    body: {
      timeout_s: body.timeout_s ?? null,
      max_llm_calls: body.max_llm_calls ?? null,
      max_tokens: body.max_tokens ?? null,
      reason: String(body.reason || '').trim(),
    },
  };
}

/** 해제도 사유를 남긴다 — 왜 풀었는지가 왜 걸었는지만큼 중요하다. */
export function buildClearRequest(agentId, reason) {
  const r = String(reason || '').trim();
  if (!agentId || !r) return null;
  return {
    method: 'DELETE',
    path: `${WRITE_BASE}/${encodeURIComponent(agentId)}`,
    body: { reason: r },
  };
}

// ══════════════════════════════════════════════════════════════
// code_pinned — 조용히 받지 않는다
// ══════════════════════════════════════════════════════════════

/**
 * 코드에 `_harness` 가 박힌 에이전트는 재정의가 **무시된다**(우선순위 계약).
 * 편집을 허용하면 운영자는 자기 변경이 먹은 줄 안다 — 아무 일도 안 일어나는데.
 * 그래서 아무 일도 하지 않을 편집을 애초에 내주지 않는다.
 */
export function isEditable(row) {
  return !(row && row.codePinned === true);
}

export function codePinnedVerdict(row) {
  if (!row || row.codePinned !== true) {
    return { pinned: false, badge: null, title: null, detail: null };
  }
  return {
    pinned: true,
    badge: '코드 고정',
    title: '코드에 박혀 있어 재정의가 적용되지 않습니다',
    detail: `${row.agentId || '이 에이전트'} 는 코드에서 \`_harness\` 를 지정합니다. `
      + '우선순위상 코드가 운영자 재정의보다 앞서므로 여기서 값을 넣어도 **무시됩니다**. '
      + '바꾸려면 에이전트 코드를 고쳐야 합니다.',
  };
}

// ══════════════════════════════════════════════════════════════
// 실측 — 올리기보다 조사하기가 싸야 한다
// ══════════════════════════════════════════════════════════════

function normalizeStat(raw) {
  if (!raw) return null;
  const maxMs = num(raw.max_ms);
  if (maxMs === null) return null;
  return {
    agentId: String(raw.agent_id || ''),
    runs: num(raw.runs),
    maxMs,
    avgMs: num(raw.avg_ms),
    pctOfLimit: num(raw.pct_of_limit),
  };
}

/**
 * 한 줄 추세. **입력칸 옆에 이 문장이 있어야** 운영자가 숫자를 짓기 전에
 * 실제 동작을 본다. 실측이 없으면 null — 0 으로 날조하지 않는다.
 */
export function describeDuration(raw) {
  const s = normalizeStat(raw);
  if (!s) return null;
  const parts = [];
  if (s.runs !== null) parts.push(`${comma(s.runs)}회`);
  parts.push(`최대 ${formatDurationMs(s.maxMs)}`
    + (s.pctOfLimit !== null ? ` (한도의 ${formatPct(s.pctOfLimit)})` : ''));
  if (s.avgMs !== null) parts.push(`평균 ${formatDurationMs(s.avgMs)}`);
  return parts.join(' · ');
}

/**
 * 권고 타임아웃 — **감이 아니라 실측 최대값**에서 낸다.
 * 여유 1.5배는 "한 번 더 느려져도 버틴다" 수준이고, 그 이상은 한도를 사실상
 * 없애는 것에 가깝다. 계약 상한(600초)을 절대 넘지 않는다.
 */
export function recommendTimeout(raw, bounds) {
  const s = normalizeStat(raw);
  if (!s) return null;
  const b = Array.isArray(bounds?.timeout_s)
    ? { min: bounds.timeout_s[0], max: bounds.timeout_s[1] }
    : (bounds?.timeout_s || { min: DEFAULT_BOUNDS.timeout_s[0], max: DEFAULT_BOUNDS.timeout_s[1] });
  const raw15 = Math.ceil((s.maxMs / 1000) * 1.5);
  const value = Math.min(Math.max(raw15, b.min), b.max);
  return {
    value,
    basis: `실측 최대 ${formatDurationMs(s.maxMs)} × 1.5 여유`
      + (value === b.max ? ` (상한 ${comma(b.max)}초에서 잘림)` : ''),
  };
}

/**
 * 표에 실제로 그릴 행을 고른다 — 기본은 주목 대상만, 검색어가 있으면 전체에서.
 *
 * 결함 ① 을 고치며 행이 8개에서 101개가 됐다. 그대로 다 뿌리면 정작 손봐야 할
 * 8개가 93개 사이에 묻힌다 — **결함을 반대 방향으로 옮기는 것**뿐이다.
 * 그래서 목록은 좁게 두고, 나머지는 이름으로 찾아 들어간다.
 *
 * 반환의 `hiddenCount` 가 중요하다: "여기 있는 게 전부"라고 오해하면 운영자는
 * 없는 에이전트를 찾다 포기한다. 몇 개가 접혀 있는지 화면이 말해야 한다.
 *
 * @param {object[]} rows `mergeAgentRows` 결과
 * @param {{query?: string, showAll?: boolean}} [opts]
 */
export function visibleAgentRows(rows = [], { query = '', showAll = false } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const all = rows || [];

  if (q) {
    const hit = all.filter((r) => String(r?.agentId || '').toLowerCase().includes(q));
    return { rows: hit, hiddenCount: all.length - hit.length, mode: 'search' };
  }
  if (showAll) return { rows: all, hiddenCount: 0, mode: 'all' };

  const notable = all.filter((r) => r?.notable || r?.orphan);
  return { rows: notable, hiddenCount: all.length - notable.length, mode: 'notable' };
}

/**
 * 표의 행 = 재정의가 있는 에이전트 ∪ 한도에 근접한 에이전트.
 *
 * 재정의 없는 at_risk 를 함께 올리는 것이 이 함수의 요점이다. "재정의 목록"만
 * 보여주면 화면은 늘 비어 있고(현재 0건), 정작 손봐야 할 에이전트는 다른 화면에
 * 있다. 정렬은 이름이 아니라 **주의 순**이다.
 *
 * `allAgentIds` 는 **살아있는 에이전트 명부**다. 주면 전부 행이 되고(결함 ① 수정),
 * 재정의가 명부에 없으면 `orphan` 으로 표시한다(⑦). **주지 않으면(null/빈배열)
 * 고아 판정을 하지 않는다** — 명부를 못 읽은 것과 에이전트가 없는 것은 다른 사실이다.
 *
 * @param {{overrides?: object[], atRisk?: object[], codePinnedIds?: string[],
 *          allAgentIds?: string[] | null}} [input]
 */
export function mergeAgentRows({
  overrides = [], atRisk = [], codePinnedIds = [], allAgentIds = null,
} = {}) {
  const pinned = new Set(codePinnedIds || []);
  const statByAgent = {};
  for (const a of atRisk || []) {
    const s = normalizeStat(a);
    if (s && s.agentId) statByAgent[s.agentId] = s;
  }

  // 살아있는 에이전트 명부. **null 은 '모름'이고 빈 배열은 '없음'이다** — 둘을
  // 같이 취급하면 명부를 못 읽었을 때 멀쩡한 재정의가 전부 고아로 찍힌다.
  const live = Array.isArray(allAgentIds) && allAgentIds.length
    ? new Set(allAgentIds) : null;

  const ids = [];
  const seen = new Set();
  for (const r of overrides || []) {
    if (r?.agentId && !seen.has(r.agentId)) { seen.add(r.agentId); ids.push(r.agentId); }
  }
  for (const id of Object.keys(statByAgent)) {
    if (!seen.has(id)) { seen.add(id); ids.push(id); }
  }
  // ★ 결함 ① 수정 (2026-08-03) — 나머지 전부.
  //
  // 예전엔 여기서 끝났다. 그래서 표의 행이 `재정의 ∪ at_risk` 뿐이었고, 라이브
  // 101개 중 **8개만** 편집할 수 있었다. 새 에이전트에 미리 한도를 주려 해도
  // 느려져서 at_risk 에 오를 때까지 방법이 없었다.
  //
  // "실측을 곁에 둔다"(입력칸보다 추세가 먼저 보이게)는 원칙은 옳았는데, 그것을
  // **목록의 원천으로도** 써버린 것이 잘못이었다. 실측은 정렬·강조에만 쓴다.
  if (live) {
    for (const id of live) {
      if (id && !seen.has(id)) { seen.add(id); ids.push(id); }
    }
  }

  const byAgent = {};
  for (const r of overrides || []) if (r?.agentId) byAgent[r.agentId] = r;

  const rows = ids.map((agentId) => {
    const override = byAgent[agentId] || null;
    const codePinned = pinned.has(agentId) || override?.codePinned === true;
    const stat = statByAgent[agentId] || null;
    const hasOverride = !!override;
    // ⑦ 고아 — 에이전트는 사라졌는데 재정의만 남은 행. 화면이 말해주지 않으면
    // 운영자는 그 한도가 아직 어딘가에 걸려 있다고 믿는다.
    // 명부를 못 읽었으면(live === null) **판정하지 않는다** — 모름과 없음은 다르다.
    const orphan = !!(live && hasOverride && !live.has(agentId));
    return {
      agentId,
      hasOverride,
      override,
      codePinned,
      orphan,
      // 이 행이 지금 주목 대상인가 — 재정의가 있거나 한도에 근접했거나.
      // 화면은 기본적으로 이것만 보여주고, 나머지는 검색으로 도달하게 한다.
      // 101개를 한꺼번에 늘어놓으면 정작 봐야 할 8개가 묻힌다.
      notable: hasOverride || !!stat || codePinned,
      // 재정의가 있는데 코드에도 박혀 있다 = 운영자가 넣은 값이 **먹지 않는 상태**.
      // 표에서 가장 위험한 행이다 — 화면상 설정돼 있어 보이지만 아무 효과가 없다.
      conflict: hasOverride && codePinned,
      // 고아는 편집 불가 — 없는 에이전트의 한도를 고칠 수는 없다. 해제만 가능하다.
      editable: !codePinned && !orphan,
      stat,
      durationText: describeDuration(stat ? {
        agent_id: stat.agentId, runs: stat.runs,
        max_ms: stat.maxMs, avg_ms: stat.avgMs, pct_of_limit: stat.pctOfLimit,
      } : null),
      summary: hasOverride
        ? FIELDS.map((f) => {
            const key = { timeout_s: 'timeoutS', max_llm_calls: 'maxLlmCalls', max_tokens: 'maxTokens' }[f.id];
            return `${f.label} ${formatFieldValue(f.id, override[key])}`;
          }).join(' · ')
        : '재정의 없음 — 전역값 그대로',
    };
  });

  return rows.sort((a, b) => {
    // 아무 효과가 없는 설정이 맨 위 — 운영자가 가장 먼저 알아야 할 사실이다.
    if (a.conflict !== b.conflict) return a.conflict ? -1 : 1;
    // 그다음 고아 — 지워야 할 잔재.
    if (a.orphan !== b.orphan) return a.orphan ? -1 : 1;
    // 그다음 주목 대상(재정의·근접). 나머지 93개가 이 위로 올라오면 안 된다.
    if (a.notable !== b.notable) return a.notable ? -1 : 1;
    const pa = a.stat?.pctOfLimit ?? -1;
    const pb = b.stat?.pctOfLimit ?? -1;
    if (pa !== pb) return pb - pa;
    if (a.hasOverride !== b.hasOverride) return a.hasOverride ? -1 : 1;
    return a.agentId.localeCompare(b.agentId);
  });
}

// ══════════════════════════════════════════════════════════════
// 차이 — 무엇이 바뀌는가, 그리고 그것이 완화인가
// ══════════════════════════════════════════════════════════════

const ROW_KEY = { timeout_s: 'timeoutS', max_llm_calls: 'maxLlmCalls', max_tokens: 'maxTokens' };

/** 기존 행 → 편집 초안. 사유는 비워 둔다 — 지난 사유 재사용은 감사 추적을 죽인다. */
export function draftFromRow(row) {
  const d = { reason: '' };
  for (const f of FIELDS) {
    const v = row ? row[ROW_KEY[f.id]] : null;
    d[f.id] = num(v) === null ? '' : String(v);
  }
  return d;
}

const DIRECTION_LABEL = {
  raise: '완화', lower: '강화', set: '신규', clear: '해제',
};

/**
 * 현재 행 vs 초안. `direction` 이 이 함수의 존재 이유다 —
 * 300 → 500 과 300 → 200 을 같은 "변경"으로 그리면 완화가 눈에 안 띈다.
 */
export function diffOverride(row, draft) {
  const changes = [];
  for (const f of FIELDS) {
    const before = row ? num(row[ROW_KEY[f.id]]) : null;
    const text = draft?.[f.id] == null ? '' : String(draft[f.id]).trim();
    const after = text === '' ? null : (Number.isFinite(Number(text)) ? Number(text) : null);
    if (before === after) continue;
    let direction;
    if (before === null) direction = 'set';
    else if (after === null) direction = 'clear';
    else direction = after > before ? 'raise' : 'lower';
    changes.push({
      field: f.id,
      label: f.label,
      from: before,
      to: after,
      fromText: formatFieldValue(f.id, before),
      toText: formatFieldValue(f.id, after),
      direction,
      directionLabel: DIRECTION_LABEL[direction],
    });
  }
  const nextReason = String(draft?.reason || '').trim();
  const reasonChanged = !!nextReason && nextReason !== String(row?.reason || '').trim();
  return { changes, reasonChanged, dirty: changes.length > 0 || reasonChanged };
}

/**
 * 완화에만 붙는 경고. 강화·해제에는 붙이지 않는다 —
 * 모든 변경에 경고를 뿌리면 아무도 읽지 않고, 그러면 완화도 그냥 지나간다.
 */
export function raiseFlags(changes) {
  return (changes || [])
    .filter((c) => c.direction === 'raise')
    .map((c) => ({
      field: c.field,
      message: `${c.label} 완화 (${c.fromText} → ${c.toText}) — `
        + '한도를 올리기 전에 왜 느려졌는지 확인했습니까? 실측 지속시간이 위에 있습니다.',
    }));
}

// ══════════════════════════════════════════════════════════════
// 서버 오류 해석
// ══════════════════════════════════════════════════════════════

/** 오류 코드를 사람 말로. 모르는 코드는 **감추지 않고** 그대로 노출한다. */
export function describeServerError(payload) {
  const label = (f) => (f ? FIELD_BY_ID[f]?.label || f : '값');
  if (payload?.status === 403 || payload?.status === 401) {
    // 브라우저에 토큰을 넣으라고 안내하지 않는다 — 그 방향 자체가 사고다.
    return '인증이 거부됐습니다 — 하네스 변경은 파괴 등급이라 logos_api(:8090) 가 '
      + '대신 인증해 ACP 로 넘깁니다. logos_api 의 ACP 토큰 설정을 확인하십시오.';
  }
  const code = payload?.error || null;
  if (code === 'reason_required') return '사유가 비어 있어 서버가 거절했습니다.';
  if (code === 'empty_override') return '값이 하나도 지정되지 않아 서버가 거절했습니다.';
  if (code === 'out_of_bounds') {
    const min = payload?.min != null ? comma(payload.min) : null;
    const max = payload?.max != null ? comma(payload.max) : null;
    const range = min && max ? ` (${min} ~ ${max})` : max ? ` (최대 ${max})` : '';
    return `${label(payload?.field)} 이(가) 허용 범위를 벗어났습니다${range}.`;
  }
  if (code === 'invalid_type') {
    return `${label(payload?.field)} 의 형식이 잘못됐습니다 — 숫자여야 하고, `
      + '호출·토큰 상한은 정수여야 합니다.';
  }
  if (code === 'unknown_field') {
    return `서버가 모르는 항목이 실렸습니다 — ${payload?.field || '알 수 없음'}. `
      + '화면과 API 계약이 어긋난 상태입니다.';
  }
  if (payload?.status && !code) return `서버 오류 (HTTP ${payload.status}).`;
  return code ? `서버가 거절했습니다 — ${code}` : '서버 응답을 해석할 수 없습니다.';
}

// ══════════════════════════════════════════════════════════════
// 딥링크 (tracks.md §3-b)
// ══════════════════════════════════════════════════════════════

/**
 * `#harness?agent=<id>` 또는 `?agent=<id>` 에서 에이전트 id.
 * 없거나 모르는 id 는 **오류가 아니다** — 섹션만 열면 된다.
 */
export function pickAgentFromLocation(hash, search) {
  const pick = (s) => {
    const m = /[?&]agent=([^&]*)/.exec(String(s || ''));
    if (!m || !m[1]) return null;
    try { return decodeURIComponent(m[1]) || null; } catch { return m[1] || null; }
  };
  return pick(hash) || pick(search) || null;
}

/** `#harness...` 인가 — 어느 섹션을 열어야 하는지. */
export function sectionFromHash(hash) {
  const m = /^#([a-z_-]+)/.exec(String(hash || ''));
  return m ? m[1] : null;
}
