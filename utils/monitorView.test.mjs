/**
 * monitorView.test.mjs — System Monitor 화면의 판정 (2026-11-19).
 *
 * 화면이 답해야 하는 것: 몇 개가 살아 있나, 요청이 어느 길로 얼마나 지났나,
 * 지금 봐야 할 로그가 무엇인가. 모르는 것을 0 이나 정상으로 그리지 않는다.
 *
 * 실행: node utils/monitorView.test.mjs
 */
import assert from 'node:assert/strict';
import {
  overall, pathView, offPath, fillHours, agentBars, logLevel, isHealthCheck,
  attention, visibleLogs, fmtAge, PATH_NODES,
} from './monitorView.mjs';

let pass = 0; const fail = [];
function t(name, fn) {
  try { fn(); console.log(`  ✅ ${name}`); pass += 1; }
  catch (e) { console.log(`  ❌ ${name}: ${e.message}`); fail.push(name); }
}

const svc = (id, status = 'running', o = {}) => ({ id, name: id, status, kind: 'port', port: 1, ...o });
const ALL = ['logos_pulse', 'acp_server', 'forge', 'logos_api', 'logos_web', 'ontology', 'ontology_agents',
  'ontology_console', 'logosworks_api', 'logosworks_web', 'logosworks_dispatcher', 'resident_proof', 'pulse_ui']
  .map((id) => svc(id));

console.log('\n전체 판정');
t('전부 살아 있으면 ok', () => assert.deepEqual(overall(ALL), { total: 13, up: 13, down: [], state: 'ok' }));
t('하나라도 멈추면 down 에 이름이 들어간다', () => {
  const o = overall(ALL.map((s) => (s.id === 'forge' ? svc('forge', 'stopped') : s)));
  assert.equal(o.up, 12); assert.deepEqual(o.down, ['forge']); assert.equal(o.state, 'degraded');
});
t('목록을 못 받았으면 unknown — 0/0 정상이 아니다', () => {
  assert.equal(overall(null).state, 'unknown');
  assert.equal(overall([]).state, 'unknown');
});

console.log('\n요청 경로');
const TOPO = { edges: [
  { source: 'logos_api', target: 'acp_server', kind: 'both', observed_count: 182 },
  { source: 'logos_api', target: 'ontology', kind: 'both', observed_count: 145 },
  { source: 'logos_api', target: 'llm', kind: 'both', observed_count: 145 },
  { source: 'acp_server', target: 'llm', kind: 'both', observed_count: 299 },
  { source: 'logos_api', target: 'forge', kind: 'declared_only', observed_count: 0 },
  { source: 'logos_web', target: 'logos_api', kind: 'declared_only', observed_count: 0 },
] };
const PV = pathView(ALL, TOPO, { 'resident:proof': 88 });
const edge = (a, b) => PV.edges.find((e) => e.source === a && e.target === b);
t('경로의 노드는 서비스 상태를 그대로 싣는다', () => {
  assert.equal(PV.nodes.find((n) => n.id === 'logos_api').status, 'running');
  assert.equal(PV.nodes.length, PATH_NODES.length);
});
t('실측된 길은 호출 수와 함께 observed', () => {
  assert.equal(edge('logos_api', 'acp_server').count, 182);
  assert.equal(edge('logos_api', 'acp_server').observed, true);
  assert.equal(edge('acp_server', 'llm').count, 299);
});
t('호출이 없던 길은 observed 가 아니다', () => {
  assert.equal(edge('logos_api', 'forge').observed, false);
  assert.equal(edge('logos_web', 'logos_api').observed, false);
});
t('상주 에이전트의 길은 실행 수에서 온다', () => {
  assert.equal(edge('resident_proof', 'logos_api').count, 88);
  assert.equal(edge('resident_proof', 'logos_api').observed, true);
});
t('토폴로지를 못 받았으면 수치는 null — 0 이 아니다', () => {
  const pv = pathView(ALL, null, null);
  assert.equal(pv.measured, false);
  assert.equal(pv.edges.find((e) => e.source === 'logos_api' && e.target === 'acp_server').count, null);
  assert.equal(PV.measured, true);
});
t('서비스 목록에 없는 노드는 unknown', () => {
  const pv = pathView(ALL.filter((s) => s.id !== 'forge'), TOPO, {});
  assert.equal(pv.nodes.find((n) => n.id === 'forge').status, 'unknown');
});
t('멈춘 서비스로 가는 길은 broken', () => {
  const pv = pathView(ALL.map((s) => (s.id === 'acp_server' ? svc('acp_server', 'stopped') : s)), TOPO, {});
  assert.equal(pv.edges.find((e) => e.source === 'logos_api' && e.target === 'acp_server').broken, true);
  assert.equal(edge('logos_api', 'acp_server').broken, false);
});
t('경로 밖 서비스는 따로 모인다', () => {
  assert.deepEqual(offPath(ALL).map((s) => s.id),
    ['ontology_agents', 'ontology_console', 'logosworks_api', 'logosworks_web', 'logosworks_dispatcher']);
});
t('표에 새로 생긴 서비스도 빠지지 않고 경로 밖에 나온다', () =>
  assert.ok(offPath([...ALL, svc('brand_new')]).some((s) => s.id === 'brand_new')));

console.log('\n시간별 추이');
const NOW = new Date('2026-11-19T06:20:00Z');
const TREND = [
  { hour: '2026-11-18T16:00:00+00:00', calls: 81, avg_duration_ms: 1495 },
  { hour: '2026-11-19T06:00:00+00:00', calls: 7, avg_duration_ms: 10051.1 },
  { hour: '2026-11-10T06:00:00+00:00', calls: 999, avg_duration_ms: 1 },
];
const HRS = fillHours(TREND, NOW, 24);
t('빈 시간도 채워 24칸', () => assert.equal(HRS.length, 24));
t('마지막 칸이 현재 시간대', () => { assert.equal(HRS[23].calls, 7); assert.equal(HRS[23].current, true); });
t('기록 없는 시간은 호출 0, 소요는 null', () => { assert.equal(HRS[22].calls, 0); assert.equal(HRS[22].avgMs, null); });
t('기간 밖 기록은 버린다', () => assert.ok(HRS.every((h) => h.calls !== 999)));
t('각 칸은 자기 시각을 갖는다', () => { assert.equal(HRS[9].at.toISOString(), '2026-11-18T16:00:00.000Z'); assert.equal(HRS[9].calls, 81); });
t('추이를 못 받았으면 null', () => assert.equal(fillHours(null, NOW, 24), null));

console.log('\n바쁜 에이전트');
const AG = agentBars([
  { agent_id: 'a', total_calls: 137, success_rate: 1 },
  { agent_id: 'b', total_calls: 88, success_rate: 0.966 },
  { agent_id: 'c', total_calls: 0, success_rate: 1 },
], 2);
t('호출 많은 순으로 n개', () => assert.deepEqual(AG.map((a) => a.id), ['a', 'b']));
t('막대 길이는 최댓값 대비', () => { assert.equal(AG[0].pct, 100); assert.equal(AG[1].pct, 64); });
t('성공률 100% 미만은 표시한다', () => { assert.equal(AG[1].flag, true); assert.equal(AG[0].flag, false); });
t('성공률 표기', () => { assert.equal(AG[0].rate, '100%'); assert.equal(AG[1].rate, '96.6%'); });

console.log('\n로그 분류');
t('ERROR · Traceback · Exception 은 error', () => {
  assert.equal(logLevel('2026 | ERROR | boom'), 'error');
  assert.equal(logLevel('Traceback (most recent call last):'), 'error');
  assert.equal(logLevel('ValueError: Exception raised'), 'error');
});
t('WARNING 은 warn, 나머지는 info', () => {
  assert.equal(logLevel('x | WARNING | slow'), 'warn');
  assert.equal(logLevel('INFO:     127.0.0.1 - "GET /x HTTP/1.1" 200 OK'), 'info');
});
t('요청 경로에 error 라는 글자가 있다고 오류가 아니다', () =>
  assert.equal(logLevel('INFO: "GET /api/v1/ERROR HTTP/1.1" 200 OK'), 'info'));
t('상태 확인 요청을 알아본다', () => {
  assert.equal(isHealthCheck('INFO:     127.0.0.1:62918 - "GET /health HTTP/1.1" 200 OK'), true);
  assert.equal(isHealthCheck('INFO:     127.0.0.1:62862 - "GET /api/v1/monitoring/services HTTP/1.1" 200 OK'), true);
  assert.equal(isHealthCheck('INFO:     127.0.0.1:62903 - "GET / HTTP/1.1" 200 OK'), true);
  assert.equal(isHealthCheck(' GET /api/health 200 in 12ms'), true);
});
t('보통 요청은 상태 확인이 아니다 (대조군)', () => {
  assert.equal(isHealthCheck('INFO: 127.0.0.1 - "POST /api/v1/chat/stream HTTP/1.1" 200 OK'), false);
  assert.equal(isHealthCheck('aiohttp.access - "GET /api/auto-reports HTTP/1.1" 200'), false);
});
t('실패한 상태 확인은 숨기지 않는다', () =>
  assert.equal(isHealthCheck('INFO: 127.0.0.1 - "GET /health HTTP/1.1" 500 Internal Server Error'), false));

const LOGS = [
  { service: 'api', line: 'INFO: "GET /health HTTP/1.1" 200 OK', seq: 1 },
  { service: 'acp', line: 'x | ERROR | first', seq: 2 },
  { service: 'api', line: 'INFO: "POST /api/v1/chat/stream HTTP/1.1" 200 OK', seq: 3 },
  { service: 'forge', line: 'x | WARNING | slow', seq: 4 },
  { service: 'acp', line: 'x | ERROR | second', seq: 5 },
];
t('봐야 할 것: 오류·경고만, 최신이 먼저', () => {
  const a = attention(LOGS);
  assert.deepEqual(a.items.map((x) => x.seq), [5, 4, 2]);
  assert.equal(a.errors, 2); assert.equal(a.warns, 1);
});
t('상태 확인을 숨기면 그 줄만 빠진다', () => {
  assert.deepEqual(visibleLogs(LOGS, { hideHealth: true }).map((x) => x.seq), [2, 3, 4, 5]);
  assert.equal(visibleLogs(LOGS, { hideHealth: false }).length, 5);
});
t('검색어와 서비스로 거른다', () => {
  assert.deepEqual(visibleLogs(LOGS, { query: 'SLOW' }).map((x) => x.seq), [4]);
  assert.deepEqual(visibleLogs(LOGS, { service: 'acp' }).map((x) => x.seq), [2, 5]);
});

console.log('\n박동 표기');
t('초·분 단위', () => { assert.equal(fmtAge(4), '4 s ago'); assert.equal(fmtAge(125), '2 min ago'); });
t('모르면 —', () => assert.equal(fmtAge(null), '—'));

console.log(`\n${pass} passed, ${fail.length} failed`);
if (fail.length) process.exit(1);
