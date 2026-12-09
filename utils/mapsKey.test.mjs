/**
 * mapsKey.test.mjs — 지도 키는 소스가 아니라 환경변수에서 (2026-11-19).
 *
 * 공개 저장소(logosai-web)에 키가 들어가지 않게 한다. 키 값은 .env.local(gitignore).
 * 실행: node utils/mapsKey.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

let pass = 0; const fail = [];
function t(name, fn) {
  try { fn(); console.log(`  ✅ ${name}`); pass += 1; }
  catch (e) { console.log(`  ❌ ${name}: ${e.message}`); fail.push(name); }
}

const src = readFileSync(new URL('../components/MapRenderer.tsx', import.meta.url), 'utf8');
const KEY = /AIza[0-9A-Za-z_-]{30,}/;

t('MapRenderer 에 키 문자열이 없다', () => assert.ok(!KEY.test(src)));
t('키는 NEXT_PUBLIC_GOOGLE_MAPS_API_KEY 에서 읽는다 (대조군)', () =>
  assert.ok(src.includes('process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY')));
t('키가 없으면 스크립트를 붙이지 않고 오류로 알린다', () =>
  assert.ok(/if \(!GOOGLE_MAPS_API_KEY\)[\s\S]{0,200}reject\(/.test(src)));

// 추적되는 소스 전체에 키가 없는지 (.env* 와 node_modules·.next 제외)
const root = new URL('..', import.meta.url).pathname;
const SKIP = new Set(['node_modules', '.next', '.git', 'logs']);
const hits = [];
(function walk(dir) {
  for (const n of readdirSync(dir)) {
    if (SKIP.has(n) || n.startsWith('.env')) continue;
    const p = join(dir, n); const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else if (/\.(tsx?|jsx?|mjs|json|md)$/.test(n) && s.size < 2_000_000 && KEY.test(readFileSync(p, 'utf8'))) hits.push(p.slice(root.length));
  }
})(root);
t('소스 트리 어디에도 Google 키 문자열이 없다', () => assert.deepEqual(hits, []));

console.log(`\n${pass} passed, ${fail.length} failed`);
if (fail.length) process.exit(1);
