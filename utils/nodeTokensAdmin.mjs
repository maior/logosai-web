/**
 * /admin → Node Tokens 섹션의 순수 판정 (Track N2, 2026-08-03).
 *
 * ── 왜 이 파일이 logos_web 에 있나 ─────────────────────────
 *
 * 같은 판정이 `logos_pulse/frontend/src/lib/nodeTokens.mjs` 에 먼저 있었다.
 * 그런데 그 콘솔은 enforce 전환 이후 **목록 조회조차 403** 이었다. 원인은 인증
 * 배선이 아니라 **집이 틀렸다는 것**이다: Pulse 는 신원 개념이 아예 없는 익명
 * 관측 대시보드라 보낼 이메일이 없다. logos_web 은 Google OAuth 로 로그인한
 * 사람이 있다. 그래서 관리(쓰기)는 여기로 오고 Pulse 는 관측으로 남는다.
 *
 * 이 파일은 그 이사의 판정층이다. Pulse 쪽 순수 함수 중 뜻이 그대로인 것은
 * **이식**했고(배지·잔여일·주의·정렬·등급 의도), 관리 콘솔에만 필요한 것은
 * 새로 썼다(원천 3-상태·응답 분류·동작 목록·제출 전 검증·요청 조립).
 * ⚠️ 두 파일은 서로 import 하지 않는다 — 저장소가 다르다.
 *
 * ── 이 화면이 절대 하면 안 되는 것 ────────────────────────
 *
 * **403 을 빈 목록으로 렌더하는 것.** 이 저장소의 확립된 규칙이고, 바로 그
 * 결함이 이번 버그를 하루 숨겼다. "모름(denied)" · "원천을 읽을 수 없음
 * (unreachable)" · "없음(empty)" 은 화면에서 셋으로 갈라져야 한다.
 *
 * 정본은 `logos_api/app/routers/node_tokens.py` + `services/node_token_admin.py`.
 * 여기 상수·상태 규칙은 그쪽에서 **유도한 사본**이다. 사본이 어긋나면 버튼이
 * 열리는데 서버가 409 를 내고, 관리자는 그걸 고장으로 읽는다.
 */

/** 라우터 prefix. */
export const LIST_PATH = '/api/v1/node-tokens';

/** 발급 가능한 신뢰 등급 (`node_token_admin.ALLOWED_TIERS`). */
export const ALLOWED_TIERS = ['sandbox', 'verified', 'trusted'];

/** 경계 — `MAX_DAYS` / `MAX_GRACE_SECONDS` 에서 유도. 서버 400 을 기다리지 않는다. */
export const BOUNDS = { days: [1, 365], grace_seconds: [0, 3600] };

/** `DEFAULT_DAYS`. */
export const DEFAULT_DAYS = 90;

// ══════════════════════════════════════════════════════════════
// Pulse 에서 이식 — 뜻이 그대로인 판정
// ══════════════════════════════════════════════════════════════

/** 상태 배지 색/문구. 화면에서 '무슨 상태인지'를 즉시 읽히게 한다. */
export function statusBadge(status) {
  switch (status) {
    case 'active': return { label: '활성', tone: 'ok' };
    case 'requested': return { label: '신청', tone: 'warn' };
    case 'rotating': return { label: '회전중', tone: 'warn' };
    case 'revoked': return { label: '폐기', tone: 'bad' };
    case 'rejected': return { label: '거부', tone: 'mute' };
    case 'expired': return { label: '만료', tone: 'bad' };
    default: return { label: status || '알 수 없음', tone: 'mute' };
  }
}

/** 신뢰 등급 배지. sandbox 가 기본값이라 가장 흔하다. */
export function tierBadge(tier) {
  switch (tier) {
    case 'trusted': return { label: 'trusted', tone: 'ok' };
    case 'verified': return { label: 'verified', tone: 'info' };
    case 'sandbox': return { label: 'sandbox', tone: 'mute' };
    default: return { label: tier || '-', tone: 'mute' };
  }
}

/**
 * 만료까지 남은 일수. 만료일이 없거나 깨졌으면 **null (0 이 아니다)**.
 *
 * D-N 을 띄우는 이유: 잊힌 토큰이 가장 위험한데, 목록에 만료일만 있으면
 * 아무도 날짜를 계산하지 않는다.
 */
export function daysLeft(expiresAt, now = new Date()) {
  if (!expiresAt) return null;
  const exp = new Date(expiresAt);
  if (Number.isNaN(exp.getTime())) return null;
  return Math.ceil((exp.getTime() - now.getTime()) / 86400000);
}

/**
 * 이 토큰이 관리자의 주의를 끌어야 하나. (사유 문자열 | null)
 *
 * 목록이 길어지면 '전부 초록색'이 되어 아무도 안 본다. 위험한 것만 말하게 한다.
 */
export function attention(row, now = new Date()) {
  if (!row) return null;
  if (row.status === 'requested') return '승인 대기';

  if (row.status === 'active') {
    const d = daysLeft(row.expires_at, now);
    if (d !== null && d <= 0) return '만료됨 — 폐기 필요';
    if (d !== null && d <= 14) return `만료 임박 (D-${d})`;
    if (!row.last_used_at) return '발급 후 미사용';
  }
  return null;
}

/** 목록 요약 — 화면 상단 카드. */
export function summarizeTokens(tokens = [], now = new Date()) {
  const out = {
    total: tokens.length, active: 0, requested: 0, revoked: 0,
    expiringSoon: 0, needsAttention: 0,
  };
  for (const t of tokens) {
    if (t.status === 'active') out.active += 1;
    else if (t.status === 'requested') out.requested += 1;
    else if (t.status === 'revoked') out.revoked += 1;

    if (t.status === 'active') {
      const d = daysLeft(t.expires_at, now);
      if (d !== null && d > 0 && d <= 14) out.expiringSoon += 1;
    }
    if (attention(t, now)) out.needsAttention += 1;
  }
  return out;
}

/**
 * 목록 정렬 — 주의가 필요한 것이 위로.
 * 시간순으로 두면 승인 대기가 아래로 밀려 방치된다.
 */
export function sortForReview(tokens = [], now = new Date()) {
  const rank = (t) => {
    if (t.status === 'requested') return 0;
    if (attention(t, now)) return 1;
    if (t.status === 'active') return 2;
    return 3;
  };
  return [...tokens].sort((a, b) => {
    const d = rank(a) - rank(b);
    if (d !== 0) return d;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });
}

/**
 * 신청서 본문에서 노드 이름을 뽑는다.
 *
 * ⚠️ **첫 줄만 본다.** 같은 컬럼 뒤에 등급변경·회전 흔적이 줄 단위로 쌓이는데,
 * 전체를 정규식에 물리면 (JS `$` 는 문자열 끝만 본다) 매칭이 통째로 실패해
 * 목록에서 노드 이름이 사라진다.
 */
export function parseRequestNote(note) {
  const s = String(note || '').split('\n')[0];
  const m = s.match(/^\[([^\]]+)\]\s*(\S*)\s*(.*)$/);
  if (!m) return { nodeName: '', url: '', memo: s.trim() };
  return { nodeName: m[1], url: m[2] || '', memo: (m[3] || '').trim() };
}

/** 감사 흔적 파싱 — `request_note` 뒤에 붙는 `[등급변경]` 줄들. */
export function parseTierTrail(note) {
  const out = [];
  const re = /^\[등급변경\]\s*(\S+)→(\S+)\s+by\s+(\S+)\s+@(\S+)(?:\s+—\s+([\s\S]*))?$/;
  for (const line of String(note || '').split('\n')) {
    const m = line.trim().match(re);
    if (!m) continue;
    out.push({ from: m[1], to: m[2], by: m[3], at: m[4], reason: (m[5] || '').trim() });
  }
  return out;
}

/** 발급 가능한 등급 + 각 등급이 실제로 여는 것 (승인 화면 설명문). */
export const TIER_INFO = [
  { id: 'sandbox', label: 'sandbox', desc: '자기 노드 실행만. 에이전트는 draft 로 착지해 수동 승인 필요', recommended: true },
  { id: 'verified', label: 'verified', desc: '카탈로그 광고 허용. 오디션 통과 시 자동 active' },
  { id: 'trusted', label: 'trusted', desc: '파괴 메서드(hot_register 등)까지 허용. 내부·검증된 파트너만' },
];

const TIER_RANK = { sandbox: 0, verified: 1, trusted: 2 };

/**
 * 등급이 여는 스코프. **미리보기 전용 사본**이다.
 * 정본은 백엔드 `scopes_for_tier` 이고, 실제 부여값은 변경 응답의 `scopes` 로 돌아온다.
 */
export function scopesForTier(tier) {
  const base = ['node:register', 'method:read', 'method:write'];
  if (tier === 'verified') return [...base, 'agent:publish'];
  if (tier === 'trusted') return [...base, 'agent:publish', 'method:destructive'];
  if (tier === 'sandbox') return base;
  return ['node:register', 'method:read'];
}

/** 등급 변경의 방향. 'promote' | 'demote' | 'same' */
export function tierDirection(current, target) {
  const a = TIER_RANK[current] ?? -1;
  const b = TIER_RANK[target] ?? -1;
  if (a === b) return 'same';
  return b > a ? 'promote' : 'demote';
}

/**
 * 이 토큰의 등급을 지금 바꿀 수 있나 (백엔드 `_TIER_CHANGEABLE_STATUS` 와 같은 규칙).
 * 버튼이 열리는데 409 가 나면 관리자는 고장으로 읽는다.
 */
export function canChangeTier(row, now = new Date()) {
  if (!row || row.status !== 'active') return false;
  if (row.revoked_at) return false;
  const d = daysLeft(row.expires_at, now);
  return !(d !== null && d <= 0);
}

/** 이 변경이 무엇을 여닫는가 + 확인이 필요한가. */
export function tierChangeIntent(row, target) {
  const from = String(row?.trust_tier || '');
  const direction = tierDirection(from, target);
  const before = scopesForTier(from);
  const after = scopesForTier(target);
  const opens = after.filter((s) => !before.includes(s));
  const closes = before.filter((s) => !after.includes(s));
  const revertsAgents = direction === 'demote' && target === 'sandbox';

  let warning = '';
  if (revertsAgents) warning = '이 노드의 active 에이전트가 draft 로 되돌아갑니다';
  else if (target === 'trusted') warning = '파괴 메서드(hot_register 등)까지 열립니다';
  else if (direction === 'demote') warning = '광고·발행 권한이 줄어듭니다';

  return {
    from, to: target, direction, opens, closes, revertsAgents, warning,
    needsConfirm: direction === 'demote' || target === 'trusted',
    tokenUnchanged: true,
  };
}

/** 이 행에서 고를 수 있는 등급들 (현재 등급 제외). */
export function tierOptions(row, now = new Date()) {
  if (!canChangeTier(row, now)) return [];
  return TIER_INFO
    .filter((t) => t.id !== row.trust_tier)
    .map((t) => ({ ...t, ...tierChangeIntent(row, t.id) }));
}

// ══════════════════════════════════════════════════════════════
// 원천 3-상태 — 모름 ≠ 없음 (이 파일의 존재 이유)
// ══════════════════════════════════════════════════════════════

/**
 * 목록 원천 1개 → 화면이 갈라 그릴 수 있는 형태.
 *
 * 입력은 `{status, data, error}` — `adminSources.mjs` 와 같은 모양에 `denied`
 * 하나를 더한다. 403 은 실패의 한 종류가 아니라 **다른 종류의 사실**이다:
 * "권한이 없어 못 본다"는 "없다"도 "서버가 죽었다"도 아니다.
 *
 * ⚠️ `denied`·`unreachable` 에서 `empty` 가 참이 되면 안 된다. 그게 이번
 * 버그를 하루 숨긴 결함이다 — 403 이 빈 목록으로 그려지면 관리자는 "신청이
 * 아직 없구나" 로 읽고, 실제로는 화면이 아무것도 못 보고 있다.
 */
export function readTokens(source) {
  const status = String(source?.status || 'loading');
  const error = source?.error ?? null;
  const base = {
    loading: false, known: false, denied: false, unreachable: false,
    empty: false, rows: [], total: 0, error,
  };

  if (status === 'loading') return { ...base, loading: true };
  if (status === 'denied') return { ...base, denied: true };
  if (status !== 'ok') return { ...base, unreachable: true };

  const rows = Array.isArray(source?.data?.tokens) ? source.data.tokens : [];
  return {
    ...base, known: true, rows, total: rows.length,
    empty: rows.length === 0, error: null,
  };
}

/**
 * 원천 상태 → 화면 문구. `kind` 가 넷으로 갈라져야 시각적으로도 갈린다.
 *
 * 문구를 여기 두는 이유: 컴포넌트에 흩어지면 "403 인데 '없음'이라 쓰여 있다"
 * 같은 어긋남을 테스트가 잡을 수 없다.
 */
export function describeSource(view) {
  if (!view || view.loading) {
    return { kind: 'loading', tone: 'mute', title: '불러오는 중…', detail: '' };
  }
  if (view.denied) {
    return {
      kind: 'denied', tone: 'warn',
      title: '관리자 권한이 필요합니다',
      detail: '서버가 403 으로 거절했습니다 — 토큰이 「없다」는 뜻이 아니라 '
            + '이 계정으로는 「볼 수 없다」는 뜻입니다. 로그인 계정이 관리자 '
            + '명단(ADMIN_EMAILS)에 있는지 확인하세요.',
    };
  }
  if (view.unreachable) {
    return {
      kind: 'unreachable', tone: 'crit',
      title: '원천을 읽을 수 없음',
      detail: 'logos_api(:8090) 응답이 없습니다 — 목록이 비었다는 뜻이 아니라 '
            + '알 수 없다는 뜻입니다.' + (view.error ? ` (${view.error})` : ''),
    };
  }
  if (view.empty) {
    return {
      kind: 'empty', tone: 'mute',
      title: '등록된 노드 토큰이 없습니다',
      detail: '원천은 정상으로 읽혔고 행이 0건입니다. 외부 개발자가 신청하면 '
            + '여기에 승인 대기로 나타납니다.',
    };
  }
  return { kind: 'ok', tone: 'ok', title: `${view.total}건`, detail: '' };
}

/**
 * 쓰기 응답 분류. 실패를 성공처럼 보이게 하지 않는다.
 *
 * 서버가 준 사유(`detail`)를 **삼키지 않는다** — 409 의 "승인할 수 없는
 * 상태입니다: revoked" 같은 문장이 관리자가 다음에 할 일을 결정한다.
 * `status === 0` 은 네트워크 실패(fetch 자체가 던진 경우)의 약속된 값이다.
 */
export function classifyResponse(status, detail) {
  const code = Number(status) || 0;
  const said = String(detail || '').trim();
  const mk = (kind, fallback) => ({ kind, status: code, message: said || fallback });

  if (code === 403) return mk('denied', '관리자 권한이 필요합니다');
  if (code === 404) return mk('missing', '대상을 찾을 수 없습니다');
  if (code === 409) return mk('conflict', '지금은 할 수 없는 상태입니다');
  if (code === 400 || code === 422) return mk('invalid', '요청 값이 올바르지 않습니다');
  if (code === 0 || code >= 500) return mk('unreachable', '서버에 닿지 못했습니다');
  return mk('failed', `요청 실패 (HTTP ${code})`);
}

// ══════════════════════════════════════════════════════════════
// 어떤 동작을 열어 줄 것인가 (백엔드 상태 규칙의 사본)
// ══════════════════════════════════════════════════════════════

/**
 * 회전 가능한가 — `_ROTATABLE_STATUS` 는 **active 뿐**이다.
 * `rotating` 을 열면 유효한 비밀이 셋이 되어 어느 것이 최신인지 답할 수 없다.
 */
export function canRotate(row, now = new Date()) {
  if (!row || row.status !== 'active') return false;
  if (row.revoked_at) return false;
  const d = daysLeft(row.expires_at, now);
  return !(d !== null && d <= 0);
}

const ACTION_META = {
  approve: { id: 'approve', label: '승인·발급', tone: 'info', hint: '토큰을 새로 만들어 한 번만 표시합니다' },
  reject: { id: 'reject', label: '거부', tone: 'mute', hint: '발급하지 않고 닫습니다 (나중에 재승인 가능)' },
  rotate: { id: 'rotate', label: '회전', tone: 'warn', hint: '유예를 두고 비밀만 교체합니다' },
  tier: { id: 'tier', label: '등급 변경', tone: 'info', hint: '스코프가 함께 바뀝니다' },
  revoke: { id: 'revoke', label: '폐기', tone: 'crit', hint: '즉시 끊습니다 — 되돌릴 수 없습니다' },
};

/**
 * 이 행에서 지금 할 수 있는 것.
 *
 * ⚠️ `POST /request`(외부 개발자 신청 창구)는 여기 없다 — 관리 동작이 아니다.
 * 관리자가 남을 대신해 신청하는 문을 콘솔에 두면 심사와 신청의 경계가 사라진다.
 */
export function actionsFor(row, now = new Date()) {
  if (!row) return [];
  const st = String(row.status || '');
  const out = [];

  // 라우터는 requested·rejected 에서 승인을 받는다 (한 번 거부해도 되살릴 수 있다).
  if (st === 'requested' || st === 'rejected') {
    out.push(ACTION_META.approve);
    if (st === 'requested') out.push(ACTION_META.reject);
    return out;
  }
  if (st === 'active' || st === 'rotating') {
    if (row.revoked_at) return [];
    if (canRotate(row, now)) out.push(ACTION_META.rotate);
    if (canChangeTier(row, now)) out.push(ACTION_META.tier);
    out.push(ACTION_META.revoke);      // 만료된 행이라도 정리할 수단은 남긴다
  }
  return out;
}

/**
 * 누르기 **전에** 말해야 하는 것.
 *
 * 사후 통보는 통보가 아니다. sandbox 강등이 그 노드의 active 에이전트를 draft 로
 * 되돌린다는 사실은 누른 다음 응답에서 알면 늦다 — 이미 내려간 뒤다.
 *
 * ⚠️ 사유 필수는 **콘솔의 정책**이지 서버 제약이 아니다. 라우터는 사유를
 * 강제하지 않는다(빈 값이면 "관리자 거부" 같은 기본 문자열이 들어간다).
 * 그런데 몇 달 뒤 "이건 왜 끊겼나"에 답할 수 있어야 하는 건 화면이고, 그때
 * 남아 있는 건 `revoke_reason` 뿐이다. 되돌릴 수 있는 동작(거부·verified
 * 승격)에는 걸지 않는다 — 전부에 걸면 아무도 안 읽고 "x" 만 친다.
 */
export function actionIntent(id, row, opts = {}) {
  const base = {
    id, needsConfirm: false, requiresReason: false,
    revealsToken: false, tokenUnchanged: true, consequence: '',
    title: ACTION_META[id]?.label || id,
  };

  if (id === 'approve') {
    const tier = String(opts.trust_tier || 'sandbox');
    const risky = tier === 'trusted';
    return {
      ...base, revealsToken: true, needsConfirm: risky, requiresReason: false,
      consequence: '평문 토큰이 이 화면에 「한 번만」 표시됩니다 — 저장되지 않으므로 '
        + '닫으면 다시 볼 수 없습니다.'
        + (risky ? ' 이 등급은 파괴 메서드(hot_register 등)까지 엽니다 — 내부·검증된 파트너만.' : ''),
    };
  }
  if (id === 'reject') {
    return {
      ...base,
      consequence: '발급하지 않고 닫습니다. 되돌릴 수 있습니다 — 나중에 같은 신청을 승인할 수 있습니다.',
    };
  }
  if (id === 'revoke') {
    return {
      ...base, needsConfirm: true, requiresReason: true, tokenUnchanged: false,
      consequence: '이 순간부터 그 노드의 모든 요청이 거부됩니다. 「되돌릴 수 없습니다」 — '
        + '다시 붙이려면 새로 신청·승인해야 합니다.',
    };
  }
  if (id === 'rotate') {
    const grace = Number.isFinite(Number(opts.grace_seconds)) ? Number(opts.grace_seconds) : null;
    return {
      ...base, revealsToken: true, needsConfirm: true, tokenUnchanged: false,
      consequence: '새 평문 토큰이 「한 번만」 표시됩니다. 이전 토큰은 '
        + (grace === 0 ? '즉시 끊깁니다' : `유예(${grace === null ? '서버 기본값' : `${grace}초`}) 뒤 끊깁니다`)
        + ' — 그 안에 노드 설정을 교체하고 재기동해야 합니다.',
    };
  }
  if (id === 'tier') {
    const target = String(opts.target || opts.trust_tier || '');
    const it = tierChangeIntent(row || {}, target);
    const hard = it.revertsAgents || target === 'trusted';
    let text = it.warning || (it.direction === 'promote' ? '권한이 늘어납니다' : '권한이 줄어듭니다');
    if (it.revertsAgents) {
      text = '이 노드의 active 에이전트가 「draft 로 되돌아갑니다」 — 다시 승격하고 '
           + '오디션을 통과해야 원상복구됩니다.';
    } else if (target === 'trusted') {
      text = '파괴 메서드(hot_register 등)까지 열립니다 — 내부·검증된 파트너만.';
    }
    return {
      ...base, needsConfirm: hard, requiresReason: hard, tokenUnchanged: true,
      consequence: text + ' 평문 토큰은 바뀌지 않습니다 — 노드 재배포가 필요 없습니다.',
      direction: it.direction, opens: it.opens, closes: it.closes,
    };
  }
  return base;
}

// ══════════════════════════════════════════════════════════════
// 제출 전 검증 — 서버 400 을 기다리지 않는다
// ══════════════════════════════════════════════════════════════

function inBounds(name, value) {
  const [min, max] = BOUNDS[name];
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    return { ok: false, error: `${name === 'days' ? '유효기간' : '유예'}는 정수여야 합니다` };
  }
  if (n < min || n > max) {
    return { ok: false, error: `${min} ~ ${max} 사이여야 합니다 (입력: ${n})` };
  }
  return { ok: true, error: '' };
}

/** 유효기간(일) — 라우터 `MAX_DAYS`(365) 그대로. 무기한도 10년짜리도 만들 수 없다. */
export function validateDays(days) { return inBounds('days', days); }

/** 유예(초). `null` = 미지정 → 서버 기본값(`NODE_TOKEN_ROTATE_GRACE_SECONDS`). */
export function validateGrace(seconds) {
  if (seconds === null || seconds === undefined || seconds === '') return { ok: true, error: '' };
  return inBounds('grace_seconds', seconds);
}

/** 사유. 공백만은 사유가 아니다. */
export function validateReason(text, { required = false } = {}) {
  const s = String(text || '').trim();
  if (!required) return { ok: true, error: '' };
  if (!s) return { ok: false, error: '사유를 입력하세요 — 몇 달 뒤 "왜 이렇게 했나"에 답할 수 있어야 합니다' };
  return { ok: true, error: '' };
}

/**
 * 제출 가능한 초안인가. `{ok, errors: {field: msg}}`
 *
 * 버튼의 활성 여부와 오류 문구가 **같은 함수**에서 나와야 한다. 두 벌이면
 * 버튼은 열려 있는데 제출이 막히는(또는 반대) 상태가 생긴다.
 *
 * @param {string} id
 * @param {any} row
 * @param {any} draft
 * @returns {{ok: boolean, errors: Record<string, string>}}
 */
export function validateDraft(id, row, draft = {}) {
  /** @type {Record<string, string>} */
  const errors = {};
  const intent = actionIntent(id, row, { ...draft, target: draft.trust_tier });

  if (id === 'approve') {
    if (!ALLOWED_TIERS.includes(draft.trust_tier)) errors.trust_tier = '신뢰 등급을 고르세요';
    const d = validateDays(draft.days);
    if (!d.ok) errors.days = d.error;
  } else if (id === 'rotate') {
    const d = validateDays(draft.days);
    if (!d.ok) errors.days = d.error;
    const g = validateGrace(draft.grace_seconds);
    if (!g.ok) errors.grace_seconds = g.error;
  } else if (id === 'tier') {
    if (!ALLOWED_TIERS.includes(draft.trust_tier)) {
      errors.trust_tier = '신뢰 등급을 고르세요';
    } else if (tierDirection(row?.trust_tier, draft.trust_tier) === 'same') {
      // 서버는 409 "이미 X 등급입니다" 로 막는다. 화면이 먼저 말한다.
      errors.trust_tier = `이미 ${draft.trust_tier} 등급입니다`;
    }
  } else if (id !== 'reject' && id !== 'revoke') {
    errors.action = '알 수 없는 동작입니다';
  }

  const r = validateReason(draft.reason, { required: intent.requiresReason });
  if (!r.ok) errors.reason = r.error;

  return { ok: Object.keys(errors).length === 0, errors };
}

/** 승인 폼 유효성 — `validateDraft('approve', …)` 와 **같은 판단**을 재사용한다. */
export function canApprove(form) {
  return validateDraft('approve', null, form || {}).ok;
}

// ══════════════════════════════════════════════════════════════
// 요청 조립 — 라우터와 1:1 (추측 금지)
// ══════════════════════════════════════════════════════════════

/**
 * 동작 → HTTP 요청. 모르는 동작은 **null** 이다 — 되는 척하는 버튼을 만들지 않는다.
 *
 * `POST /request` 는 여기 없다. 외부 개발자 신청 창구이지 관리 동작이 아니다.
 */
export function buildRequest(id, row, draft = {}) {
  const tokenId = String(row?.token_id || '');
  if (!tokenId) return null;
  const at = (suffix) => `${LIST_PATH}/${encodeURIComponent(tokenId)}/${suffix}`;
  const reason = String(draft.reason || '').trim();

  if (id === 'approve') {
    return { method: 'POST', path: at('approve'),
             body: { trust_tier: draft.trust_tier, days: Number(draft.days) } };
  }
  if (id === 'reject') return { method: 'POST', path: at('reject'), body: { reason } };
  if (id === 'revoke') return { method: 'POST', path: at('revoke'), body: { reason } };
  if (id === 'rotate') {
    const body = { days: Number(draft.days) };
    // 미지정이면 **키 자체를 보내지 않는다** — null 을 보내는 것과 뜻은 같지만,
    // 서버 기본값을 존중한다는 의도가 요청 본문에서 읽힌다.
    if (draft.grace_seconds !== null && draft.grace_seconds !== undefined && draft.grace_seconds !== '') {
      body.grace_seconds = Number(draft.grace_seconds);
    }
    return { method: 'POST', path: at('rotate'), body };
  }
  if (id === 'tier') {
    return { method: 'POST', path: at('tier'),
             body: { trust_tier: draft.trust_tier, reason } };
  }
  return null;
}

// ══════════════════════════════════════════════════════════════
// 응답 읽기 — 평문은 한 번만
// ══════════════════════════════════════════════════════════════

/**
 * 승인·회전 응답에서 **한 번만 나오는 평문**을 읽는다.
 *
 * 평문이 없으면 null 이다 — 등급 변경은 재발급이 아니라서 토큰이 그대로다.
 * 여기서 억지로 모달을 띄우면 관리자는 "토큰이 바뀌었나?" 를 의심하게 된다.
 */
export function readMinted(id, data) {
  const token = data && typeof data.token === 'string' ? data.token : '';
  if (!token) return null;
  return {
    action: id,
    tokenId: data.token_id || null,
    replaces: data.old_token_id || null,
    token,
    tier: data.trust_tier || null,
    scopes: Array.isArray(data.scopes) ? data.scopes : [],
    expiresAt: data.expires_at || null,
    graceUntil: data.grace_until || null,
    warning: String(data.warning || '이 토큰은 다시 볼 수 없습니다. 지금 복사해 안전한 곳에 보관하세요.'),
  };
}

/**
 * 등급 변경 결과. **서버가 준 스코프가 정본**이다 — 화면의 `scopesForTier` 는
 * 누르기 전 설명용 사본일 뿐이라 실제 부여값과 갈릴 수 있다.
 *
 * 되돌린 에이전트는 개수가 아니라 **id 목록**으로 남긴다. 합계만 남기면
 * 무엇이 내려갔는지 아무도 답할 수 없다.
 */
export function readTierResult(data) {
  const d = data || {};
  const reverted = Array.isArray(d.agents_reverted) ? d.agents_reverted : [];
  return {
    tokenId: d.token_id || null,
    from: d.previous_tier || null,
    to: d.trust_tier || null,
    direction: d.direction || null,
    scopes: Array.isArray(d.scopes) ? d.scopes : [],
    added: Array.isArray(d.scopes_added) ? d.scopes_added : [],
    removed: Array.isArray(d.scopes_removed) ? d.scopes_removed : [],
    autoPromote: d.auto_promote ?? null,
    reverted, revertedCount: reverted.length,
    tokenUnchanged: d.token_unchanged !== false,
    next: String(d.next || ''),
    hint: String(d.hint || ''),
  };
}
