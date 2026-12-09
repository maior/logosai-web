'use client';

/**
 * /admin → Node Tokens 섹션 — 외부 ACP 노드의 신원 발급·회수 (Track N2, 2026-08-03).
 *
 * ── 이 화면이 왜 여기로 왔나 ────────────────────────────────
 *
 * 같은 콘솔이 LogosPulse 에 먼저 있었다. enforce 전환 이후 **목록 조회조차
 * 403** 이었고, 파고들어 보니 인증 배선의 문제가 아니라 **집이 틀렸다**:
 *
 *   Pulse(:8096)     사용자 신원 개념 **없음** — 익명 관측 대시보드
 *   logos_web(:8010) Google OAuth 로 로그인한 사람이 있다
 *
 * Pulse 가 이메일을 못 보낸 게 아니라 **보낼 이메일이 없었다.** 그러니 고칠
 * 것은 "Pulse 가 인증하게" 가 아니라 관리 화면을 신원이 있는 집으로 옮기는
 * 것이었다. 저장소 규칙이 이미 그렇게 못박아 두었다 — `/admin` 은 집행,
 * Pulse 는 관측. 관측 도구에 쓰기를 붙이면 그 수치가 실측인지 조작된
 * 결과인지 구분할 수 없게 된다.
 *
 * ── 이 화면의 설계 제약 ────────────────────────────────────
 *
 *   · **모름 ≠ 없음.** 403 을 빈 목록으로 그리는 것이 이번 버그를 하루
 *     숨긴 결함이다. 권한 없음 · 원천 못 읽음 · 진짜 0건을 셋으로 갈라 그린다.
 *   · **파괴적 동작은 누르기 전에 결과를 말한다.** sandbox 강등이 그 노드의
 *     active 에이전트를 draft 로 되돌린다는 사실은 응답에서 알면 늦다.
 *   · **사유는 제출 전에 막는다.** 서버 에러로 알게 되면 "왜 필요한가" 대신
 *     "왜 저장이 안 되지" 가 된다.
 *   · **평문 토큰은 한 번만 나온다.** 저장되지 않으므로 모달을 닫으면 끝이다 —
 *     조용히 사라지면 사용자는 잃어버린 줄도 모른다.
 *   · **신청(`POST /request`)은 여기 없다.** 외부 개발자 창구이지 관리 동작이
 *     아니다. 관리자가 남을 대신해 신청하면 심사와 신청의 경계가 사라진다.
 *
 * 판정은 전부 `utils/nodeTokensAdmin.mjs` (node 테스트로 고정). 여기선
 * 렌더링과 배선만 한다.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LIST_PATH, BOUNDS, DEFAULT_DAYS, TIER_INFO,
  statusBadge, tierBadge, daysLeft, attention, summarizeTokens, sortForReview,
  parseRequestNote, parseTierTrail, tierOptions,
  readTokens, describeSource, classifyResponse,
  actionsFor, actionIntent, validateDraft,
  buildRequest, readMinted, readTierResult,
} from '@/utils/nodeTokensAdmin.mjs';
import { getHeaders } from '@/utils/api';
import { authHeaders } from '@/utils/authHeaders.mjs';

/** 쓰기·읽기 모두 logos_api 를 거친다 — 브라우저가 ACP 를 직접 치지 않는다. */
const LOGOS_API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8090';

// ── 타입 (판정은 .mjs, 여기선 표시에 필요한 형태만) ──

type TokenRow = {
  token_id: string; owner_email: string; owner_org?: string | null;
  scopes?: string[]; trust_tier: string; status: string;
  issued_at?: string | null; expires_at?: string | null; revoked_at?: string | null;
  last_used_at?: string | null; last_used_ip?: string | null;
  request_note?: string | null; created_at?: string | null;
  revoke_reason?: string | null; issued_by?: string | null;
};
type SourceState = { status: string; data: { tokens?: TokenRow[] } | null; error: string | null };
type ListView = {
  loading: boolean; known: boolean; denied: boolean; unreachable: boolean;
  empty: boolean; rows: TokenRow[]; total: number; error: string | null;
};
type SourceNote = { kind: string; tone: string; title: string; detail: string };
type Action = { id: string; label: string; tone: string; hint: string };
type Intent = {
  id: string; title: string; consequence: string;
  needsConfirm: boolean; requiresReason: boolean; revealsToken: boolean; tokenUnchanged: boolean;
};
type Draft = {
  trust_tier?: string; days?: number; grace_seconds?: number | null; reason?: string;
};
type Dialog = { action: Action; row: TokenRow };
type Minted = {
  action: string; tokenId: string | null; replaces: string | null; token: string;
  tier: string | null; scopes: string[]; expiresAt: string | null;
  graceUntil: string | null; warning: string;
};
type TierResult = {
  tokenId: string | null; from: string | null; to: string | null; direction: string | null;
  scopes: string[]; added: string[]; removed: string[];
  reverted: string[]; revertedCount: number; tokenUnchanged: boolean;
  next: string; hint: string;
};

const TONE_INK: Record<string, string> = {
  ok: 'var(--a-good-ink)', good: 'var(--a-good-ink)', info: 'var(--a-info-ink)',
  warn: 'var(--a-warn-ink)', bad: 'var(--a-crit-ink)', crit: 'var(--a-crit-ink)',
  mute: 'var(--a-ink-mute)',
};
const BADGE_CLS: Record<string, string> = {
  ok: 'is-good', good: 'is-good', info: 'is-info', warn: 'is-warn',
  bad: 'is-crit', crit: 'is-crit', mute: 'is-mute',
};

function Badge({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <span className={`a-badge ${BADGE_CLS[tone] || 'is-mute'}`}>{children}</span>;
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: string }) {
  return (
    <div style={{ border: '1px solid var(--a-line)', borderRadius: 'var(--a-radius-sm)', padding: 'var(--a-s2) var(--a-s3)' }}>
      <div className="a-label">{label}</div>
      <div className="a-num" style={{ fontSize: 'var(--a-t-lg)', fontWeight: 650, color: tone || 'var(--a-ink)' }}>
        {value}
      </div>
    </div>
  );
}

/** 입력 한 칸 — 오류는 칸 바로 아래에서 말한다(제출 후가 아니라). */
function Field({ label, hint, error, children }: {
  label: string; hint?: string; error?: string; children: React.ReactNode;
}) {
  return (
    <label style={{ display: 'block', marginBottom: 'var(--a-s3)' }}>
      <div className="a-label" style={{ marginBottom: 4 }}>{label}</div>
      {children}
      {hint && !error && (
        <div style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 3 }}>{hint}</div>
      )}
      {error && (
        <div style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-crit-ink)', marginTop: 3 }}>{error}</div>
      )}
    </label>
  );
}

const inputStyle: React.CSSProperties = {
  width: '100%', background: 'var(--a-surface)', border: '1px solid var(--a-line)',
  borderRadius: 'var(--a-radius-sm)', padding: '6px 10px',
  fontSize: 'var(--a-t-base)', color: 'var(--a-ink)', outline: 'none',
};

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div onClick={onClose}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(2,6,23,.72)', zIndex: 60,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--a-s4)',
      }}>
      <div onClick={(e) => e.stopPropagation()} className="a-card"
        style={{ width: 'min(560px, 100%)', maxHeight: '86vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 'var(--a-s3)' }}>
          <h3 style={{ fontSize: 'var(--a-t-lg)', fontWeight: 600, color: 'var(--a-ink)' }}>{title}</h3>
          <button type="button" onClick={onClose}
            style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'var(--a-ink-mute)', cursor: 'pointer', fontSize: 18 }}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════

export default function NodeTokensView({ actorEmail }: { actorEmail?: string }) {
  const [source, setSource] = useState<SourceState>({ status: 'loading', data: null, error: null });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<{ kind: string; message: string } | null>(null);
  const [minted, setMinted] = useState<Minted | null>(null);
  const [copied, setCopied] = useState(false);
  const [tierResult, setTierResult] = useState<TierResult | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [copiedGuide, setCopiedGuide] = useState(false);

  /**
   * 신원 헤더. `getHeaders()` 가 정본이다(계약) — 그런데 그것이 읽는
   * `localStorage.logos_email` 은 **`/` 를 거쳐야만** 채워진다(app/page.tsx).
   * `/admin` 으로 바로 들어온 관리자는 그 값이 없어 X-User-Email 없이 요청하고,
   * 정당한 관리자인데도 403 을 받는다 — 고치려던 바로 그 증상이다.
   * 그래서 next-auth 세션 이메일을 같은 헬퍼(`authHeaders`)로 덧씌운다.
   * 새 인증 경로가 아니라 `getHeaders()` 가 쓰는 그 헬퍼 그대로다.
   */
  const headers = useCallback((): HeadersInit => ({
    ...getHeaders(),
    ...authHeaders(null, actorEmail || null),
  }), [actorEmail]);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${LOGOS_API}${LIST_PATH}`, {
        headers: headers(), signal: AbortSignal.timeout(15000),
      });
      // 🎯 403 은 실패의 한 종류가 아니라 **다른 종류의 사실**이다.
      //    빈 목록으로 삼키면 관리자는 "신청이 아직 없구나" 로 읽는다.
      if (r.status === 403) {
        const d = await r.json().catch(() => null);
        setSource({ status: 'denied', data: null, error: d?.detail || null });
        return;
      }
      if (!r.ok) { setSource({ status: 'unavailable', data: null, error: `HTTP ${r.status}` }); return; }
      setSource({ status: 'ok', data: await r.json(), error: null });
    } catch (e) {
      setSource({ status: 'unavailable', data: null, error: e instanceof Error ? e.message : String(e) });
    }
  }, [headers]);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  const view = readTokens(source) as ListView;
  const note = describeSource(view) as SourceNote;
  const now = useMemo(() => new Date(), [view.rows]);      // eslint-disable-line react-hooks/exhaustive-deps
  const rows = sortForReview(view.rows, now) as TokenRow[];
  const s = summarizeTokens(view.rows, now) as ReturnType<typeof summarizeTokens> & {
    total: number; active: number; requested: number; revoked: number; expiringSoon: number;
  };

  const guideUrl = `${LOGOS_API}${LIST_PATH}/guide`;

  // ── 동작 열기 ──
  const open = (row: TokenRow, action: Action, target?: string) => {
    setDialog({ row, action });
    setAck(false);
    setActionError(null);
    setDraft(
      action.id === 'approve' ? { trust_tier: 'sandbox', days: DEFAULT_DAYS, reason: '' }
      : action.id === 'rotate' ? { days: DEFAULT_DAYS, grace_seconds: null, reason: '' }
      : action.id === 'tier' ? { trust_tier: target || '', reason: '' }
      : { reason: '' },
    );
  };

  const intent = dialog
    ? actionIntent(dialog.action.id, dialog.row,
        { ...draft, target: draft.trust_tier }) as Intent
    : null;
  const check = dialog
    ? validateDraft(dialog.action.id, dialog.row, draft) as { ok: boolean; errors: Record<string, string> }
    : { ok: false, errors: {} };
  const blocked = !check.ok || (intent?.needsConfirm ? !ack : false);

  const submit = async () => {
    if (!dialog || blocked) return;
    const req = buildRequest(dialog.action.id, dialog.row, draft) as
      { method: string; path: string; body: unknown } | null;
    if (!req) return;

    setBusy(true); setActionError(null);
    try {
      const r = await fetch(`${LOGOS_API}${req.path}`, {
        method: req.method,
        headers: { 'Content-Type': 'application/json', ...headers() },
        body: JSON.stringify(req.body),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) {
        // 서버가 준 사유를 그대로 옮긴다 — 삼키면 다음에 뭘 할지 알 수 없다.
        setActionError(classifyResponse(r.status, data?.detail) as { kind: string; message: string });
        return;
      }
      const m = readMinted(dialog.action.id, data) as Minted | null;
      if (m) { setMinted(m); setCopied(false); }
      if (dialog.action.id === 'tier') setTierResult(readTierResult(data) as TierResult);
      setDialog(null);
      await load();
    } catch (e) {
      setActionError(classifyResponse(0, e instanceof Error ? e.message : '') as { kind: string; message: string });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 'var(--a-s4)' }}>
      {/* ── 머리말 ── */}
      <div>
        <h2 style={{ fontSize: 'var(--a-t-lg)', fontWeight: 600, color: 'var(--a-ink)' }}>Node Tokens</h2>
        <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 4 }}>
          외부 ACP 노드의 신원을 발급·회수합니다. 관측(현황 보기)은 LogosPulse 에 있고,
          <b style={{ color: 'var(--a-ink)' }}> 집행은 여기</b>에서만 합니다 — 누가 무엇을 바꿨는지
          logos_api 에 남습니다.
        </p>
      </div>

      {/* ── 외부 개발자 안내 (관리자는 전달자이기도 하다) ── */}
      <div className="a-card" style={{ padding: 'var(--a-s3)' }}>
        <button type="button" onClick={() => setHelpOpen((v) => !v)}
          style={{ display: 'flex', width: '100%', alignItems: 'center', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}>
          <span style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)' }}>외부 개발자에게 안내하기</span>
          <span style={{ marginLeft: 'auto', color: 'var(--a-ink-mute)' }}>{helpOpen ? '−' : '+'}</span>
        </button>
        {helpOpen && (
          <div style={{ marginTop: 'var(--a-s3)', paddingTop: 'var(--a-s3)', borderTop: '1px solid var(--a-line)' }}>
            <div className="a-label" style={{ marginBottom: 4 }}>연동 가이드 링크 (그대로 공유)</div>
            <div style={{ display: 'flex', gap: 'var(--a-s2)', alignItems: 'center' }}>
              <code style={{ ...inputStyle, fontSize: 'var(--a-t-body)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {guideUrl}
              </code>
              <button type="button"
                onClick={() => { navigator.clipboard?.writeText(guideUrl); setCopiedGuide(true); setTimeout(() => setCopiedGuide(false), 1500); }}
                style={{ flexShrink: 0, fontSize: 'var(--a-t-body)', color: 'var(--a-info-ink)', border: '1px solid currentColor', borderRadius: 999, padding: '4px 11px', background: 'transparent', cursor: 'pointer' }}>
                {copiedGuide ? '복사됨 ✓' : '복사'}
              </button>
            </div>
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 6 }}>
              신청 창구(<code>POST {LIST_PATH}/request</code>)는 관문 없이 열려 있습니다 — 신청하려는
              사람은 아직 토큰이 없기 때문입니다. 신청이 접수되면 아래 목록 맨 위에 <b>승인 대기</b>로 뜹니다.
              <b style={{ color: 'var(--a-ink-dim)' }}> 이 콘솔에는 신청 버튼이 없습니다</b> — 관리자가
              남을 대신해 신청하면 심사와 신청의 경계가 사라집니다.
            </p>
          </div>
        )}
      </div>

      {/* ── 요약: 원천을 못 읽으면 숫자를 그리지 않는다 (0 은 거짓말이다) ── */}
      {view.known ? (
        <div style={{ display: 'grid', gap: 'var(--a-s2)', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>
          <Stat label="전체" value={s.total} />
          <Stat label="활성" value={s.active} tone={s.active ? 'var(--a-good-ink)' : undefined} />
          <Stat label="승인 대기" value={s.requested} tone={s.requested ? 'var(--a-warn-ink)' : undefined} />
          <Stat label="만료 임박" value={s.expiringSoon} tone={s.expiringSoon ? 'var(--a-warn-ink)' : undefined} />
          <Stat label="폐기" value={s.revoked} />
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 'var(--a-s2)', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>
          {['전체', '활성', '승인 대기', '만료 임박', '폐기'].map((l) => (
            <Stat key={l} label={l} value="?" tone="var(--a-ink-mute)" />
          ))}
        </div>
      )}

      {/* ── 원천 상태: 셋(넷)이 서로 다른 모양으로 나온다 ── */}
      {note.kind !== 'ok' && (
        <div style={{
          border: `1px solid ${note.kind === 'unreachable' ? 'color-mix(in srgb, var(--a-crit-mark) 40%, transparent)'
                 : note.kind === 'denied' ? 'color-mix(in srgb, var(--a-warn-mark) 40%, transparent)'
                 : 'var(--a-line)'}`,
          background: note.kind === 'unreachable' ? 'color-mix(in srgb, var(--a-crit-mark) 7%, transparent)'
                    : note.kind === 'denied' ? 'color-mix(in srgb, var(--a-warn-mark) 7%, transparent)'
                    : 'transparent',
          borderRadius: 'var(--a-radius)', padding: 'var(--a-s4)', textAlign: 'center',
        }}>
          <p style={{ fontSize: 'var(--a-t-base)', fontWeight: 600, color: TONE_INK[note.tone] || 'var(--a-ink-dim)' }}>
            {note.kind === 'denied' ? '🔒 ' : note.kind === 'unreachable' ? '⚠ ' : ''}{note.title}
          </p>
          {note.detail && (
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 6, lineHeight: 1.6 }}>
              {note.detail}
            </p>
          )}
        </div>
      )}

      {/* ── 목록 ── */}
      {view.known && rows.length > 0 && (
        <div style={{ display: 'grid', gap: 'var(--a-s2)' }}>
          {rows.map((t) => {
            const sb = statusBadge(t.status) as { label: string; tone: string };
            const tb = tierBadge(t.trust_tier) as { label: string; tone: string };
            const warn = attention(t, now) as string | null;
            const d = daysLeft(t.expires_at, now) as number | null;
            const meta = parseRequestNote(t.request_note) as { nodeName: string; url: string; memo: string };
            const acts = actionsFor(t, now) as Action[];
            const trail = parseTierTrail(t.request_note) as { from: string; to: string; by: string; at: string; reason: string }[];
            const opts = tierOptions(t, now) as { id: string; label: string }[];

            return (
              <div key={t.token_id}
                style={{
                  border: `1px solid ${warn ? 'color-mix(in srgb, var(--a-warn-mark) 34%, transparent)' : 'var(--a-line)'}`,
                  background: warn ? 'color-mix(in srgb, var(--a-warn-mark) 5%, transparent)' : 'var(--a-panel)',
                  borderRadius: 'var(--a-radius)', padding: 'var(--a-s3)',
                }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--a-s2)' }}>
                  <Badge tone={sb.tone}>{sb.label}</Badge>
                  <Badge tone={tb.tone}>{tb.label}</Badge>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="truncate" style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)', fontWeight: 550 }}>
                      {meta.nodeName || t.token_id}
                      <span style={{ marginLeft: 8, fontWeight: 400, color: 'var(--a-ink-mute)' }}>{t.owner_email}</span>
                    </div>
                    <div className="truncate" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 2 }}>
                      {meta.url && <span style={{ marginRight: 8 }}>{meta.url}</span>}
                      {t.status === 'active' && d !== null && <span style={{ marginRight: 8 }}>만료 D-{d}</span>}
                      {t.last_used_at
                        ? <span>마지막 사용 {new Date(t.last_used_at).toLocaleString('ko-KR')}</span>
                        : t.status === 'active' && <span style={{ color: 'var(--a-warn-ink)' }}>미사용</span>}
                      {t.revoke_reason && <span style={{ marginLeft: 8 }}>사유: {t.revoke_reason}</span>}
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexShrink: 0, gap: 6, flexWrap: 'wrap' }}>
                    {acts.map((a) => (
                      a.id === 'tier' ? (
                        <select key={a.id} value="" title={a.hint}
                          onChange={(e) => { if (e.target.value) open(t, a, e.target.value); }}
                          style={{ ...inputStyle, width: 'auto', fontSize: 'var(--a-t-body)', padding: '4px 8px', color: 'var(--a-ink-dim)' }}>
                          <option value="">등급 변경…</option>
                          {opts.map((o) => <option key={o.id} value={o.id}>{o.label} 로</option>)}
                        </select>
                      ) : (
                        <button key={a.id} type="button" title={a.hint} onClick={() => open(t, a)}
                          style={{
                            fontSize: 'var(--a-t-body)', color: TONE_INK[a.tone] || 'var(--a-ink-dim)',
                            border: '1px solid currentColor', borderRadius: 999, padding: '4px 11px',
                            background: 'transparent', cursor: 'pointer',
                          }}>
                          {a.label}
                        </button>
                      )
                    ))}
                  </div>
                </div>

                {warn && (
                  <div style={{ marginTop: 8, fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)' }}>⚠ {warn}</div>
                )}

                {t.scopes && t.scopes.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 8 }}>
                    {t.scopes.map((sc) => (
                      <span key={sc} className="a-num"
                        style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', background: 'var(--a-raised)', borderRadius: 4, padding: '2px 6px' }}>
                        {sc}
                      </span>
                    ))}
                  </div>
                )}

                {/* "이건 왜 이 등급인가" — 목록이 그 자리에서 답해야 한다 */}
                {trail.length > 0 && (
                  <div style={{ marginTop: 8, fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)' }}>
                    {trail.slice(-3).map((x, i) => (
                      <div key={i}>
                        등급 {x.from}→{x.to} · {x.by} · {String(x.at).slice(0, 10)}
                        {x.reason && ` — ${x.reason}`}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ══ 동작 다이얼로그 — 결과를 먼저 말하고, 검증을 통과해야 열린다 ══ */}
      {dialog && intent && (
        <Modal title={`${intent.title} — ${parseRequestNote(dialog.row.request_note).nodeName || dialog.row.token_id}`}
          onClose={() => setDialog(null)}>

          {/* 결과 고지가 입력칸보다 **위**에 온다 */}
          <div style={{
            border: `1px solid ${intent.needsConfirm ? 'color-mix(in srgb, var(--a-crit-mark) 38%, transparent)' : 'var(--a-line)'}`,
            background: intent.needsConfirm ? 'color-mix(in srgb, var(--a-crit-mark) 7%, transparent)' : 'var(--a-raised)',
            borderRadius: 'var(--a-radius-sm)', padding: 'var(--a-s3)', marginBottom: 'var(--a-s4)',
          }}>
            <div className="a-label" style={{ marginBottom: 4 }}>이 동작이 하는 일</div>
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', lineHeight: 1.65 }}>
              {intent.consequence}
            </p>
          </div>

          {dialog.action.id === 'approve' && (
            <>
              <Field label="신뢰 등급" error={check.errors.trust_tier}>
                <div style={{ display: 'grid', gap: 6 }}>
                  {(TIER_INFO as { id: string; label: string; desc: string; recommended?: boolean }[]).map((ti) => (
                    <label key={ti.id}
                      style={{
                        display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer',
                        border: `1px solid ${draft.trust_tier === ti.id ? 'color-mix(in srgb, var(--a-info-mark) 50%, transparent)' : 'var(--a-line)'}`,
                        borderRadius: 'var(--a-radius-sm)', padding: '8px 10px',
                      }}>
                      <input type="radio" name="tier" checked={draft.trust_tier === ti.id}
                        onChange={() => setDraft((v) => ({ ...v, trust_tier: ti.id }))} />
                      <span>
                        <span style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)' }}>
                          {ti.label}{ti.recommended && <span style={{ color: 'var(--a-ink-mute)' }}> · 권장</span>}
                        </span>
                        <span style={{ display: 'block', fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)' }}>{ti.desc}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </Field>
              <Field label="유효기간 (일)" hint={`${BOUNDS.days[0]} ~ ${BOUNDS.days[1]} — 무기한은 만들 수 없습니다. 잊힌 토큰이 가장 위험합니다`}
                error={check.errors.days}>
                <input type="number" style={inputStyle} value={draft.days ?? ''}
                  onChange={(e) => setDraft((v) => ({ ...v, days: Number(e.target.value) }))} />
              </Field>
            </>
          )}

          {dialog.action.id === 'rotate' && (
            <>
              <Field label="새 토큰 유효기간 (일)" hint={`${BOUNDS.days[0]} ~ ${BOUNDS.days[1]}`} error={check.errors.days}>
                <input type="number" style={inputStyle} value={draft.days ?? ''}
                  onChange={(e) => setDraft((v) => ({ ...v, days: Number(e.target.value) }))} />
              </Field>
              <Field label="유예 (초)"
                hint={`비우면 서버 기본값. 0 = 즉시 절단(유출 대응). 최대 ${BOUNDS.grace_seconds[1]}초 — 유효한 비밀이 둘인 창은 짧을수록 안전합니다`}
                error={check.errors.grace_seconds}>
                <input type="number" style={inputStyle} placeholder="서버 기본값"
                  value={draft.grace_seconds ?? ''}
                  onChange={(e) => setDraft((v) => ({ ...v, grace_seconds: e.target.value === '' ? null : Number(e.target.value) }))} />
              </Field>
            </>
          )}

          {dialog.action.id === 'tier' && (
            <Field label="목표 등급" error={check.errors.trust_tier}>
              <input style={{ ...inputStyle, color: 'var(--a-ink-dim)' }} value={draft.trust_tier || ''} readOnly />
            </Field>
          )}

          {(dialog.action.id !== 'approve') && (
            <Field
              label={intent.requiresReason ? '사유 (필수)' : '사유 (선택)'}
              hint={intent.requiresReason
                ? '몇 달 뒤 "왜 이렇게 했나" 에 답할 수 있어야 합니다 — 이 문장이 유일한 기록입니다'
                : undefined}
              error={check.errors.reason}>
              <input style={inputStyle} value={draft.reason || ''}
                onChange={(e) => setDraft((v) => ({ ...v, reason: e.target.value }))} />
            </Field>
          )}

          {intent.needsConfirm && (
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 'var(--a-s3)', cursor: 'pointer' }}>
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)' }}>
                위 결과를 확인했으며 그대로 진행합니다
              </span>
            </label>
          )}

          {actionError && (
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-crit-ink)', marginBottom: 'var(--a-s3)' }}>
              {actionError.message}
            </p>
          )}

          <div style={{ display: 'flex', gap: 'var(--a-s2)', justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setDialog(null)}
              style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', background: 'none', border: 'none', cursor: 'pointer', padding: '6px 12px' }}>
              취소
            </button>
            <button type="button" onClick={submit} disabled={blocked || busy}
              title={blocked ? '입력을 완성하면 열립니다' : undefined}
              style={{
                fontSize: 'var(--a-t-base)', padding: '6px 16px', borderRadius: 'var(--a-radius-sm)',
                border: '1px solid currentColor', background: 'transparent',
                color: blocked ? 'var(--a-ink-mute)' : TONE_INK[dialog.action.tone] || 'var(--a-info-ink)',
                cursor: blocked || busy ? 'not-allowed' : 'pointer', opacity: blocked ? 0.5 : 1,
              }}>
              {busy ? '적용 중…' : dialog.action.label}
            </button>
          </div>
        </Modal>
      )}

      {/* ══ 평문 토큰 — 한 번만 ══ */}
      {minted && (
        <Modal title="발급된 토큰 — 지금 복사하세요" onClose={() => setMinted(null)}>
          <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)', marginBottom: 'var(--a-s3)' }}>
            ⚠ {minted.warning}
          </p>
          <code style={{ ...inputStyle, display: 'block', wordBreak: 'break-all', fontSize: 'var(--a-t-body)', padding: 10 }}>
            {minted.token}
          </code>
          <div style={{ display: 'flex', gap: 'var(--a-s2)', alignItems: 'center', marginTop: 'var(--a-s2)' }}>
            <button type="button"
              onClick={() => { navigator.clipboard?.writeText(minted.token); setCopied(true); }}
              style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-info-ink)', border: '1px solid currentColor', borderRadius: 999, padding: '4px 12px', background: 'transparent', cursor: 'pointer' }}>
              {copied ? '복사됨 ✓' : '복사'}
            </button>
            <span style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)' }}>
              등급 {minted.tier} · 만료 {String(minted.expiresAt || '').slice(0, 10)}
            </span>
          </div>
          {minted.graceUntil && (
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 'var(--a-s3)' }}>
              이전 토큰({minted.replaces})은 <b>{new Date(minted.graceUntil).toLocaleString('ko-KR')}</b> 까지만
              동작합니다 — 그 안에 노드 설정을 교체하고 재기동하세요.
            </p>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 'var(--a-s4)' }}>
            <button type="button" onClick={() => setMinted(null)}
              style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink-dim)', border: '1px solid var(--a-line)', borderRadius: 'var(--a-radius-sm)', padding: '6px 16px', background: 'transparent', cursor: 'pointer' }}>
              복사했습니다 · 닫기
            </button>
          </div>
        </Modal>
      )}

      {/* ══ 등급 변경 결과 — 서버가 준 사실만 ══ */}
      {tierResult && (
        <Modal title="등급이 바뀌었습니다" onClose={() => setTierResult(null)}>
          <p style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)' }}>
            {tierResult.from} → <b>{tierResult.to}</b>
            <span style={{ color: 'var(--a-ink-mute)' }}> ({tierResult.direction})</span>
          </p>
          {tierResult.added.length > 0 && (
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-good-ink)', marginTop: 8 }}>
              열림: {tierResult.added.join(', ')}
            </p>
          )}
          {tierResult.removed.length > 0 && (
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)', marginTop: 4 }}>
              닫힘: {tierResult.removed.join(', ')}
            </p>
          )}
          {/* 개수가 아니라 id 를 남긴다 — 합계만 남기면 무엇이 내려갔는지 답할 수 없다 */}
          {tierResult.revertedCount > 0 && (
            <div style={{ marginTop: 'var(--a-s3)' }}>
              <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)' }}>
                draft 로 되돌린 에이전트 {tierResult.revertedCount}개
              </p>
              <p className="a-num" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 2 }}>
                {tierResult.reverted.join(', ')}
              </p>
            </div>
          )}
          {tierResult.tokenUnchanged && (
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)', marginTop: 'var(--a-s3)' }}>
              평문 토큰은 바뀌지 않았습니다 — 노드는 쓰던 토큰을 그대로 씁니다(재배포 불필요).
            </p>
          )}
          {tierResult.next && (
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginTop: 8 }}>{tierResult.next}</p>
          )}
          {tierResult.hint && (
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)', marginTop: 8 }}>{tierResult.hint}</p>
          )}
        </Modal>
      )}
    </div>
  );
}
