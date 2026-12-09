/**
 * autoReportSchedule.mjs — Auto Reports 화면의 판정 (순수 함수, 2026-11-19).
 *
 * 화면은 렌더만 한다. 다음 실행·오늘 시간표·이력 띠·요약은 여기서 나온다.
 * 지키는 것 둘:
 *   · 멈춘 보고서는 '다음'이 없다 (null) — 화면이 지어내지 않게.
 *   · 실행 기록이 없는 칸은 'none' — 성공으로 그리지 않는다.
 */

const DAY_INDEX = { '일': 0, '월': 1, '화': 2, '수': 3, '목': 4, '금': 5, '토': 6 };

/** 요일 규칙이 그 날짜에 해당하는가. 모르는 규칙은 false. */
export function runsOn(days, date) {
  const dow = date.getDay();
  if (days === '매일') return true;
  if (days === '평일') return dow >= 1 && dow <= 5;
  if (days === '주말') return dow === 0 || dow === 6;
  if (typeof days !== 'string' || !days) return false;
  const parts = days.split('/').map((p) => p.trim());
  if (!parts.every((p) => p in DAY_INDEX)) return false;
  return parts.some((p) => DAY_INDEX[p] === dow);
}

export function fmtClock(h, m) {
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function slotOn(report, date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), report.hour || 0, report.minute || 0, 0, 0);
}

/** 다음 실행 시각. 멈췄거나 규칙을 모르면 null. */
export function nextRun(report, now) {
  if (!report || !report.enabled) return null;
  for (let i = 0; i < 8; i += 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    if (!runsOn(report.days, day)) continue;
    const at = slotOn(report, day);
    if (at.getTime() > now.getTime()) return at;
  }
  return null;
}

/** "in 55 min" · "in 18 h 55 min" · "in 4 d" */
export function relTime(at, now) {
  const mins = Math.floor((at.getTime() - now.getTime()) / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `in ${mins} min`;
  if (mins < 1440) {
    const h = Math.floor(mins / 60); const m = mins % 60;
    return m ? `in ${h} h ${m} min` : `in ${h} h`;
  }
  return `in ${Math.floor(mins / 1440)} d`;
}

function sorted(history) {
  return [...(history || [])].sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
}

/**
 * 한 번의 실행 결과 (2026-11-19). 성공은 '전달됐고 요청한 것이 들어 있다'.
 * content_check 가 없으면(옛 기록·검수 실패) 모름 — partial 로 그리지 않는다.
 */
export function runOutcome(h) {
  const check = h && h.content_check;
  const missing = (check && Array.isArray(check.missing)) ? check.missing : [];
  if (!h || !h.success) {
    if (h && h.delivered === true && check && check.verdict === 'missing') {
      return { cell: 'fail', label: 'Delivered · no data', missing };
    }
    return { cell: 'fail', label: 'Failed', missing };
  }
  if (check && check.verdict === 'partial') return { cell: 'partial', label: 'Delivered · incomplete', missing };
  return { cell: 'ok', label: 'Delivered', missing: [] };
}

/** 최근 n회 — 오래된 것이 왼쪽. 모자라면 앞을 'none' 으로 채운다. */
export function stripCells(history, n = 20) {
  const recent = sorted(history).slice(-n).map((h) => runOutcome(h).cell);
  return [...Array(n - recent.length).fill('none'), ...recent];
}

/**
 * 오늘 하루의 시간표.
 * state: delivered | failed | missed | next | upcoming | paused
 */
export function dayTimeline(reports, now) {
  const today = dayKey(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const markers = [];
  for (const r of reports || []) {
    if (!runsOn(r.days, now)) continue;
    const min = (r.hour || 0) * 60 + (r.minute || 0);
    const marker = { id: r.id, name: r.name, time: fmtClock(r.hour || 0, r.minute || 0), min, pct: (min / 1440) * 100, state: 'upcoming' };
    if (!r.enabled) {
      marker.state = 'paused';
    } else if (min <= nowMin) {
      const ran = sorted(r.history).filter((h) => String(h.timestamp).startsWith(today)
        && String(h.timestamp).slice(11, 16) >= marker.time).pop();
      marker.state = !ran ? 'missed' : (ran.success ? 'delivered' : 'failed');
    }
    markers.push(marker);
  }
  markers.sort((a, b) => a.min - b.min);
  const next = markers.find((m) => m.state === 'upcoming');
  if (next) next.state = 'next';
  return { nowPct: (nowMin / 1440) * 100, nowLabel: fmtClock(now.getHours(), now.getMinutes()), markers };
}

function parseStamp(ts) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(String(ts || ''));
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
}

/** 화면 맨 위 요약. */
export function summarize(reports, now) {
  const list = reports || [];
  let runs = 0; let failed = 0; let d24 = 0; let f24 = 0;
  let next = null;
  for (const r of list) {
    for (const h of r.history || []) {
      runs += 1;
      if (!h.success) failed += 1;
      const at = parseStamp(h.timestamp);
      if (at && now.getTime() - at.getTime() <= 86400000 && at.getTime() <= now.getTime()) {
        if (h.success) d24 += 1; else f24 += 1;
      }
    }
    const at = nextRun(r, now);
    if (at && (!next || at.getTime() < next.at.getTime())) next = { report: r, at };
  }
  return {
    active: list.filter((r) => r.enabled).length,
    total: list.length,
    runs,
    failed,
    last24h: { delivered: d24, failed: f24 },
    next,
  };
}

/** 요일 규칙의 화면 표기. */
export function daysLabel(days) {
  if (days === '매일') return 'DAILY';
  if (days === '평일') return 'WEEKDAYS';
  if (days === '주말') return 'WEEKENDS';
  return String(days || '');
}

/** 최신이 먼저인 이력 (펼친 영역용). */
export function recentHistory(history, n = 5) {
  return sorted(history).reverse().slice(0, n);
}

/**
 * 시간표 이름표가 겹치지 않게 자리를 정한다.
 * 실행하는 것은 선 위, 멈춘 것은 선 아래. 같은 쪽에서 가까우면(minGapPct 안) 줄을 바꾼다.
 */
/** @param {any[]} markers @param {number} [minGapPct] @param {number|null} [nowPct] */
export function withLanes(markers, minGapPct = 16, nowPct = null) {
  const last = { above: [-Infinity, -Infinity], below: [-Infinity, -Infinity] };
  return (markers || []).map((m) => {
    const side = m.state === 'paused' ? 'below' : 'above';
    // 선 아래 첫 줄에는 'NOW' 표시가 있다 — 그 근처의 이름표는 둘째 줄로 내린다.
    const nearNow = side === 'below' && nowPct !== null && Math.abs(m.pct - nowPct) < minGapPct;
    const lane = nearNow ? 1
      : m.pct - last[side][0] >= minGapPct ? 0 : (m.pct - last[side][1] >= minGapPct ? 1 : 0);
    last[side][lane] = m.pct;
    return { ...m, side, lane };
  });
}
