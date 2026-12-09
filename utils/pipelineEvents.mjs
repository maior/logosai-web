/**
 * ACP 파이프라인 이벤트 판정 로직 (순수 함수).
 *
 * 원천: ACP 서버(:8888) `/api/pipeline/history` · `/api/pipeline/events`(SSE).
 *   이벤트 형태 — { type, data: {...}, timestamp: <epoch seconds, float> }
 *
 * 🎯 이 파일이 지키는 사실 (실측 기반, 추정 아님):
 *   1. **실행 경계는 `data.run_id` 다** (2026-08-03, acp_server 27c0e57).
 *      `session_id`/`chat_session_id` 는 **채팅 세션**이라 여러 턴에 걸쳐 같은 값이다 —
 *      그걸로 묶으면 대화 전체가 한 실행으로 뭉개진다. run_id 는 요청 단위라
 *      동시 요청이 섞이는 문제도 함께 풀린다.
 *      run_id 가 없는 단일 경로(`/stream`)는 종전대로 `query_received` 로 경계를 잡는다.
 *   2. **단일 경로(`/stream`)는 완료 이벤트가 없다.** 마지막 신호는 `agent_selected`
 *      (또는 실패/자가복구 계열)뿐 → 상태는 `routed`(정상 경로 관측)까지만 주장한다.
 *      2026-08-03 부터 **멀티 경로(`/stream/multi`)** 는 `run_completed` 를 내보낸다.
 *      그게 있으면 추측하지 않고 그 안의 success/failed 를 그대로 읽는다(`completed`).
 *   3. 한 사용자 요청이 다단계 워크플로면 **ACP 호출이 여러 번** 일어나고,
 *      후속 단계의 query 는 `[이전 단계 결과]` 로 시작한다. 이건 별개 요청이 아니라
 *      핸드오프 후속이다 → `handoff: true` 로 표시해 목록에서 이어붙인다.
 *   4. `query` 는 ACP 에서 200자로 잘려 온다. 잘린 걸 원문처럼 보여주지 않는다.
 */

/** 핸드오프 후속 단계 쿼리의 접두 마커 (acp_server sse_handlers 계약). */
export const HANDOFF_PREFIX = '[이전 단계 결과]';

/** ACP 가 query 를 자르는 길이. 이 길이에 딱 걸리면 잘렸을 가능성이 높다. */
const ACP_QUERY_TRUNCATE = 200;

/**
 * 이벤트 타입별 표시 메타.
 * tone 은 의미만 담는다(색상 클래스는 컴포넌트 몫) — 판정과 스타일을 섞지 않는다.
 * tone: 'info' | 'ok' | 'warn' | 'crit' | 'forge' | 'mute'
 */
export const EVENT_META = {
  query_received: {
    icon: '📥', label: '질의 수신', tone: 'info',
    desc: 'ACP 가 요청을 받아 파싱했다',
  },
  agent_selected: {
    icon: '🎯', label: '에이전트 선택', tone: 'ok',
    desc: '분류기가 처리할 에이전트를 정했다',
  },
  agent_failed: {
    icon: '⚠️', label: '실행 실패', tone: 'crit',
    desc: '재시도 후에도 에이전트가 실패했다',
  },
  gap_detection_started: {
    icon: '🔍', label: '능력 공백 분석', tone: 'warn',
    desc: '기존 에이전트로 감당 못 하는지 LLM 이 판정한다',
  },
  forge_generated: {
    icon: '🏭', label: 'FORGE 생성', tone: 'forge',
    desc: 'FORGE 가 새 에이전트 코드를 만들었다',
  },
  hot_registered: {
    icon: '🚀', label: '핫 등록', tone: 'forge',
    desc: '재기동 없이 런타임에 적재했다',
  },
  forge_agent_executed: {
    icon: '✨', label: '신규 에이전트 실행', tone: 'ok',
    desc: '새로 만든 에이전트가 원 질의를 처리했다',
  },
  agent_improved: {
    icon: '🛠️', label: '에이전트 개선', tone: 'forge',
    desc: '실패 누적으로 개선본이 배포됐다',
  },

  // ── 멀티 경로(`/stream/multi`) 이벤트 (2026-08-03 추가) ──
  // 이 다섯이 들어오면서 "ACP 는 완료 이벤트를 내보내지 않는다"는 전제가
  // **멀티 경로에 한해** 깨졌다. 단일 경로(`/stream`)는 여전히 완료를 알리지 않는다.
  stage_started: {
    icon: '🧩', label: '단계 시작', tone: 'info',
    desc: '다단계 워크플로의 한 단계가 시작됐다',
  },
  stage_completed: {
    icon: '🧩', label: '단계 완료', tone: 'ok',
    desc: '그 단계의 에이전트가 모두 끝났다',
  },
  agent_started: {
    icon: '▶️', label: '실행 시작', tone: 'info',
    desc: '에이전트가 실제로 돌기 시작했다',
  },
  agent_completed: {
    icon: '☑️', label: '실행 완료', tone: 'ok',
    desc: '에이전트 실행이 끝났다 — 성공 여부는 이벤트 안에 있다',
  },
  run_completed: {
    icon: '🏁', label: '요청 완료', tone: 'ok',
    desc: '요청 전체가 끝났다 (멀티 경로에서만 나온다)',
  },
};

/** 모르는 타입도 조용히 삼키지 않는다 — 원본 type 을 그대로 라벨로 노출한다. */
export function metaFor(type) {
  return EVENT_META[type] || { icon: '•', label: String(type ?? '알 수 없음'), tone: 'mute', desc: '알려지지 않은 이벤트 타입' };
}

/** 실행 단위(run)의 상태 메타. */
export const RUN_STATUS_META = {
  healed:    { label: '자가복구', tone: 'forge', hint: '실패 후 FORGE 가 새 에이전트를 만들어 처리했다' },
  failed:    { label: '실패',     tone: 'crit',  hint: '에이전트 실행이 실패했고 복구 기록이 없다' },
  completed: { label: '완료',     tone: 'ok',    hint: 'run_completed 이벤트가 성공으로 도착했다 — 멀티 경로에서만 나온다' },
  routed:    { label: '정상 경로', tone: 'ok',   hint: '에이전트 선택까지 정상. 단일 경로(/stream)는 완료 이벤트가 없어 최종 성공 여부는 이 화면에서 알 수 없다' },
  partial:   { label: '기록 불완전', tone: 'mute', hint: '선택 기록이 없다 — 이력 버퍼(200개)에서 밀려났거나 처리 도중이다' },
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v) => (typeof v === 'string' ? v : '');

/** query_received 의 query 가 핸드오프 후속인가. */
export function isHandoffQuery(query) {
  return str(query).startsWith(HANDOFF_PREFIX);
}

/** ACP 200자 절단에 걸렸는지 — 걸렸으면 "…" 를 붙여 잘림을 명시한다. */
export function looksTruncated(query) {
  return str(query).length >= ACP_QUERY_TRUNCATE;
}

/**
 * 이벤트 하나를 사람이 읽는 형태로.
 * @returns {{type, icon, label, tone, headline, details: {label: string, value: string}[]}}
 */
export function describeEvent(evt) {
  const type = evt?.type;
  const meta = metaFor(type);
  const d = (evt && evt.data) || {};
  const out = { type, icon: meta.icon, label: meta.label, tone: meta.tone, headline: '', details: [] };

  switch (type) {
    case 'query_received': {
      const q = str(d.query);
      out.headline = isHandoffQuery(q) ? '이전 단계 결과를 이어받음' : q || '(질의 본문 없음)';
      if (d.agent_id) out.details.push({ label: '지정 에이전트', value: str(d.agent_id) });
      if (str(d.endpoint)) out.details.push({ label: '경로', value: str(d.endpoint) });
      if (str(d.chat_session_id)) out.details.push({ label: '대화', value: str(d.chat_session_id) });
      else if (str(d.session_id)) out.details.push({ label: '대화', value: str(d.session_id) });
      break;
    }
    case 'agent_selected': {
      out.headline = str(d.agent_id) || '(에이전트 미상)';
      // ⚠️ confidence 는 단일 경로에만 있다. 없는 값을 1.00 으로 지어내지 않는다.
      const c = num(d.confidence);
      if (c !== null) out.details.push({ label: '확신도', value: c.toFixed(2) });
      const order = num(d.order), total = num(d.total_agents);
      if (order !== null && total !== null) out.details.push({ label: '순번', value: `${order}/${total}` });
      if (str(d.execution_mode)) {
        out.details.push({ label: '실행', value: str(d.execution_mode) === 'parallel' ? '병렬' : '순차' });
      }
      if (str(d.reason)) out.details.push({ label: '근거', value: str(d.reason) });
      break;
    }
    case 'agent_failed': {
      out.headline = str(d.agent_id) || '(에이전트 미상)';
      out.details.push({ label: '사유', value: str(d.reason) || '(사유 미기록)' });
      break;
    }
    case 'gap_detection_started': {
      out.headline = str(d.query) || '능력 공백 판정 시작';
      break;
    }
    case 'forge_generated': {
      out.headline = str(d.name) || str(d.agent_id) || '(이름 미상)';
      if (str(d.agent_id)) out.details.push({ label: '에이전트 id', value: str(d.agent_id) });
      const len = num(d.code_length);
      if (len !== null) out.details.push({ label: '코드 길이', value: `${len.toLocaleString('ko-KR')}자` });
      break;
    }
    case 'hot_registered': {
      out.headline = str(d.agent_id) || str(d.class) || '(에이전트 미상)';
      if (str(d.class)) out.details.push({ label: '클래스', value: str(d.class) });
      const total = num(d.total_agents);
      if (total !== null) out.details.push({ label: '적재 총계', value: `${total}개` });
      break;
    }
    case 'forge_agent_executed': {
      out.headline = str(d.agent_id) || '(에이전트 미상)';
      break;
    }
    case 'agent_improved': {
      out.headline = str(d.agent_id) || '(에이전트 미상)';
      if (str(d.reason)) out.details.push({ label: '사유', value: str(d.reason) });
      break;
    }

    // ── 멀티 경로 ──
    // ⚠️ tone 은 여기서 **데이터로 정해진다**. 완료 이벤트에 success:false 가 실려
    //    오는데 초록으로 칠하면 실패가 묻힌다.
    case 'stage_started': {
      const s = num(d.stage), tot = num(d.total_stages);
      out.headline = s !== null && tot !== null ? `단계 ${s + 1}/${tot}` : '단계 시작';
      if (str(d.mode)) out.details.push({ label: '방식', value: str(d.mode) });
      if (Array.isArray(d.agents) && d.agents.length) {
        out.details.push({ label: '에이전트', value: d.agents.join(', ') });
      }
      break;
    }
    case 'stage_completed': {
      const s = num(d.stage), tot = num(d.total_stages);
      const failed = num(d.failed) ?? 0;
      out.headline = s !== null && tot !== null ? `단계 ${s + 1}/${tot}` : '단계 완료';
      out.details.push({ label: '성공', value: `${num(d.succeeded) ?? 0}건` });
      if (failed > 0) { out.details.push({ label: '실패', value: `${failed}건` }); out.tone = 'crit'; }
      const ms = num(d.duration_ms);
      if (ms !== null) out.details.push({ label: '소요', value: formatDuration(ms) });
      break;
    }
    case 'agent_started': {
      out.headline = str(d.agent_name) || str(d.agent_id) || '(에이전트 미상)';
      if (str(d.purpose)) out.details.push({ label: '목적', value: str(d.purpose) });
      break;
    }
    case 'agent_completed': {
      out.headline = str(d.agent_name) || str(d.agent_id) || '(에이전트 미상)';
      const ok = d.success !== false;
      out.tone = ok ? 'ok' : 'crit';
      out.details.push({ label: '결과', value: ok ? '성공' : '실패' });
      const ms = num(d.duration_ms);
      if (ms !== null) out.details.push({ label: '소요', value: formatDuration(ms) });
      const len = num(d.content_length);
      if (len !== null) out.details.push({ label: '응답 길이', value: `${len.toLocaleString('ko-KR')}자` });
      break;
    }
    case 'run_completed': {
      const total = num(d.total_agents), okCount = num(d.succeeded), bad = num(d.failed) ?? 0;
      const ok = d.success !== false && bad === 0;
      out.tone = ok ? 'ok' : 'crit';
      out.headline = total !== null
        ? `에이전트 ${okCount ?? 0}/${total} 성공`
        : (ok ? '완료' : '실패로 종료');
      const ms = num(d.duration_ms);
      if (ms !== null) out.details.push({ label: '총 소요', value: formatDuration(ms) });
      if (Array.isArray(d.successful_agents) && d.successful_agents.length) {
        out.details.push({ label: '성공한 에이전트', value: d.successful_agents.join(', ') });
      }
      break;
    }
    default: {
      // 모르는 타입 — 필드를 임의 해석하지 않고 있는 그대로 나열한다.
      out.headline = '';
      for (const [k, v] of Object.entries(d)) {
        out.details.push({ label: k, value: typeof v === 'object' ? JSON.stringify(v) : String(v) });
      }
    }
  }
  return out;
}

/**
 * run 의 이벤트 구성에서 상태를 유도.
 *
 * 2026-08-03 — 멀티 경로가 `run_completed`(success/failed 포함)를 내보내기 시작했다.
 * 그게 있으면 **추측하지 않고 그대로 읽는다**. 없으면 예전처럼 'routed' 까지만 주장한다.
 * @param {string[]} types
 * @param {Array} [events] 원본 이벤트 — run_completed 의 success 를 읽기 위해서만 쓴다
 */
export function runStatus(types, events = []) {
  const has = (t) => types.includes(t);
  if (has('agent_failed') && (has('forge_agent_executed') || has('hot_registered'))) return 'healed';
  if (has('agent_failed')) return 'failed';
  if (has('run_completed')) {
    const done = (Array.isArray(events) ? events : []).filter((e) => e?.type === 'run_completed');
    const bad = done.some((e) => e?.data?.success === false || (num(e?.data?.failed) ?? 0) > 0);
    return bad ? 'failed' : 'completed';
  }
  if (has('agent_selected')) return 'routed';
  return 'partial';
}

/**
 * 평면 이벤트 목록 → 실행(run) 단위 묶음. **시간 오름차순**으로 반환한다.
 *
 * 경계 규칙 (위 주석 1번 근거):
 *   a) `data.run_id` 가 이미 본 값이면 → 그 run 에 붙인다. (요청 단위 정본)
 *   b) type === 'query_received' → 새 run 시작.
 *   c) 그 외 → 직전 run 에 붙인다. 직전 run 이 없으면 orphan run 을 만든다
 *      (이력 버퍼가 200개에서 잘려 앞부분이 없는 경우).
 *   d) 처음 보는 run_id 는 (a~c 로 정해진) 현재 run 에 귀속시킨다 — 질의 수신에
 *      run_id 가 실리지 않던 구버전 이벤트가 섞여도 실행이 쪼개지지 않게.
 *
 * ⚠️ `session_id`(=chat_session_id) 는 **경계로 쓰지 않는다**. 채팅 세션은 여러
 *    턴에 걸쳐 같은 값이라, 그걸로 묶으면 대화 전체가 한 덩어리가 된다.
 */
export function groupRuns(events) {
  if (!Array.isArray(events) || events.length === 0) return [];
  const sorted = [...events]
    .filter((e) => e && typeof e === 'object')
    .sort((a, b) => (num(a.timestamp) ?? 0) - (num(b.timestamp) ?? 0));

  const runs = [];
  const byRunId = new Map();
  let cur = null;
  let seq = 0;

  const newRun = (evt, runId, orphan) => {
    const q = evt ? str(evt.data?.query) : '';
    const run = {
      id: `run-${seq++}-${num(evt?.timestamp) ?? 0}`,
      runId: runId || null,
      // 채팅 세션 id — 경계가 아니라 '어느 대화에 속하는가' 표시용
      sessionId: evt ? str(evt.data?.chat_session_id) || str(evt.data?.session_id) || null : null,
      endpoint: evt ? str(evt.data?.endpoint) || null : null,
      orphan: !!orphan,
      handoff: isHandoffQuery(q),
      query: evt && !orphan ? q : null,
      queryTruncated: looksTruncated(q),
      requestedAgent: evt ? str(evt.data?.agent_id) || null : null,
      events: [],
    };
    runs.push(run);
    return run;
  };

  for (const e of sorted) {
    const rid = str(e.data?.run_id).trim();
    if (rid && byRunId.has(rid)) {
      cur = byRunId.get(rid);
    } else if (e.type === 'query_received') {
      cur = newRun(e, rid || null, false);
    } else if (!cur) {
      cur = newRun(null, rid || null, true);
    }
    if (rid && !byRunId.has(rid)) {
      byRunId.set(rid, cur);
      if (!cur.runId) cur.runId = rid;
    }
    cur.events.push(e);
  }

  for (const run of runs) {
    const ts = run.events.map((e) => num(e.timestamp)).filter((t) => t !== null);
    run.startedAt = ts.length ? Math.min(...ts) : null;
    run.endedAt = ts.length ? Math.max(...ts) : null;
    // 이벤트가 1개뿐이면 구간을 잴 수 없다. 0초라고 쓰지 않고 null 로 둔다.
    run.observedMs = ts.length >= 2 ? (run.endedAt - run.startedAt) * 1000 : null;
    run.types = [...new Set(run.events.map((e) => e.type))];
    run.status = runStatus(run.types, run.events);
    run.healing = run.types.some((t) =>
      ['agent_failed', 'gap_detection_started', 'forge_generated', 'hot_registered', 'forge_agent_executed'].includes(t));
    // 등장 순서를 유지한 에이전트 목록 (중복 제거)
    const agents = [];
    for (const e of run.events) {
      const id = str(e.data?.agent_id);
      if (id && !agents.includes(id)) agents.push(id);
    }
    run.agents = agents;
  }
  return runs;
}

/**
 * 이벤트 동일성 키. 재연결 직후 이력을 다시 받아 합칠 때 중복을 막는다.
 * timestamp 는 마이크로초 정밀도라 (type, timestamp) 만으로 충분하지만,
 * 같은 순간 같은 타입이 두 번 나오는 경우를 대비해 agent_id 까지 넣는다.
 */
export function eventKey(e) {
  // run_id 를 넣어야 동시 요청 두 건이 같은 순간 같은 타입을 내도 서로를 지우지 않는다.
  return `${e?.type}|${num(e?.timestamp) ?? 'x'}|${str(e?.data?.run_id)}|${str(e?.data?.agent_id)}`;
}

/**
 * 기존 목록에 새 이벤트를 합친다 — 중복 제거 + 시간순 + 상한.
 * 🎯 SSE 가 끊긴 동안 놓친 이벤트는 재연결 시 이력 재조회로 메운다.
 *    그때 이미 가진 것과 겹치므로 여기서 반드시 걸러야 한다.
 */
export function mergeEvents(prev, incoming, cap = 500) {
  const seen = new Set();
  const out = [];
  for (const e of [...(prev || []), ...(incoming || [])]) {
    if (!e || typeof e !== 'object') continue;
    const k = eventKey(e);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  out.sort((a, b) => (num(a.timestamp) ?? 0) - (num(b.timestamp) ?? 0));
  return out.length > cap ? out.slice(out.length - cap) : out;
}

/** 전체 요약 — 화면 상단 지표. 실제로 센 것만 돌려준다. */
export function summarizeRuns(runs) {
  const list = Array.isArray(runs) ? runs : [];
  const durations = list.map((r) => r.observedMs).filter((m) => typeof m === 'number');
  return {
    total: list.length,
    failed: list.filter((r) => r.status === 'failed').length,
    healed: list.filter((r) => r.status === 'healed').length,
    handoff: list.filter((r) => r.handoff).length,
    lastAt: list.length ? Math.max(...list.map((r) => r.endedAt ?? 0)) : null,
    medianMs: durations.length ? median(durations) : null,
  };
}

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 밀리초 → 사람 단위. 잴 수 없으면 '—' (0초라고 거짓말하지 않는다). */
export function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}초`;
  const m = Math.floor(s / 60);
  const rest = Math.round(s % 60);
  return rest ? `${m}분 ${rest}초` : `${m}분`;
}

/** epoch(초) → HH:MM:SS. */
export function formatClock(tsSec) {
  if (typeof tsSec !== 'number' || !Number.isFinite(tsSec)) return '--:--:--';
  return new Date(tsSec * 1000).toLocaleTimeString('ko-KR', { hour12: false });
}

/** epoch(초) → 상대 시각. nowMs 를 주입받아 테스트 가능하게. */
export function relativeTime(tsSec, nowMs) {
  if (typeof tsSec !== 'number' || !Number.isFinite(tsSec)) return '';
  const diff = Math.max(0, nowMs - tsSec * 1000);
  const s = Math.floor(diff / 1000);
  if (s < 5) return '방금';
  if (s < 60) return `${s}초 전`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.floor(h / 24)}일 전`;
}

/**
 * 연결 상태 → 사용자에게 보일 문구.
 * phase: 'connecting' | 'live' | 'reconnecting' | 'polling' | 'offline'
 *
 * 끊긴 걸 조용히 초록으로 두지 않는다. 마지막 수신 시각을 항상 곁들인다.
 * `polling` 은 SSE 가 붙지 않아 이력 재조회로 버티는 상태 — 실시간처럼
 * 초록으로 칠하면 거짓이 된다. 경고색 + 이유 문구를 함께 낸다.
 *
 * @param {{phase: string, lastEventAt?: number|null, retries?: number, nowMs?: number, pollMs?: number}} arg
 */
export function connectionSummary({ phase, lastEventAt = null, retries = 0, nowMs = Date.now(), pollMs = 0 }) {
  const base = {
    connecting:   { label: '연결 중…',      tone: 'mute' },
    live:         { label: '실시간 연결됨',  tone: 'ok' },
    reconnecting: { label: '재연결 중…',     tone: 'warn' },
    polling:      { label: '주기 조회로 대체', tone: 'warn' },
    offline:      { label: '연결 끊김',      tone: 'crit' },
  }[phase] || { label: '알 수 없음', tone: 'mute' };

  const parts = [];
  if (phase === 'polling' && pollMs > 0) parts.push(`SSE 불가 — ${Math.round(pollMs / 1000)}초마다 이력 조회`);
  if (lastEventAt) parts.push(`마지막 수신 ${relativeTime(lastEventAt, nowMs)}`);
  else if (phase === 'live') parts.push('수신한 이벤트 없음');
  if (retries > 0) parts.push(`재시도 ${retries}회`);

  return { ...base, phase, detail: parts.join(' · ') };
}
