/**
 * logView.test.mjs — System Monitor 로그 화면의 판정 (2026-11-19).
 *
 * 한 줄을 시각·레벨·출처·메시지·HTTP 로 나눈다. 실측 줄(acp·api·forge 로그)을 그대로 쓴다.
 * 실행: node utils/logView.test.mjs
 */
import assert from 'node:assert/strict';
import {
  parseLogLine, collapseRepeats, logCounts, filterLogs, groupAttention, highlightParts, statusClass,
  parseFilter, highlightTerms,
} from './logView.mjs';

let pass = 0; const fail = [];
function t(name, fn) {
  try { fn(); console.log(`  ✅ ${name}`); pass += 1; }
  catch (e) { console.log(`  ❌ ${name}: ${e.message}`); fail.push(name); }
}

const LOGURU = '2026-11-19 22:26:45.696 | INFO     | acp_modules.request_handlers:handle_request:49 - 새로운 요청 수신';
const LOGURU_ERR = '2026-11-19 18:55:53.194 | ERROR    | logosai.agent_collaboration:_load_agents_config:249 - 에이전트 설정 로드 실패: boom';
const LOGURU_DEBUG = '2026-11-19 20:48:26.472 | DEBUG    | logosai.utils.llm_client:_call_google:1656 - Google API 응답 성공: 147 chars';
const PYLOG_ACCESS = '2026-11-19 22:26:16,371 - aiohttp.access - INFO - ::1 [19/Nov/2026:22:26:16 +0900] "POST /mcp HTTP/1.1" 404 174 "-" "python-requests/2.32.5"';
const PYLOG_WARN = '2026-11-19 22:30:01,002 - ontology.planner - WARNING - plan rejected';
const UVICORN = 'INFO:     127.0.0.1:63995 - "OPTIONS /api/v1/sessions HTTP/1.1" 200 OK';
const UVICORN_500 = 'INFO:     127.0.0.1:1 - "POST /api/v1/chat/stream HTTP/1.1" 500 Internal Server Error';
const PLAIN = 'Failed to fetch agents from ACP: Cannot connect to host localhost:8899';
const TRACE = 'Traceback (most recent call last):';

console.log('\n한 줄 나누기');
t('loguru: 시각·레벨·출처·메시지', () => {
  const p = parseLogLine(LOGURU);
  assert.equal(p.time, '22:26:45');
  assert.equal(p.level, 'info');
  assert.equal(p.source, 'acp_modules.request_handlers:handle_request:49');
  assert.equal(p.message, '새로운 요청 수신');
  assert.equal(p.http, null);
});
t('loguru ERROR·DEBUG 는 적힌 레벨 그대로', () => {
  assert.equal(parseLogLine(LOGURU_ERR).level, 'error');
  assert.equal(parseLogLine(LOGURU_DEBUG).level, 'debug');
});
t('적힌 레벨이 INFO 면 메시지에 Error: 가 있어도 info — 저자의 판정을 따른다', () =>
  assert.equal(parseLogLine('2026-11-19 22:00:00.000 | INFO     | m:f:1 - retry after ValueError: x').level, 'info'));
t('python logging: 이름이 출처, WARNING 은 warn', () => {
  const p = parseLogLine(PYLOG_WARN);
  assert.deepEqual([p.time, p.level, p.source, p.message], ['22:30:01', 'warn', 'ontology.planner', 'plan rejected']);
});
t('aiohttp 접근 로그에서 HTTP 를 꺼낸다', () => {
  const p = parseLogLine(PYLOG_ACCESS);
  assert.deepEqual(p.http, { method: 'POST', path: '/mcp', status: 404 });
  assert.equal(p.source, 'aiohttp.access');
});
t('uvicorn 접근 로그: 시각은 없고 HTTP 는 있다', () => {
  const p = parseLogLine(UVICORN);
  assert.equal(p.time, '');
  assert.equal(p.level, 'info');
  assert.deepEqual(p.http, { method: 'OPTIONS', path: '/api/v1/sessions', status: 200 });
});
t('5xx 응답은 레벨이 INFO 로 적혀도 error', () => assert.equal(parseLogLine(UVICORN_500).level, 'error'));
t('꾸밈 없는 줄은 내용으로 판정 (Traceback 은 error, 그냥 문장은 info)', () => {
  assert.equal(parseLogLine(TRACE).level, 'error');
  assert.equal(parseLogLine('- Local:         http://localhost:8010').level, 'info');
  assert.equal(parseLogLine(PLAIN).message, PLAIN);
});
t('꾸밈 없는 줄의 경고 표시(⚠ · Warning:)는 warn', () => {
  assert.equal(parseLogLine(' ⚠ Warning: Next.js inferred your workspace root').level, 'warn');
  assert.equal(parseLogLine('⚠️ ACP sync skipped (unreachable)').level, 'warn');
  assert.equal(parseLogLine('- Network: http://192.168.0.1:8010').level, 'info');
});
t('빈 줄·undefined 도 견딘다', () => {
  assert.equal(parseLogLine('').message, '');
  assert.equal(parseLogLine(undefined).level, 'info');
});
t('상태 코드 등급', () => {
  assert.deepEqual([200, 304, 404, 503].map(statusClass), ['ok', 'redirect', 'client', 'server']);
});

console.log('\n반복 접기');
const E = (seq, service, line) => ({ seq, service, line });
t('연속된 같은 메시지는 하나로 접고 횟수를 센다 (시각만 달라도 같다)', () => {
  const rows = collapseRepeats([
    E(1, 'acp', '2026-11-19 22:00:00.000 | INFO     | m:f:1 - ping'),
    E(2, 'acp', '2026-11-19 22:00:05.000 | INFO     | m:f:1 - ping'),
    E(3, 'acp', '2026-11-19 22:00:09.000 | INFO     | m:f:1 - pong'),
  ]);
  assert.deepEqual(rows.map((r) => r.count), [2, 1]);
  assert.equal(rows[0].seq, 2, '접힌 행은 최신 줄을 대표로 쓴다');
  assert.equal(rows[0].firstTime, '22:00:00');
});
t('서비스가 다르면 같은 메시지라도 접지 않는다 (대조군)', () =>
  assert.equal(collapseRepeats([E(1, 'acp', 'x'), E(2, 'api', 'x')]).length, 2));
t('사이에 다른 줄이 끼면 접지 않는다', () =>
  assert.equal(collapseRepeats([E(1, 'acp', 'x'), E(2, 'acp', 'y'), E(3, 'acp', 'x')]).length, 3));

console.log('\n건수·필터');
const LOGS = [E(1, 'acp', LOGURU), E(2, 'acp', LOGURU_ERR), E(3, 'api', UVICORN), E(4, 'api', LOGURU_DEBUG), E(5, 'forge', PYLOG_WARN),
  E(6, 'api', 'INFO:     127.0.0.1:1 - "GET /health HTTP/1.1" 200 OK')];
t('서비스별·레벨별 건수', () => {
  const c = logCounts(LOGS);
  assert.deepEqual(c.service, { acp: 2, api: 3, forge: 1 });
  assert.deepEqual(c.level, { error: 1, warn: 1, info: 3, debug: 1 });
});
t('서비스를 끄면 그 서비스 줄이 빠진다', () =>
  assert.deepEqual(filterLogs(LOGS, { services: new Set(['acp']) }).map((x) => x.seq), [1, 2]));
t('레벨 필터는 그 레벨 이상만 (warn → warn+error)', () => {
  assert.deepEqual(filterLogs(LOGS, { minLevel: 'warn' }).map((x) => x.seq), [2, 5]);
  assert.deepEqual(filterLogs(LOGS, { minLevel: 'error' }).map((x) => x.seq), [2]);
  assert.equal(filterLogs(LOGS, { minLevel: 'debug' }).length, 6, '대조군: debug 는 전부');
});
t('기본(info)은 debug 를 숨긴다', () => assert.ok(!filterLogs(LOGS, {}).some((x) => x.seq === 4)));
t('상태 확인 요청 숨기기', () => assert.ok(!filterLogs(LOGS, { hideHealth: true }).some((x) => x.seq === 6)));
t('검색은 대소문자 무시', () => assert.deepEqual(filterLogs(LOGS, { query: 'SESSIONS' }).map((x) => x.seq), [3]));

console.log('\n봐야 할 것');
t('같은 오류는 묶어서 횟수와 마지막 시각, 최신이 먼저', () => {
  const g = groupAttention([
    E(1, 'acp', LOGURU_ERR), E(2, 'acp', LOGURU), E(3, 'acp', LOGURU_ERR.replace('18:55:53', '19:01:02')), E(4, 'forge', PYLOG_WARN),
  ]);
  assert.equal(g.errors, 2); assert.equal(g.warns, 1);
  assert.deepEqual(g.groups.map((x) => [x.level, x.count]), [['warn', 1], ['error', 2]]);
  assert.equal(g.groups[1].lastTime, '19:01:02');
});
t('오류가 없으면 빈 목록 (info 는 세지 않는다)', () => {
  const g = groupAttention([E(1, 'acp', LOGURU)]);
  assert.deepEqual([g.errors, g.warns, g.groups.length], [0, 0, 0]);
});

console.log('\n검색어 강조');
t('일치 부분을 나눈다 (대소문자 무시)', () =>
  assert.deepEqual(highlightParts('Get /Health ok', 'health'), [{ text: 'Get /', hit: false }, { text: 'Health', hit: true }, { text: ' ok', hit: false }]));
t('검색어가 없으면 통째로', () => assert.deepEqual(highlightParts('abc', ''), [{ text: 'abc', hit: false }]));
t('정규식 특수문자도 글자로 찾는다', () => assert.equal(highlightParts('a (b) c', '(b)').filter((p) => p.hit).length, 1));

console.log('\n필터 문법');
t('여러 단어는 모두 들어 있어야 한다 (AND)', () => {
  assert.deepEqual(filterLogs(LOGS, { query: 'GET health', hideHealth: false }).map((x) => x.seq), [6]);
  assert.deepEqual(filterLogs(LOGS, { query: 'GET nothing-here' }).map((x) => x.seq), []);
});
t('-단어 는 빼기', () => assert.ok(!filterLogs(LOGS, { query: '-OPTIONS' }).some((x) => x.seq === 3)));
t('따옴표는 구절 그대로', () => {
  assert.deepEqual(filterLogs(LOGS, { query: '"plan rejected"' }).map((x) => x.seq), [5]);
  assert.deepEqual(filterLogs(LOGS, { query: '"rejected plan"' }).length, 0);
});
t('svc: 는 서비스로 좁힌다 (여러 개 쉼표)', () => {
  assert.deepEqual(filterLogs(LOGS, { query: 'svc:forge' }).map((x) => x.seq), [5]);
  assert.deepEqual(filterLogs(LOGS, { query: 'svc:acp,forge' }).map((x) => x.seq), [1, 2, 5]);
});
t('level: 은 그 레벨 이상', () => assert.deepEqual(filterLogs(LOGS, { query: 'level:warn' }).map((x) => x.seq), [2, 5]));
t('status: 는 코드 또는 등급(5xx)', () => {
  const L = [...LOGS, E(7, 'api', UVICORN_500), E(8, 'acp', PYLOG_ACCESS)];
  assert.deepEqual(filterLogs(L, { query: 'status:5xx' }).map((x) => x.seq), [7]);
  assert.deepEqual(filterLogs(L, { query: 'status:404' }).map((x) => x.seq), [8]);
  assert.deepEqual(filterLogs(L, { query: 'status:4xx,5xx' }).map((x) => x.seq), [7, 8]);
});
t('path: 는 HTTP 경로 앞부분', () => assert.deepEqual(filterLogs(LOGS, { query: 'path:/api/v1/sess' }).map((x) => x.seq), [3]));
t('모르는 키:값 은 그냥 단어로 찾는다 (사라지지 않게)', () => {
  const f = parseFilter('foo:bar');
  assert.deepEqual(f.include, ['foo:bar']);
});
t('parseFilter 는 칩으로 쓸 조건 목록을 준다', () => {
  const f = parseFilter('svc:acp -health "a b" level:error x');
  assert.deepEqual(f.chips.map((c) => c.raw), ['svc:acp', '-health', '"a b"', 'level:error', 'x']);
  assert.deepEqual(f.include, ['a b', 'x']);
  assert.deepEqual(f.exclude, ['health']);
});
t('빈 필터는 아무것도 막지 않는다 (대조군)', () => assert.equal(filterLogs(LOGS, { query: '   ' }).length, 5));
t('여러 단어 강조', () => assert.deepEqual(highlightTerms('GET /health ok', ['get', 'ok']).filter((p) => p.hit).map((p) => p.text), ['GET', 'ok']));

console.log(`\n${pass} passed, ${fail.length} failed`);
if (fail.length) process.exit(1);
