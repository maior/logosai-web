'use client';

/**
 * /admin → Harness 섹션 — 에이전트 실행 가드레일 (Track J → H3, 2026-08-03).
 *
 * 하네스란 모든 에이전트의 `process()` 에 걸리는 세 상한이다: 실행 타임아웃,
 * 실행당 LLM 호출 수, 실행당 토큰. 정본은 `logosai/logosai/observability.py`,
 * 배선은 `agent.py` 의 `observe_process`. 초과하면 매달리지 않고 graceful
 * `AgentResponse.error` 로 끊는다.
 *
 * ── 이 화면이 왜 생겼나 ──────────────────────────────────────
 *
 * 값이 전부 `os.getenv` + 코드 속성(`_harness`)에서 나와서, **밖에서는 알 방법이
 * 없었다.** 관련 env 4개는 지금 전부 미설정이라 전원이 기본값(120초 / 25회 /
 * 200,000토큰)으로 도는데 그 사실조차 어디에도 표시되지 않았다. 가드레일은
 * 있는지 없는지 모르면 없는 것과 같다.
 *
 * ── 왜 이제 편집이 붙었나 (Track H3) ────────────────────────
 *
 * 성격이 전혀 다른 121개가 **하나의 전역 한도**를 공유한다. 30일 실측에서
 * 한도에 근접한 상위 4개가 전부 데스크톱·문서 계열이다(desktop_agent 101.8초 =
 * 한도의 84.8%). PowerPoint 를 몰고 Word 를 만드는 일은 결함이 아니라
 * **본성상 느리다.** 반면 calculator 는 1초에 끝나면서 같은 120초를 받는다.
 * 이 화면은 그 특정 에이전트에게만 여유를 주기 위한 것이다.
 *
 * ── 읽기와 쓰기가 다른 서비스로 가는 이유 ───────────────────
 *
 * 읽기(`GET /api/harness/overrides`)는 **read 등급**이라 루프백이면 통과하므로
 * ACP(:8888)를 직접 읽는다. 쓰기(PUT/DELETE)는 **파괴 등급**이라 유효한 토큰이
 * 필요한데, 그 토큰을 브라우저에 두는 순간 XSS 하나로 가드레일을 여는 열쇠가
 * 유출된다 — 전 출처 CORS 로 실제 사고를 겪은 바로 다음 날이다. 그래서 쓰기는
 * **logos_api(:8090)** 가 인증해 ACP 로 넘긴다(이 저장소의 원래 규약이기도 하다).
 * `updated_by` 도 본문에 넣지 않는다 — 브라우저가 자기 신원을 주장하면 감사
 * 추적이 아니라 자기 신고다. logos_api 가 인증된 사용자로 채운다.
 *
 * 전역 노브는 여전히 env 라 조회 전용이다 — 편집이 붙은 것은 **에이전트별 재정의**뿐이다.
 *
 * ── 이 화면의 가장 중요한 설계 제약 ─────────────────────────
 *
 * **한도는 걸리라고 있다.** 올리기가 클릭 한 번이 되면 "왜 느려졌나" 대신
 * "한도를 올리자"가 먼저 나온다. 그게 가드레일이 죽는 방식이다. 그래서
 * **조사하는 쪽이 올리는 쪽보다 싸도록** 화면을 짠다:
 *
 *   · 입력칸보다 **실측 지속시간이 먼저** 온다 (표의 행에도, 다이얼로그 맨 위에도).
 *   · 사유는 제출 전에 막는다 — 서버 400(`reason_required`)을 기다리지 않는다.
 *   · 경계(최대 600초)를 입력칸 옆에 적는다 — 천장이 사고가 아니라 의도임을 읽히게.
 *   · 권고값은 감이 아니라 **실측 최대 × 1.5** 로 제시한다.
 *   · 완화(raise)에만 경고를 붙인다. 전부에 붙이면 아무도 안 읽는다.
 *   · `code_pinned` 면 편집을 **열지 않는다** — 아무 일도 안 할 편집을 내주면
 *     운영자는 자기 변경이 먹은 줄 안다.
 *   · 하네스 **끄기는 UI 에 없다.** 빠진 기능이 아니라 결정이다 (하한 1, API 불가).
 *
 * 설계 규칙 (app/admin/tokens.css 규약):
 *   · 색은 상태에만. 정상까지 색칠하면 어긋난 곳이 묻힌다.
 *   · 색 단독으로 정보를 전달하지 않는다 — 언제나 라벨을 동반한다.
 *   · 모름 ≠ 0 ≠ 제한 없음. 셋을 절대 같은 모양으로 그리지 않는다.
 *   · 판정은 `utils/harnessConfig.mjs` + `utils/harnessOverrides.mjs`
 *     (node 테스트로 고정). 여기선 렌더링과 배선만 한다.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  normalizeHarness, assessHarnessRisk, harnessHeadline,
} from '@/utils/harnessConfig.mjs';
import {
  FIELDS,
  normalizeOverrides, mergeAgentRows, visibleAgentRows,
  formatBoundHint, formatUpdatedAt,
  validateDraft, validateReason,
  buildSaveRequest, buildClearRequest, READ_PATH,
  diffOverride, raiseFlags, draftFromRow,
  codePinnedVerdict, recommendTimeout, describeServerError,
  pickAgentFromLocation,
} from '@/utils/harnessOverrides.mjs';
import { getHeaders } from '@/utils/api';
import { authHeaders } from '@/utils/authHeaders.mjs';

// 읽기 원천은 ACP·Pulse 직접(read 등급). 쓰기는 logos_api 경유 — 위 주석 참조.
const ACP_URL = process.env.NEXT_PUBLIC_ACP_URL || 'http://localhost:8888';
const PULSE_API = process.env.NEXT_PUBLIC_PULSE_API || 'http://localhost:8095';
/** 쓰기 전용 — 브라우저는 ACP 파괴 등급 토큰을 들지 않는다. */
const LOGOS_API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8090';

// ── 타입 (판정은 .mjs, 여기선 표시에 필요한 형태만) ──
interface SourceState { status: string; data: unknown; error: string | null }

interface Knob {
  id: string; label: string; help: string; env: string;
  raw: string | null; set: boolean; value: number | boolean | null;
  applied: boolean; source: string; sourceText: string; valueText: string;
}
interface CodeOverride {
  id: string; agentId: string; kind: string; kindLabel: string;
  declared: string | null; enabled: boolean; summary: string;
}
interface Finding { id: string; severity: string; title: string; detail: string }
interface HarnessSnapshot {
  known: boolean; loading: boolean; error: string | null;
  process: string | null; mutable: boolean;
  change: { restart_required?: boolean; envs?: string[]; hint?: string } | null;
  enabled: boolean | null;
  knobs: Knob[]; overrides: CodeOverride[];
  overrideCount: number; optOutCount: number; agentsTotal: number | null;
}

/** 저장소 재정의 행 — tracks.md §3 의 행(row) 모양과 1:1. */
interface OverrideRow {
  agentId: string;
  timeoutS: number | null; maxLlmCalls: number | null; maxTokens: number | null;
  reason: string; updatedBy: string | null; updatedAt: string | null;
  codePinned: boolean;
}
type Bounds = Record<string, { min: number; max: number }>;
interface OverrideView {
  known: boolean; loading: boolean; error: string | null;
  rows: OverrideRow[]; bounds: Bounds; byAgent: Record<string, OverrideRow>;
}
interface AtRisk {
  agent_id: string; runs: number; max_ms: number; avg_ms: number; pct_of_limit: number;
}
interface AgentRow {
  agentId: string; hasOverride: boolean; override: OverrideRow | null;
  codePinned: boolean; conflict: boolean; editable: boolean;
  /** 에이전트가 사라졌는데 재정의만 남았나. 명부를 모르면 언제나 false. */
  orphan: boolean;
  /** 지금 주목 대상인가 (재정의 있음 · 한도 근접 · 코드 고정). */
  notable: boolean;
  stat: { runs: number | null; maxMs: number; avgMs: number | null; pctOfLimit: number | null } | null;
  durationText: string | null; summary: string;
}
type Draft = Record<string, string>;
interface FieldError { error: string; message: string }
interface DraftVerdict {
  ok: boolean;
  errors: Record<string, FieldError>;
  reasonError: string | null; reasonMessage: string | null;
  reasonQuality: string | null; reasonHint: string | null;
  formError: string | null; formMessage: string | null;
  body: Record<string, unknown> | null;
}
interface Change {
  field: string; label: string; from: number | null; to: number | null;
  fromText: string; toText: string; direction: string; directionLabel: string;
}
interface FieldMeta { id: string; label: string; unit: string; integer: boolean; help: string }
interface Request { method: string; path: string; body: unknown }

const BADGE: Record<string, string> = {
  crit: 'is-crit', warn: 'is-warn', info: 'is-info', good: 'is-mute',
};
const SEV_LABEL: Record<string, string> = {
  crit: '위험', warn: '주의', info: '참고', good: '정상',
};
const GRID = 'minmax(150px,1.1fr) minmax(190px,1.5fr) minmax(190px,1.5fr) auto';

const btn: React.CSSProperties = {
  fontSize: 'var(--a-t-body)', fontWeight: 600, padding: '5px 12px',
  borderRadius: 'var(--a-radius-sm)', border: '1px solid var(--a-line)',
  background: 'var(--a-raised)', color: 'var(--a-ink)', cursor: 'pointer',
};
const field: React.CSSProperties = {
  width: '100%', fontSize: 'var(--a-t-base)', padding: '6px 8px',
  borderRadius: 'var(--a-radius-sm)', border: '1px solid var(--a-line)',
  background: 'var(--a-surface)', color: 'var(--a-ink)',
  fontVariantNumeric: 'tabular-nums',
};

/** 노브 한 줄. 값 · 출처 · 적용 여부를 한 번에 읽히게 둔다. */
function KnobRow({ knob }: { knob: Knob }) {
  // '제한 없음' 은 큰 숫자가 아니라 **상한의 부재**다 — 회색으로 빼지 않고 경고색.
  const unlimited = knob.id !== 'enabled' && knob.valueText === '제한 없음';
  const off = knob.id === 'enabled' && knob.value === false;
  const tone = off || unlimited ? 'var(--a-crit-ink)' : 'var(--a-ink)';

  return (
    <div
      className="a-row"
      style={{ gridTemplateColumns: 'minmax(140px,1.1fr) minmax(120px,.8fr) minmax(180px,1.4fr) auto' }}
    >
      <div>
        <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink)' }}>{knob.label}</p>
        <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>{knob.help}</p>
      </div>

      <p className="a-num" style={{ fontSize: 'var(--a-t-base)', fontWeight: 600, color: tone }}>
        {knob.valueText}
      </p>

      {/* 출처 — "미설정 → 기본값 N" 을 반드시 말한다. 값이 없는 게 아니라 기본값이다. */}
      <p style={{
        fontSize: 'var(--a-t-body)',
        color: knob.source === 'env' ? 'var(--a-ink-dim)' : 'var(--a-ink-mute)',
        fontFamily: knob.source === 'env' ? 'ui-monospace, monospace' : undefined,
      }}>
        {knob.sourceText}
      </p>

      {/* 전역 해제 시 남은 숫자가 '걸리는 값'으로 오독되지 않게 못박는다 */}
      {knob.applied
        ? <span className="a-badge is-mute">적용</span>
        : <span className="a-badge is-warn">미적용</span>}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// 편집 다이얼로그
//   순서가 곧 설계다: 실측 → 권고 → 입력 → 사유 → 차이 → 저장.
//   입력칸이 맨 위에 오면 운영자는 실측을 보지 않고 숫자부터 짓는다.
// ══════════════════════════════════════════════════════════════

function EditDialog({
  row, bounds, onClose, onSave, busy, notice,
}: {
  row: AgentRow; bounds: Bounds; onClose: () => void;
  onSave: (body: Record<string, unknown>) => void; busy: boolean;
  notice: { tone: string; text: string } | null;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftFromRow(row.override) as Draft);
  const verdict = validateDraft(draft, bounds) as DraftVerdict;
  const diff = diffOverride(row.override, draft) as
    { changes: Change[]; reasonChanged: boolean; dirty: boolean };
  const flags = raiseFlags(diff.changes) as { field: string; message: string }[];
  const rec = row.stat
    ? recommendTimeout({
        agent_id: row.agentId, runs: row.stat.runs,
        max_ms: row.stat.maxMs, avg_ms: row.stat.avgMs, pct_of_limit: row.stat.pctOfLimit,
      }, bounds) as { value: number; basis: string } | null
    : null;
  const reasonState = validateReason(draft.reason) as
    { ok: boolean; quality?: string; hint?: string; message?: string };
  const blocked = !verdict.ok || !diff.dirty || busy;

  const set = (k: string, v: string) => setDraft((d) => ({ ...d, [k]: v }));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${row.agentId} 하네스 재정의`}
      data-testid="harness-edit-dialog"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(2,6,23,.78)',
        display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
        padding: 'var(--a-s6)', overflowY: 'auto',
      }}
    >
      <div className="a-card" style={{ width: 'min(620px,100%)', display: 'grid', gap: 'var(--a-s4)' }}>
        <div>
          <p className="a-label" style={{ marginBottom: 'var(--a-s1)' }}>하네스 재정의</p>
          <p style={{ fontSize: 'var(--a-t-lg)', fontWeight: 650, color: 'var(--a-ink)' }}>{row.agentId}</p>
        </div>

        {/* ── ① 실측이 먼저 온다. 숫자를 짓기 전에 추세를 본다 ── */}
        <div style={{ background: 'var(--a-raised)', padding: 'var(--a-s3)', borderRadius: 'var(--a-radius-sm)' }}>
          <p className="a-label" style={{ marginBottom: 'var(--a-s1)' }}>최근 30일 실측</p>
          {row.durationText ? (
            <p className="a-num" style={{ fontSize: 'var(--a-t-base)', color: 'var(--a-ink)' }}>
              {row.durationText}
            </p>
          ) : (
            // 모름 ≠ 0. 실측이 없으면 없다고 말한다 — "빠르다"가 아니다.
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-mute)' }}>
              이 기간 관측이 없다 — 느린지 빠른지 알 수 없다. 한도를 바꿀 근거가 아직 없다.
            </p>
          )}
          {rec && (
            <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-dim)', marginTop: 'var(--a-s2)' }}>
              권고 타임아웃 <strong style={{ color: 'var(--a-ink)' }}>{rec.value}초</strong> — {rec.basis}{' '}
              <button
                type="button"
                onClick={() => set('timeout_s', String(rec.value))}
                style={{ ...btn, padding: '2px 8px', fontSize: 'var(--a-t-micro)', marginLeft: 4 }}
              >
                이 값 넣기
              </button>
            </p>
          )}
        </div>

        {/* ── ② 입력 — 경계를 옆에 적는다 ── */}
        <div style={{ display: 'grid', gap: 'var(--a-s3)' }}>
          {(FIELDS as FieldMeta[]).map((f) => {
            const err = verdict.errors[f.id];
            return (
              <div key={f.id} style={{ display: 'grid', gap: 4 }}>
                <label htmlFor={`hv-${f.id}`} style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink)' }}>
                  {f.label}
                  <span style={{ color: 'var(--a-ink-mute)' }}> · {f.help}</span>
                </label>
                <div style={{ display: 'flex', gap: 'var(--a-s2)', alignItems: 'center' }}>
                  <input
                    id={`hv-${f.id}`}
                    value={draft[f.id] ?? ''}
                    onChange={(e) => set(f.id, e.target.value)}
                    placeholder="비우면 전역값을 따름"
                    inputMode="decimal"
                    aria-invalid={!!err}
                    style={{ ...field, borderColor: err ? 'var(--a-crit-mark)' : 'var(--a-line)' }}
                  />
                  {/* 천장을 입력칸 옆에 적는다 — 저장 실패로 알게 되면 "왜 막혔지"가 된다 */}
                  <span className="a-num" style={{
                    fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', whiteSpace: 'nowrap',
                  }}>
                    {formatBoundHint(f.id, bounds)}
                  </span>
                </div>
                {err && (
                  <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-crit-ink)' }}>{err.message}</p>
                )}
              </div>
            );
          })}
          {verdict.formMessage && (
            <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)' }}>{verdict.formMessage}</p>
          )}
        </div>

        {/* ── ③ 사유 — 서버 400 을 기다리지 않는다 ── */}
        <div style={{ display: 'grid', gap: 4 }}>
          <label htmlFor="hv-reason" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink)' }}>
            사유 <span style={{ color: 'var(--a-crit-ink)' }}>필수</span>
            <span style={{ color: 'var(--a-ink-mute)' }}> · 몇 달 뒤 “왜 이 값인가”에 답할 문장</span>
          </label>
          <textarea
            id="hv-reason"
            value={draft.reason ?? ''}
            onChange={(e) => set('reason', e.target.value)}
            rows={2}
            placeholder="예) PowerPoint 구동이 본성상 90초+ — 실측 최대 101.8초"
            aria-invalid={!!verdict.reasonError}
            style={{
              ...field, resize: 'vertical',
              borderColor: verdict.reasonError ? 'var(--a-crit-mark)' : 'var(--a-line)',
            }}
          />
          {verdict.reasonError && (
            <p data-testid="reason-error" style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-crit-ink)' }}>
              {verdict.reasonMessage}
            </p>
          )}
          {!verdict.reasonError && reasonState.quality === 'thin' && (
            <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-warn-ink)' }}>{reasonState.hint}</p>
          )}
        </div>

        {/* ── ④ 무엇이 바뀌는가 · 그중 무엇이 완화인가 ── */}
        {diff.changes.length > 0 && (
          <div style={{ display: 'grid', gap: 'var(--a-s1)' }}>
            <p className="a-label">적용될 변경</p>
            {diff.changes.map((c) => (
              <p key={c.field} className="a-num" style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>
                <span className={`a-badge ${c.direction === 'raise' ? 'is-warn' : 'is-mute'}`}>
                  {c.directionLabel}
                </span>{' '}
                {c.label} {c.fromText} → <strong style={{ color: 'var(--a-ink)' }}>{c.toText}</strong>
              </p>
            ))}
          </div>
        )}
        {flags.map((fl) => (
          <p key={fl.field} style={{
            fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)',
            background: 'color-mix(in srgb, var(--a-warn-mark) 12%, transparent)',
            padding: 'var(--a-s2) var(--a-s3)', borderRadius: 'var(--a-radius-sm)',
          }}>
            {fl.message}
          </p>
        ))}

        {/* ── ⑤ 어디로 가는 변경인가 — 감사 경로를 숨기지 않는다 ── */}
        <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>
          이 변경은 <strong>logos_api(:8090)</strong> 를 거쳐 ACP 에 적용되고, 누가 언제
          무엇을 왜 바꿨는지 감사 기록에 남는다. 브라우저는 ACP 토큰을 들지 않는다 —
          파괴 등급 열쇠를 화면에 두지 않기 위해서다.
        </p>

        {/* 저장 실패는 **다이얼로그 안에서** 말한다. 실패해도 입력을 잃지 않으려고
            다이얼로그를 닫지 않는데, 그러면 뒤쪽 배너는 오버레이에 가려 보이지 않는다
            (실제로 브라우저에서 이 상태를 만들어 보고 발견했다 — 404 가 조용히 삼켜졌다). */}
        {notice && (
          <p
            data-testid="harness-dialog-notice"
            style={{
              fontSize: 'var(--a-t-body)',
              color: notice.tone === 'good' ? 'var(--a-good-ink)' : 'var(--a-crit-ink)',
              background: notice.tone === 'good'
                ? 'color-mix(in srgb, var(--a-good-mark) 12%, transparent)'
                : 'color-mix(in srgb, var(--a-crit-mark) 12%, transparent)',
              padding: 'var(--a-s2) var(--a-s3)', borderRadius: 'var(--a-radius-sm)',
            }}
          >
            {notice.text}
          </p>
        )}

        <div style={{ display: 'flex', gap: 'var(--a-s2)', justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose} style={btn} disabled={busy}>취소</button>
          <button
            type="button"
            data-testid="harness-save"
            disabled={blocked}
            onClick={() => verdict.body && onSave(verdict.body)}
            style={{
              ...btn,
              opacity: blocked ? .45 : 1,
              cursor: blocked ? 'not-allowed' : 'pointer',
              borderColor: 'var(--a-info-mark)', color: 'var(--a-info-ink)',
            }}
          >
            {busy ? '저장 중…' : '재정의 저장'}
          </button>
        </div>
        <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>
          하네스를 <strong>끄는</strong> 선택지는 여기 없다. 하한이 1이라 0(=제한 해제)을
          넣을 수 없고, 해제는 API 로도 불가하다 — 코드/env 결정으로 남긴다.
          빠진 기능이 아니라 설계다.
        </p>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════

export default function HarnessView({ source, actorEmail, allAgentIds }: {
  source: SourceState; actorEmail?: string;
  /** 라이브 에이전트 명부. **null/미지정 = '모름'** — 고아 판정을 하지 않는다. */
  allAgentIds?: string[] | null;
}) {
  const view = normalizeHarness(source) as HarnessSnapshot;
  const findings = assessHarnessRisk(view) as Finding[];
  const lead = findings[0];
  const headline = harnessHeadline(view);

  // ── 재정의 저장소 + 실측 ──
  const [ovSrc, setOvSrc] = useState<SourceState>({ status: 'loading', data: null, error: null });
  const [atRisk, setAtRisk] = useState<AtRisk[] | null>(null);
  const [editing, setEditing] = useState<AgentRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: string; text: string } | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const loadOverrides = useCallback(async () => {
    try {
      const r = await fetch(`${ACP_URL}${READ_PATH}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) { setOvSrc({ status: 'unavailable', data: null, error: `HTTP ${r.status}` }); return; }
      setOvSrc({ status: 'ok', data: await r.json(), error: null });
    } catch (e) {
      // 조용히 빈 배열을 넣으면 "재정의 0건"으로 읽힌다 — 못 읽은 것과 없는 것은 다르다.
      setOvSrc({ status: 'unavailable', data: null, error: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  useEffect(() => {
    loadOverrides();
    (async () => {
      try {
        const r = await fetch(`${PULSE_API}/api/v1/harness/summary?period=30d`,
          { signal: AbortSignal.timeout(15000) });
        if (!r.ok) return;
        const d = await r.json();
        setAtRisk(Array.isArray(d?.at_risk) ? d.at_risk : []);
      } catch { setAtRisk(null); }
    })();
  }, [loadOverrides]);

  const ov = normalizeOverrides(ovSrc) as OverrideView;
  // 코드 `_harness` 목록(/api/harness)을 code_pinned 의 두 번째 원천으로 쓴다.
  // 저장소가 그 사실을 빠뜨려도 화면은 "적용 안 됨"을 말할 수 있어야 한다.
  const codePinnedIds = useMemo(() => view.overrides.map((o) => o.agentId), [view.overrides]);
  const rows = useMemo(
    () => mergeAgentRows({
      overrides: ov.rows, atRisk: atRisk || [], codePinnedIds,
      allAgentIds: allAgentIds ?? null,
    }) as AgentRow[],
    [ov.rows, atRisk, codePinnedIds, allAgentIds],
  );

  // 결함 ① 을 고치며 행이 8→101 이 됐다. 그대로 뿌리면 손봐야 할 8개가 묻힌다 —
  // 결함을 반대 방향으로 옮기는 것뿐이다. 기본은 좁게, 나머지는 이름으로 찾는다.
  const [agentQuery, setAgentQuery] = useState('');
  const [showAllAgents, setShowAllAgents] = useState(false);
  const visible = useMemo(
    () => visibleAgentRows(rows, { query: agentQuery, showAll: showAllAgents }) as
      { rows: AgentRow[]; hiddenCount: number; mode: string },
    [rows, agentQuery, showAllAgents],
  );

  // ── 딥링크 (tracks.md §3-b): #harness?agent=<id> → 그 행 강조·스크롤 ──
  // 모르는 id 는 **오류가 아니다** — 섹션만 열린다.
  useEffect(() => {
    const pick = () => setHighlight(
      pickAgentFromLocation(window.location.hash, window.location.search) as string | null,
    );
    pick();
    window.addEventListener('hashchange', pick);
    return () => window.removeEventListener('hashchange', pick);
  }, []);
  useEffect(() => {
    if (!highlight) return;
    const el = rowRefs.current[highlight];
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlight, rows]);

  const send = useCallback(async (req: Request | null) => {
    if (!req) return;
    setBusy(true);
    setResult(null);
    try {
      // 쓰기는 logos_api 가 인증해 ACP 로 넘긴다 (브라우저는 토큰을 들지 않는다).
      //
      // ⚠️ `getHeaders()` 만으로는 부족하다 (2026-08-03). 그것이 읽는
      // `localStorage.logos_email` 은 **`/` 를 거쳐야만** 채워지는데(app/page.tsx),
      // `/admin` 으로 바로 들어온 관리자에겐 그 값이 없다 → X-User-Email 없이
      // 요청 → 정당한 관리자가 403. 고치려던 바로 그 증상을 재생산한다.
      // next-auth 세션 이메일을 같은 헬퍼로 덧씌운다 (새 인증 경로 아님).
      const r = await fetch(`${LOGOS_API}${req.path}`, {
        method: req.method,
        headers: {
          'Content-Type': 'application/json',
          ...getHeaders(),
          ...authHeaders(null, actorEmail || null),
        },
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(15000),
      });
      let payload: Record<string, unknown> = {};
      try { payload = await r.json(); } catch { /* 본문 없음 */ }
      if (!r.ok || payload?.ok === false) {
        setResult({ tone: 'crit', text: describeServerError({ ...payload, status: r.status }) as string });
      } else {
        setResult({
          tone: 'good',
          text: req.method === 'DELETE'
            ? '재정의를 해제했습니다 — 이 에이전트는 전역값으로 돌아갑니다 (재기동 불필요).'
            : '재정의를 저장했습니다 — 다음 실행부터 적용됩니다 (재기동 불필요).',
        });
        setEditing(null);
      }
    } catch (e) {
      setResult({ tone: 'crit', text: `요청 실패 — ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
      loadOverrides();
    }
  }, [loadOverrides]);

  const clearOverride = useCallback((row: AgentRow) => {
    // 해제도 사유를 남긴다 — 왜 풀었는지가 왜 걸었는지만큼 중요하다.
    const reason = window.prompt(
      `${row.agentId} 의 재정의를 해제합니다.\n왜 해제합니까? (필수 — 감사 기록에 남습니다)`,
      '',
    );
    if (reason === null) return;
    const req = buildClearRequest(row.agentId, reason) as Request | null;
    if (!req) { setResult({ tone: 'crit', text: '사유가 비어 있어 해제하지 않았습니다.' }); return; }
    send(req);
  }, [send]);

  return (
    <div id="harness" style={{ display: 'grid', gap: 'var(--a-s4)' }}>

      {/* ── 헤드라인: 지금 무엇이 걸려 있나 ── */}
      <section className="a-card" style={{ display: 'grid', gap: 'var(--a-s2)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--a-s2)', flexWrap: 'wrap' }}>
          <p className="a-label" style={{ margin: 0 }}>실행 가드레일 · {view.process || 'ACP'}</p>
          <span className={`a-badge ${BADGE[lead?.severity] || 'is-mute'}`}>
            {SEV_LABEL[lead?.severity] || '—'}
          </span>
          {view.known && !view.mutable && (
            <span className="a-badge is-mute">전역값 조회 전용</span>
          )}
        </div>
        <p className={`a-hero ${view.known ? '' : 'is-unknown'}`} style={{ fontSize: 'var(--a-t-lg)' }}>
          {headline}
        </p>
        {lead && (
          <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>
            <strong style={{ color: 'var(--a-ink)' }}>{lead.title}</strong> — {lead.detail}
          </p>
        )}
        {view.known && (
          <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>
            이 값은 <strong>ACP 프로세스</strong>에서 도는 에이전트에만 적용된다
            {view.agentsTotal !== null && ` (현재 ${view.agentsTotal}개)`}.
            다른 프로세스의 에이전트는 그쪽 환경변수를 따른다.
          </p>
        )}
      </section>

      {/* ── 원천을 못 읽었을 때: 0 도 '이상 없음' 도 아니다 ── */}
      {!view.known && (
        <section className="a-card" style={{ borderColor: 'var(--a-warn-mark)' }}>
          <p className="a-label" style={{ marginBottom: 'var(--a-s2)' }}>판정 원천을 읽을 수 없음</p>
          <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>
            {view.loading
              ? 'ACP(:8888) 응답을 기다리는 중이다.'
              : `ACP(:8888) /api/harness 를 읽지 못했다${view.error ? ` — ${view.error}` : ''}.`}
            {' '}가드레일이 없다는 뜻이 <strong>아니다</strong> — 무엇이 걸려 있는지 모르는 것이다.
          </p>
        </section>
      )}

      {/* ── 전역 실효값 ── */}
      {view.known && (
        <section className="a-card">
          <p className="a-label" style={{ marginBottom: 'var(--a-s3)' }}>
            전역 실효값 — 재정의가 없는 모든 에이전트에 걸리는 값
          </p>
          <div
            className="a-row"
            style={{
              gridTemplateColumns: 'minmax(140px,1.1fr) minmax(120px,.8fr) minmax(180px,1.4fr) auto',
              paddingBottom: 'var(--a-s2)',
            }}
          >
            <span className="a-label">항목</span>
            <span className="a-label">실효값</span>
            <span className="a-label">출처</span>
            <span className="a-label">상태</span>
          </div>
          {view.knobs.map((k) => <KnobRow key={k.id} knob={k} />)}
        </section>
      )}

      {/* ── 위험 판정 (헤드라인에 쓴 1건 외에 더 있을 때만) ── */}
      {view.known && findings.length > 1 && (
        <section className="a-card">
          <p className="a-label" style={{ marginBottom: 'var(--a-s3)' }}>
            이 설정이 폭주를 막는가
          </p>
          <div style={{ display: 'grid', gap: 'var(--a-s2)' }}>
            {findings.map((f) => (
              <div key={f.id} style={{ display: 'flex', gap: 'var(--a-s3)', alignItems: 'baseline' }}>
                <span className={`a-badge ${BADGE[f.severity] || 'is-mute'}`} style={{ flexShrink: 0 }}>
                  {SEV_LABEL[f.severity] || f.severity}
                </span>
                <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>
                  <strong style={{ color: 'var(--a-ink)' }}>{f.title}</strong> — {f.detail}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ══ 에이전트별 재정의 — 이 화면의 본론 ══ */}
      <section className="a-card" data-testid="harness-overrides">
        <p className="a-label" style={{ marginBottom: 'var(--a-s2)' }}>
          에이전트별 재정의 — 전역값이 맞지 않는 에이전트에게만 여유를 준다
        </p>
        <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginBottom: 'var(--a-s3)' }}>
          한도는 걸리라고 있다. 올리기 전에 <strong>왜 느려졌는지</strong> 먼저 본다 —
          그래서 행마다 실측 지속시간이 먼저 온다. 상한(타임아웃 최대 600초)은 사고가
          아니라 의도고, 하네스를 <strong>끄는 선택지는 없다</strong>.
        </p>

        {result && (
          <p
            data-testid="harness-result"
            style={{
              fontSize: 'var(--a-t-body)', marginBottom: 'var(--a-s3)',
              color: result.tone === 'good' ? 'var(--a-good-ink)' : 'var(--a-crit-ink)',
              background: result.tone === 'good'
                ? 'color-mix(in srgb, var(--a-good-mark) 12%, transparent)'
                : 'color-mix(in srgb, var(--a-crit-mark) 12%, transparent)',
              padding: 'var(--a-s2) var(--a-s3)', borderRadius: 'var(--a-radius-sm)',
            }}
          >
            {result.text}
          </p>
        )}

        {/* 저장소를 못 읽으면 "재정의 0건"이 아니라 "모름"이다 */}
        {!ov.known && (
          <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-warn-ink)', marginBottom: 'var(--a-s3)' }}>
            {ov.loading
              ? '재정의 저장소를 읽는 중이다.'
              : `재정의 저장소(ACP /api/harness/overrides)를 읽지 못했다 — ${ov.error}. `
                + '재정의가 없다는 뜻이 아니라 모른다는 뜻이다. 아래 표는 실측만으로 그린 것이다.'}
          </p>
        )}

        {/* 이름으로 찾아 들어가는 문. 이게 없으면 주목 대상이 아닌 에이전트에는
            **미리** 한도를 줄 수 없다 — 느려진 뒤에야 손댈 수 있게 된다. */}
        <div style={{ display: 'flex', gap: 'var(--a-s2)', alignItems: 'center',
                      marginBottom: 'var(--a-s3)', flexWrap: 'wrap' }}>
          <input
            value={agentQuery}
            onChange={(e) => setAgentQuery(e.target.value)}
            placeholder="에이전트 이름으로 찾기"
            aria-label="에이전트 이름으로 찾기"
            style={{ ...field, width: 'auto', minWidth: 220, flex: '0 1 320px' }}
          />
          {visible.hiddenCount > 0 && !agentQuery && (
            <button type="button" style={btn} onClick={() => setShowAllAgents((v) => !v)}>
              {showAllAgents ? '주목 대상만' : `전체 보기 (+${visible.hiddenCount})`}
            </button>
          )}
          {/* 접힌 개수를 말하지 않으면 "여기 있는 게 전부"로 읽힌다. */}
          <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>
            {agentQuery
              ? `${visible.rows.length}개 일치`
              : showAllAgents
                ? `전체 ${visible.rows.length}개`
                : `주목 ${visible.rows.length}개${visible.hiddenCount ? ` · ${visible.hiddenCount}개 접힘` : ''}`}
          </span>
        </div>

        {visible.rows.length === 0 ? (
          <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>
            {agentQuery
              ? `"${agentQuery}" 와 일치하는 에이전트가 없다.`
              : `재정의도, 한도에 근접한 에이전트도 없다${
                  view.agentsTotal !== null ? ` — ${view.agentsTotal}개 전원이 전역값으로 충분하다` : ''}.`}
          </p>
        ) : (
          <div style={{ display: 'grid', gap: 'var(--a-s1)' }}>
            <div className="a-row" style={{ gridTemplateColumns: GRID }}>
              <span className="a-label">에이전트</span>
              <span className="a-label">최근 30일 실측</span>
              <span className="a-label">현재 재정의</span>
              <span className="a-label">조치</span>
            </div>
            {visible.rows.map((r) => {
              const pin = codePinnedVerdict(
                r.override ? { ...r.override, codePinned: r.codePinned } : { codePinned: r.codePinned, agentId: r.agentId },
              ) as { pinned: boolean; badge: string | null; title: string | null; detail: string | null };
              return (
                <div
                  key={r.agentId}
                  ref={(el) => { rowRefs.current[r.agentId] = el; }}
                  className="a-row"
                  data-agent={r.agentId}
                  style={{
                    gridTemplateColumns: GRID,
                    background: highlight === r.agentId ? 'var(--a-raised)' : undefined,
                    boxShadow: highlight === r.agentId ? 'inset 0 0 0 1px var(--a-info-mark)' : undefined,
                  }}
                >
                  <div>
                    <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink)' }}>{r.agentId}</p>
                    {r.conflict && <span className="a-badge is-crit">재정의 무시됨</span>}
                    {/* 에이전트는 사라졌는데 재정의만 남은 잔재. 말해주지 않으면
                        운영자는 그 한도가 아직 걸려 있다고 믿는다. 해제만 가능하다. */}
                    {r.orphan && (
                      <>
                        <span className="a-badge is-warn">에이전트 없음</span>
                        <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-warn-ink)', marginTop: 2 }}>
                          이 에이전트는 더 이상 등록돼 있지 않다 — 재정의만 남았다. 해제 권장.
                        </p>
                      </>
                    )}
                    {r.codePinned && !r.conflict && <span className="a-badge is-warn">코드 고정</span>}
                  </div>

                  {/* 실측이 입력보다 먼저 — 모름은 모름으로 남긴다 */}
                  <p className="a-num" style={{
                    fontSize: 'var(--a-t-body)',
                    color: r.durationText ? 'var(--a-ink-dim)' : 'var(--a-ink-mute)',
                  }}>
                    {r.durationText || '관측 없음 — 근거 없음'}
                  </p>

                  <p style={{
                    fontSize: 'var(--a-t-body)',
                    color: r.hasOverride ? 'var(--a-ink-dim)' : 'var(--a-ink-mute)',
                  }}>
                    {r.summary}
                    {r.hasOverride && r.override?.reason && (
                      <>
                        <br />
                        <span style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>
                          “{r.override.reason}” · {r.override.updatedBy || '?'} ·{' '}
                          {formatUpdatedAt(r.override.updatedAt)}
                        </span>
                      </>
                    )}
                  </p>

                  <div style={{ display: 'flex', gap: 'var(--a-s2)', justifyContent: 'flex-end' }}>
                    {pin.pinned ? (
                      // 아무 일도 하지 않을 편집을 내주지 않는다. 대신 왜인지 말한다.
                      <span
                        title={pin.detail || ''}
                        style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-warn-ink)', maxWidth: 240 }}
                      >
                        코드에 <code>_harness</code> 가 박혀 있어 재정의가 적용되지 않는다 — 편집 불가
                      </span>
                    ) : (
                      <>
                        <button
                          type="button" style={btn}
                          onClick={() => { setResult(null); setEditing(r); }}
                        >
                          {r.hasOverride ? '수정' : '재정의'}
                        </button>
                        {r.hasOverride && (
                          <button
                            type="button"
                            style={{ ...btn, color: 'var(--a-crit-ink)', borderColor: 'var(--a-crit-mark)' }}
                            onClick={() => clearOverride(r)}
                            disabled={busy}
                          >
                            해제
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {highlight && !rows.some((r) => r.agentId === highlight) && (
          // 모르는 id 로 들어와도 오류가 아니다 — 섹션은 열리고, 사실만 말한다.
          <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)', marginTop: 'var(--a-s3)' }}>
            링크가 가리킨 <code>{highlight}</code> 는 이 표에 없다 — 재정의도 없고 한도 근접도 아니다.
          </p>
        )}
      </section>

      {/* ── 코드에 박힌 재정의 (`_harness`) — 저장소 재정의보다 앞선다 ── */}
      {view.known && view.overrideCount > 0 && (
        <section className="a-card">
          <p className="a-label" style={{ marginBottom: 'var(--a-s3)' }}>
            코드 고정 · <code>_harness</code> 속성 — 운영자 재정의보다 <strong>우선</strong>한다
          </p>
          <div style={{ display: 'grid', gap: 'var(--a-s1)' }}>
            {view.overrides.map((o) => (
              <div key={o.id} className="a-row" style={{ gridTemplateColumns: 'minmax(160px,1fr) auto minmax(220px,2fr)' }}>
                <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink)' }}>{o.agentId}</p>
                <span className={`a-badge ${o.enabled ? 'is-info' : 'is-crit'}`}>{o.kindLabel}</span>
                <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)' }}>{o.summary}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── 전역값을 바꾸는 방법 (여전히 env + 재기동) ── */}
      {view.known && !view.mutable && (
        <section className="a-card">
          <p className="a-label" style={{ marginBottom: 'var(--a-s2)' }}>전역값을 바꾸려면</p>
          <p style={{ fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)', marginBottom: 'var(--a-s3)' }}>
            아래 환경변수를 <code>acp_server/.env</code> 에 넣고 ACP 를 재기동한다.
            <strong> 에이전트별 재정의는 재기동이 필요 없다</strong> — 저장소 계층을 둔 실질적 이유가 그것이다.
          </p>
          <pre style={{
            fontSize: 'var(--a-t-body)', color: 'var(--a-ink-dim)',
            background: 'var(--a-raised)', padding: 'var(--a-s3)',
            borderRadius: 'var(--a-radius-sm)', overflowX: 'auto', marginBottom: 'var(--a-s3)',
          }}>
{`# acp_server/.env
LOGOSAI_HARNESS=on            # off 로 두면 아래 상한이 전부 무력화된다
LOGOSAI_HARNESS_TIMEOUT=120   # 초. 0 = 타임아웃 없음
LOGOSAI_HARNESS_MAX_CALLS=25  # 실행당 LLM 호출. 0 = 제한 없음
LOGOSAI_HARNESS_MAX_TOKENS=200000

./acp_server/scripts/stop.sh && ./acp_server/scripts/start.sh`}
          </pre>
          <p style={{ fontSize: 'var(--a-t-micro)', color: 'var(--a-ink-mute)' }}>
            전역값에 변경 버튼을 두지 않은 이유 — 전역 완화는 121개 전체를 한 번에
            느슨하게 만든다. 손볼 곳이 특정 에이전트라면 위의 재정의로 충분하고,
            그쪽은 사유·감사·상한이 붙는다. 하네스를 통째로 끄는 스위치는
            화면에서 닿지 않는 자리에 남긴다.
          </p>
        </section>
      )}

      {editing && (
        <EditDialog
          row={editing}
          bounds={ov.bounds}
          busy={busy}
          notice={result}
          onClose={() => setEditing(null)}
          onSave={(body) => send(buildSaveRequest(editing.agentId, body) as Request | null)}
        />
      )}
    </div>
  );
}
