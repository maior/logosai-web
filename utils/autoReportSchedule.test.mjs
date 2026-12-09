/**
 * autoReportSchedule.test.mjs — Auto Reports 화면의 판정 (2026-11-19).
 *
 * 화면이 답해야 하는 것: 다음 전달이 언제인가, 오늘 무엇이 나갔고 무엇이 남았나,
 * 지난 20회가 어땠나. 멈춘 보고서를 '다음'으로 세지 않고, 실행 기록이 없는 것을
 * 성공으로 그리지 않는다.
 *
 * 실행: node utils/autoReportSchedule.test.mjs
 */
import assert from 'node:assert/strict';
import {
  runsOn, nextRun, relTime, stripCells, dayTimeline, summarize, fmtClock, withLanes, runOutcome,
} from './autoReportSchedule.mjs';

let pass = 0; const fail = [];
function t(name, fn) {
  try { fn(); console.log(`  ✅ ${name}`); pass += 1; }
  catch (e) { console.log(`  ❌ ${name}: ${e.message}`); fail.push(name); }
}

// 2026-11-19 는 목요일. 지금 14:05.
const NOW = new Date(2026, 10, 19, 14, 5, 0);
const rep = (o) => ({ id: o.name, enabled: true, hour: 9, minute: 0, days: '매일', history: [], last_run: null, ...o });
const H = (ts, success = true) => ({ timestamp: ts, success, search_result: 'r', delivery: 'd' });

const FX = rep({ name: 'fx', hour: 15, days: '평일', history: [H('2026-11-18 15:00'), H('2026-11-17 15:00')] });
const NEWS = rep({ name: 'news', hour: 9, history: [H('2026-11-19 09:00'), H('2026-11-18 09:00')] });
const WEATHER = rep({ name: 'weather', hour: 8, enabled: false, history: [H('2026-03-21 00:50')] });
const BTC = rep({ name: 'btc', hour: 18, enabled: false });

console.log('\n요일 규칙');
t('매일은 모든 요일', () => { for (let d = 15; d < 22; d++) assert.equal(runsOn('매일', new Date(2026, 10, d)), true); });
t('평일은 월~금만', () => {
  assert.equal(runsOn('평일', new Date(2026, 10, 19)), true);   // 목
  assert.equal(runsOn('평일', new Date(2026, 10, 21)), false);  // 토
  assert.equal(runsOn('평일', new Date(2026, 10, 22)), false);  // 일
});
t('주말은 토·일만', () => {
  assert.equal(runsOn('주말', new Date(2026, 10, 21)), true);
  assert.equal(runsOn('주말', new Date(2026, 10, 19)), false);
});
t('요일 나열(월/수/금)', () => {
  assert.equal(runsOn('월/수/금', new Date(2026, 10, 20)), true);  // 금
  assert.equal(runsOn('월/수/금', new Date(2026, 10, 19)), false); // 목
  assert.equal(runsOn('목', new Date(2026, 10, 19)), true);
});
t('모르는 규칙은 실행일로 세지 않는다', () => assert.equal(runsOn('가끔', NOW), false));

console.log('\n다음 실행');
t('오늘 아직 안 지난 시각이면 오늘', () => assert.deepEqual(nextRun(FX, NOW), new Date(2026, 10, 19, 15, 0)));
t('오늘 이미 지났으면 다음 실행일', () => assert.deepEqual(nextRun(NEWS, NOW), new Date(2026, 10, 20, 9, 0)));
t('평일 보고서는 금요일 저녁에 월요일로 넘어간다', () =>
  assert.deepEqual(nextRun(FX, new Date(2026, 10, 20, 16, 0)), new Date(2026, 10, 23, 15, 0)));
t('멈춘 보고서는 다음 실행이 없다', () => assert.equal(nextRun(WEATHER, NOW), null));
t('켜진 보고서는 다음 실행이 있다 (대조군)', () => assert.ok(nextRun({ ...WEATHER, enabled: true }, NOW) instanceof Date));
t('규칙을 모르면 다음 실행이 없다', () => assert.equal(nextRun(rep({ name: 'x', days: '가끔' }), NOW), null));

console.log('\n남은 시간 표기');
t('분 단위', () => assert.equal(relTime(new Date(2026, 10, 19, 15, 0), NOW), 'in 55 min'));
t('시간 단위', () => assert.equal(relTime(new Date(2026, 10, 20, 9, 0), NOW), 'in 18 h 55 min'));
t('하루 넘으면 일 단위', () => assert.equal(relTime(new Date(2026, 10, 23, 15, 0), NOW), 'in 4 d'));
t('1분 안이면 now', () => assert.equal(relTime(new Date(2026, 10, 19, 14, 5, 30), NOW), 'now'));
t('시각 표기는 두 자리', () => assert.equal(fmtClock(9, 0), '09:00'));

console.log('\n최근 20회 띠');
t('항상 20칸, 오래된 것이 왼쪽', () => {
  const cells = stripCells([H('2026-11-19 09:00', false), H('2026-11-18 09:00', true)]);
  assert.equal(cells.length, 20);
  assert.deepEqual(cells.slice(-2), ['ok', 'fail']);
  assert.ok(cells.slice(0, 18).every((c) => c === 'none'));
});
t('기록이 없으면 전부 none — 성공으로 그리지 않는다', () => assert.ok(stripCells([]).every((c) => c === 'none')));
t('20회를 넘으면 최근 20회만', () => {
  const many = Array.from({ length: 25 }, (_, i) => H(`2026-10-${String(i + 1).padStart(2, '0')} 09:00`, i !== 0));
  const cells = stripCells(many);
  assert.equal(cells.length, 20);
  assert.ok(cells.every((c) => c === 'ok'), '가장 오래된 실패(10-01)는 20회 밖이다');
});
t('history 가 없는 응답도 견딘다', () => assert.equal(stripCells(undefined).length, 20));
// 2026-11-19: 전달은 됐는데 요청한 항목 일부가 빠진 실행
const P = (ts, verdict) => ({ ...H(ts, true), delivered: true, content_check: { verdict, missing: ['코스피'] } });
t('전달됐지만 항목 일부가 빠졌으면 partial', () => assert.equal(stripCells([P('2026-11-19 15:00', 'partial')]).at(-1), 'partial'));
t('검수가 complete 면 ok (대조군)', () => assert.equal(stripCells([P('2026-11-19 15:00', 'complete')]).at(-1), 'ok'));
t('검수 기록이 없는 옛 실행은 ok 그대로 — 모름을 partial 로 그리지 않는다', () => {
  assert.equal(stripCells([H('2026-11-19 15:00', true)]).at(-1), 'ok');
  assert.equal(stripCells([{ ...H('2026-11-19 15:00', true), content_check: null }]).at(-1), 'ok');
});
t('실패는 검수 결과와 무관하게 fail', () => assert.equal(stripCells([{ ...P('2026-11-19 15:00', 'partial'), success: false }]).at(-1), 'fail'));
t('runOutcome 은 화면 문구를 고른다', () => {
  assert.equal(runOutcome(H('x', true)).label, 'Delivered');
  assert.equal(runOutcome(P('x', 'partial')).label, 'Delivered · incomplete');
  assert.deepEqual(runOutcome(P('x', 'partial')).missing, ['코스피']);
  assert.equal(runOutcome({ ...P('x', 'missing'), success: false }).label, 'Delivered · no data');
  assert.equal(runOutcome({ ...H('x', false), delivered: false }).label, 'Failed');
  assert.equal(runOutcome(H('x', false)).label, 'Failed');   // 옛 기록: delivered 칸 없음
});

console.log('\n오늘 시간표');
const TL = dayTimeline([FX, NEWS, WEATHER, BTC], NOW);
const byId = Object.fromEntries(TL.markers.map((m) => [m.id, m]));
t('지금 위치는 하루 중 비율', () => assert.ok(Math.abs(TL.nowPct - (14 * 60 + 5) / 1440 * 100) < 0.01));
t('오늘 나간 것은 delivered', () => assert.equal(byId.news.state, 'delivered'));
t('다음 차례는 next 하나뿐', () => {
  assert.equal(byId.fx.state, 'next');
  assert.equal(TL.markers.filter((m) => m.state === 'next').length, 1);
});
t('멈춘 것은 paused', () => { assert.equal(byId.weather.state, 'paused'); assert.equal(byId.btc.state, 'paused'); });
t('위치는 시각에 비례', () => assert.ok(Math.abs(byId.fx.pct - 62.5) < 0.01));
t('오늘 실행일이 아닌 보고서는 시간표에 없다', () => {
  const sat = dayTimeline([FX, NEWS], new Date(2026, 10, 21, 10, 0));
  assert.deepEqual(sat.markers.map((m) => m.id), ['news']);
});
t('시각이 지났는데 오늘 기록이 없으면 missed', () => {
  const m = dayTimeline([rep({ name: 'late', hour: 9, history: [H('2026-11-18 09:00')] })], NOW).markers[0];
  assert.equal(m.state, 'missed');
});
t('오늘 실행이 실패했으면 failed', () => {
  const m = dayTimeline([rep({ name: 'bad', hour: 9, history: [H('2026-11-19 09:00', false)] })], NOW).markers[0];
  assert.equal(m.state, 'failed');
});
t('다음 차례 뒤의 것은 upcoming', () => {
  const tl = dayTimeline([FX, rep({ name: 'eve', hour: 20 })], NOW);
  assert.equal(tl.markers.find((m) => m.id === 'eve').state, 'upcoming');
});

console.log('\n이름표 자리');
t('실행하는 것은 위, 멈춘 것은 아래', () => {
  const l = Object.fromEntries(withLanes(TL.markers).map((m) => [m.id, m]));
  assert.equal(l.news.side, 'above'); assert.equal(l.fx.side, 'above');
  assert.equal(l.weather.side, 'below'); assert.equal(l.btc.side, 'below');
});
t('같은 쪽에서 가까우면 줄을 바꾼다', () => {
  const l = withLanes([{ id: 'a', pct: 37.5, state: 'delivered' }, { id: 'b', pct: 40, state: 'next' }, { id: 'c', pct: 80, state: 'upcoming' }]);
  assert.deepEqual(l.map((m) => m.lane), [0, 1, 0]);
});
t('멀리 떨어져 있으면 같은 줄', () => assert.deepEqual(withLanes(TL.markers).filter((m) => m.side === 'above').map((m) => m.lane), [0, 0]));

t('NOW 표시 근처의 멈춘 이름표는 둘째 줄로 내린다', () => {
  const l = Object.fromEntries(withLanes(TL.markers, 16, 69.7).map((m) => [m.id, m]));
  assert.equal(l.btc.lane, 1);       // 75% — NOW(69.7%) 바로 옆
  assert.equal(l.weather.lane, 0);   // 33% — 멀다 (대조군)
});

console.log('\n요약');
const S = summarize([FX, NEWS, WEATHER, BTC], NOW);
t('활성 수와 전체 수', () => { assert.equal(S.active, 2); assert.equal(S.total, 4); });
t('기록된 실행과 실패 수', () => { assert.equal(S.runs, 5); assert.equal(S.failed, 0); });
t('실패를 센다 (대조군)', () => assert.equal(summarize([rep({ name: 'b', history: [H('2026-11-19 09:00', false)] })], NOW).failed, 1));
t('최근 24시간 전달 수', () => assert.equal(S.last24h.delivered, 2));
t('가장 이른 다음 실행을 고른다', () => { assert.equal(S.next.report.name, 'fx'); assert.deepEqual(S.next.at, new Date(2026, 10, 19, 15, 0)); });
t('전부 멈췄으면 다음 실행이 없다', () => assert.equal(summarize([WEATHER, BTC], NOW).next, null));
t('빈 목록도 견딘다', () => assert.deepEqual(summarize([], NOW), { active: 0, total: 0, runs: 0, failed: 0, last24h: { delivered: 0, failed: 0 }, next: null }));

console.log(`\n${pass} passed, ${fail.length} failed`);
if (fail.length) process.exit(1);
