/**
 * 스트림·인터랙션 요청의 인증 헤더 배선 시험 (소스 정적 확인).
 * 헤더 내용 자체는 authHeaders.test.mjs 가 본다 — 여기서는 "그 함수를 실제로 쓰는가"만.
 * 실행: node utils/streamAuthWiring.test.mjs
 */
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }
const src = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

/** `marker` 가 든 fetch 호출의 headers 객체 본문. */
function headersOf(source, marker) {
  const at = source.indexOf(marker);
  assert.ok(at >= 0, `fetch 를 찾지 못했다: ${marker}`);
  const h = source.indexOf('headers:', at);
  assert.ok(h >= 0 && h - at < 200, 'headers 가 없다');
  const open = source.indexOf('{', h);
  return source.slice(open, source.indexOf('}', open) + 1);
}

t('api.ts: getHeaders 는 authHeaders 한 곳에서 만든다 (전제)', () => {
  const s = src('./api.ts');
  assert.match(s, /export function getHeaders\(\)/);
  assert.match(s, /\.\.\.authHeaders\(tokenManager\.getToken\(\), tokenManager\.getEmail\(\)\)/);
});

t('streaming.ts: /chat/stream 요청이 getHeaders() 를 편다', () => {
  const s = src('./streaming.ts');
  assert.match(s, /import \{[^}]*\bgetHeaders\b[^}]*\} from ['"](\.\/api|@\/utils\/api)['"]/);
  const h = headersOf(s, '`${API_BASE}/chat/stream`');
  assert.match(h, /\.\.\.getHeaders\(\)/);
});
t('streaming.ts: SSE 헤더는 그대로 남는다 (인증 헤더가 덮지 않는다)', () => {
  const h = headersOf(src('./streaming.ts'), '`${API_BASE}/chat/stream`');
  assert.match(h, /'Accept': 'text\/event-stream'/);
  assert.match(h, /'Cache-Control': 'no-cache'/);
  assert.ok(h.indexOf('...getHeaders()') < h.indexOf("'Accept'"), 'getHeaders 가 뒤에 오면 SSE 헤더를 덮을 수 있다');
});
t('streaming.ts: 헤더를 손으로 복제하지 않는다', () => {
  const s = src('./streaming.ts');
  assert.ok(!/['"]X-User-Email['"]\s*:/.test(s));
  assert.ok(!/['"]Authorization['"]\s*:/.test(s));
});

t('InteractionDialog.tsx: 응답 POST 가 getHeaders() 를 쓴다', () => {
  const s = src('../components/InteractionDialog.tsx');
  assert.match(s, /import \{[^}]*\bgetHeaders\b[^}]*\} from '@\/utils\/api'/);
  const at = s.indexOf('`${API_BASE}/interaction/${interaction.requestId}`');
  assert.ok(at >= 0);
  const call = s.slice(at, s.indexOf('});', at));
  assert.match(call, /headers:\s*getHeaders\(\)/);
  assert.match(call, /method: 'POST'/);
});

console.log(`streamAuthWiring: ${pass} passed, ${fail.length} failed`);
if (fail.length) { console.error(fail.join('\n')); process.exit(1); }
