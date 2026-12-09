/**
 * harnessConfig.mjs — 하네스(에이전트 실행 가드레일) 설정의 순수 판정 (Track J, 2026-08-03).
 *
 * 하네스가 무엇인가 — 모든 에이전트의 `process()` 에 걸리는 세 가지 상한이다.
 * 정본은 `logosai/logosai/observability.py`, 배선은 `agent.py` 의 `observe_process`.
 *
 *   타임아웃      실행이 N초를 넘으면 끊고 graceful error 를 돌려준다
 *   LLM 호출 상한 실행 하나가 부를 수 있는 LLM 호출 수
 *   토큰 상한     실행 하나가 태울 수 있는 토큰
 *
 * 이 파일이 답하는 질문은 **"지금 무엇이 걸려 있나"** 하나다. 값 자체는 ACP 가
 * 라이브러리에 물어서 주고(`GET /api/harness`), 여기서는 그걸 **읽는 방식**만
 * 정한다. env 를 프론트에서 다시 파싱하지 않는다 — 판정이 두 벌이 되는 순간
 * 화면 숫자와 실제로 걸리는 값이 갈린다.
 *
 * 세 가지 함정을 여기서 흡수한다 (전부 observability.py 의 실제 의미):
 *
 *   1. **0 은 "0회"가 아니라 제한 없음.** `resolve_harness_budget` 이 마지막에
 *      `>0 else None` 을 건다. 이걸 "0" 으로 읽으면 가장 위험한 설정이 화면에서
 *      가장 엄격해 보인다 — 정확히 반대로 읽히는 셈이다.
 *   2. **전역 opt-out(`LOGOSAI_HARNESS=off`)이면 남은 숫자는 걸리지 않는다.**
 *      값을 지우지 않고 `applied=false` 로 둔다. 지우면 재기동 후 무엇이
 *      돌아올지 화면이 말할 수 없다.
 *   3. **모름 ≠ 이상 없음.** ACP 를 못 읽으면 "가드가 서 있다"고 하지 않는다.
 *      관측 원천이 죽었을 때 초록으로 칠하는 게 이 저장소가 겪은 최악의 오독이다.
 */

/** 심각도 정렬 순서 — 화면·헤드라인·목록이 모두 이 순서를 따른다. */
export const SEVERITY_ORDER = ['crit', 'warn', 'info', 'good'];

/**
 * "헐겁다"고 짚을 경계값. 상수로 빼는 이유는 테스트가 경계를 고정할 수 있어야
 * 하기 때문이다 — 숫자가 코드 안에 흩어지면 조용히 움직인다.
 * 근거: 타임아웃 10분은 사용자 요청 수명보다 길고, 호출 200회·토큰 100만은
 * 단일 실행이 도달하면 거의 확실히 루프다.
 */
export const RISK_THRESHOLDS = {
  longTimeoutS: 600,
  manyCalls: 200,
  manyTokens: 1000000,
};

/** 노브 표시 정보. 라벨은 "무엇을 막는가"로 읽히게 쓴다. */
export const KNOB_META = {
  enabled: {
    label: '하네스',
    help: '꺼지면 아래 상한이 전부 적용되지 않는다',
  },
  timeout_s: {
    label: '실행 타임아웃',
    help: '이 시간을 넘으면 실행을 끊고 오류를 돌려준다',
  },
  max_llm_calls: {
    label: 'LLM 호출 상한',
    help: '실행 하나가 부를 수 있는 LLM 호출 수',
  },
  max_tokens: {
    label: '토큰 상한',
    help: '실행 하나가 태울 수 있는 토큰',
  },
};

const KIND_LABEL = {
  opt_out: '하네스 미적용',
  timeout: '타임아웃 재정의',
  budget: '예산 재정의',
  'timeout+budget': '타임아웃·예산 재정의',
  unknown: '형식 불명',
};

/** 천 단위 구분 — 로캘에 따라 결과가 흔들리지 않게 직접 넣는다. */
function comma(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 값 → 사람이 읽는 문자열. null·0 은 전부 "제한 없음" (함정 1). */
export function formatKnobValue(id, value) {
  if (id === 'enabled') return value ? '적용 중' : '해제됨';
  const n = num(value);
  if (n === null || n <= 0) return '제한 없음';
  if (id === 'timeout_s') return `${comma(n)}초`;
  if (id === 'max_llm_calls') return `${comma(n)}회`;
  return `${comma(n)} 토큰`;
}

function formatDefault(id, def) {
  if (id === 'enabled') return String(def);
  const n = num(def);
  if (n === null) return String(def);
  return formatKnobValue(id, n);
}

function normalizeKnob(raw) {
  const id = String(raw?.id || '');
  const meta = KNOB_META[id] || { label: id, help: '' };
  const isSet = !!raw?.set;
  const value = raw?.value ?? null;
  return {
    id,
    label: meta.label,
    help: meta.help,
    env: raw?.env || '',
    raw: raw?.raw ?? null,
    set: isSet,
    value,
    default: raw?.default ?? null,
    applied: raw?.applied !== false,
    source: isSet ? 'env' : 'default',
    // ⚠️ 미설정을 "없음"으로 쓰지 않는다 — 무엇이 실제로 걸리는지 말해야 한다.
    sourceText: isSet
      ? `${raw?.env}=${raw?.raw}`
      : `미설정 → 기본값 ${formatDefault(id, raw?.default)}`,
    valueText: formatKnobValue(id, value),
  };
}

function normalizeOverride(raw) {
  const kind = String(raw?.kind || 'unknown');
  const enabled = !!raw?.enabled;
  const timeoutS = num(raw?.timeout_s);
  const maxCalls = num(raw?.max_llm_calls);
  const maxTokens = num(raw?.max_tokens);
  const summary = !enabled
    ? `${KIND_LABEL.opt_out} — 이 에이전트에는 상한이 걸리지 않는다`
    : [
        `타임아웃 ${formatKnobValue('timeout_s', timeoutS)}`,
        `호출 ${formatKnobValue('max_llm_calls', maxCalls)}`,
        `토큰 ${formatKnobValue('max_tokens', maxTokens)}`,
      ].join(' · ');
  return {
    id: String(raw?.agent_id || ''),
    agentId: String(raw?.agent_id || ''),
    kind,
    kindLabel: KIND_LABEL[kind] || KIND_LABEL.unknown,
    declared: raw?.raw ?? null,
    enabled,
    timeoutS,
    maxCalls,
    maxTokens,
    summary,
  };
}

/**
 * ACP `GET /api/harness` 응답 → 화면이 읽는 형태.
 * `source` 는 adminSources.mjs 의 3-상태 계약({status,data,error}).
 */
export function normalizeHarness(source) {
  const status = source?.status || 'unavailable';
  const data = source?.data || null;
  const knobsRaw = Array.isArray(data?.knobs) ? data.knobs : [];
  // 형태만 맞고 내용이 빈 응답에 속지 않는다 — 노브가 없으면 아는 게 없는 것이다.
  if (!knobsRaw.length) {
    return {
      known: false,
      loading: status === 'loading',
      error: status === 'loading' ? null : (source?.error || null),
      process: null,
      mutable: false,
      change: null,
      enabled: null,
      knobs: [],
      overrides: [],
      overrideCount: 0,
      optOutCount: 0,
      agentsTotal: null,
    };
  }

  const knobs = knobsRaw.map(normalizeKnob);
  const overrides = (Array.isArray(data?.agent_overrides) ? data.agent_overrides : [])
    .map(normalizeOverride);
  const enabledKnob = knobs.find((k) => k.id === 'enabled');

  return {
    known: true,
    loading: false,
    error: null,
    process: data?.process || null,
    mutable: !!data?.mutable,
    change: data?.change || null,
    enabled: enabledKnob ? !!enabledKnob.value : null,
    knobs,
    overrides,
    overrideCount: overrides.length,
    optOutCount: overrides.filter((o) => !o.enabled).length,
    agentsTotal: num(data?.agents_total),
  };
}

function knobValue(view, id) {
  const k = view.knobs.find((x) => x.id === id);
  return k ? k.value : null;
}

/**
 * 현재 설정이 폭주 실행을 막을 수 있는가.
 *
 * 규칙을 화면이 아니라 여기서 정하는 이유: 같은 판단을 배지·배너·헤드라인이
 * 각자 하면 세 곳이 서로 다른 말을 하는 날이 온다.
 */
export function assessHarnessRisk(view) {
  const out = [];

  if (!view?.known) {
    out.push({
      id: 'unknown',
      severity: 'warn',
      title: '하네스 설정을 읽을 수 없음',
      detail: view?.loading
        ? 'ACP 응답을 기다리는 중이다.'
        : '무엇이 걸려 있는지 알 수 없다 — "이상 없음"이 아니다.',
    });
    return out;
  }

  if (view.enabled === false) {
    // 스위치가 꺼졌으면 원인은 하나다. 개별 상한 경고를 겹쳐 쏟지 않는다.
    out.push({
      id: 'harness-off',
      severity: 'crit',
      title: '하네스 전면 해제',
      detail: '타임아웃·호출·토큰 상한이 모두 적용되지 않는다. '
        + '매달리거나 폭주하는 실행을 끊을 수단이 없다.',
    });
  } else {
    const timeout = knobValue(view, 'timeout_s');
    const calls = knobValue(view, 'max_llm_calls');
    const tokens = knobValue(view, 'max_tokens');

    if (num(timeout) === null || timeout <= 0) {
      out.push({
        id: 'no-timeout',
        severity: 'crit',
        title: '실행 타임아웃 없음',
        detail: 'process() 가 끝나지 않으면 요청이 영원히 매달린다. '
          + '0 은 "0초"가 아니라 상한 해제다.',
      });
    } else if (timeout > RISK_THRESHOLDS.longTimeoutS) {
      out.push({
        id: 'long-timeout',
        severity: 'info',
        title: `타임아웃 ${formatKnobValue('timeout_s', timeout)}`,
        detail: `${RISK_THRESHOLDS.longTimeoutS}초를 넘는다 — 사용자 요청 수명보다 길다.`,
      });
    }

    if (num(calls) === null) {
      out.push({
        id: 'no-call-cap',
        severity: 'warn',
        title: 'LLM 호출 상한 없음',
        detail: '루프에 빠진 에이전트의 호출 수가 그대로 과금이 된다.',
      });
    } else if (calls > RISK_THRESHOLDS.manyCalls) {
      out.push({
        id: 'loose-call-cap',
        severity: 'info',
        title: `호출 상한 ${formatKnobValue('max_llm_calls', calls)}`,
        detail: `실행 하나가 ${RISK_THRESHOLDS.manyCalls}회를 넘게 부를 수 있다.`,
      });
    }

    if (num(tokens) === null) {
      out.push({
        id: 'no-token-cap',
        severity: 'warn',
        title: '토큰 상한 없음',
        detail: '실행 하나가 태울 토큰에 천장이 없다.',
      });
    } else if (tokens > RISK_THRESHOLDS.manyTokens) {
      out.push({
        id: 'loose-token-cap',
        severity: 'info',
        title: `토큰 상한 ${formatKnobValue('max_tokens', tokens)}`,
        detail: `실행 하나가 ${comma(RISK_THRESHOLDS.manyTokens)} 토큰을 넘길 수 있다.`,
      });
    }
  }

  if (view.optOutCount > 0) {
    const names = view.overrides.filter((o) => !o.enabled).map((o) => o.agentId);
    out.push({
      id: 'agent-opt-out',
      severity: 'warn',
      title: `${view.optOutCount}개 에이전트가 하네스 밖에 있다`,
      detail: `${names.join(', ')} — 전역 설정만 보면 놓치는 구멍이다.`,
    });
  }

  if (!out.length) {
    out.push({
      id: 'all-guarded',
      severity: 'good',
      title: '가드레일이 서 있다',
      detail: '타임아웃·호출·토큰 상한이 모두 걸려 있고 예외 에이전트가 없다.',
    });
  }

  return out.sort(
    (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity),
  );
}

/** 한 줄 요약 — 이 화면을 열자마자 읽는 문장. */
export function harnessHeadline(view) {
  if (!view?.known) {
    return view?.loading
      ? '하네스 설정을 읽는 중'
      : '하네스 설정을 읽을 수 없음 — ACP 응답 없음';
  }
  if (view.enabled === false) {
    return '하네스 해제됨 — 실행 상한이 걸리지 않는다';
  }
  // 토큰만 값 자체에 단위 명사가 붙어 있다("200,000 토큰") — 앞에 라벨을 또
  // 붙이면 "토큰 200,000 토큰"이 된다. 상한이 없을 때만 라벨을 살린다.
  const tokenText = formatKnobValue('max_tokens', knobValue(view, 'max_tokens'));
  const parts = [
    `타임아웃 ${formatKnobValue('timeout_s', knobValue(view, 'timeout_s'))}`,
    `LLM 호출 ${formatKnobValue('max_llm_calls', knobValue(view, 'max_llm_calls'))}`,
    tokenText === '제한 없음' ? '토큰 제한 없음' : tokenText,
  ];
  const tail = view.overrideCount
    ? `에이전트 재정의 ${view.overrideCount}건`
    : '재정의 없음 — 전원 전역값';
  return `${parts.join(' · ')} · ${tail}`;
}
