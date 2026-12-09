/**
 * 테마(밝게·어둡게) — 판정(순수 함수) + 토큰 정의 + 배선 시험.
 * 실행: node utils/theme.test.mjs
 *
 * 1. 고른 테마가 있으면 그것, 없으면 기기 설정을 따른다. 모르는 값은 버린다.
 * 2. 토큰은 밝은 쪽과 어두운 쪽에 똑같은 이름으로 다 정의돼 있다(한쪽에만 있으면 그 테마에서 글자가 안 보인다).
 * 3. Tailwind 설정이 가리키는 토큰은 실제로 있다.
 * 4. 채팅 화면 부품은 색을 토큰으로만 쓴다.
 */
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveTheme, nextTheme, THEME_KEY, THEME_BOOT_SCRIPT, SHELL_FILES } from './theme.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }
const src = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

t('고른 테마가 기기 설정보다 먼저다', () => {
  assert.strictEqual(resolveTheme('light', true), 'light');
  assert.strictEqual(resolveTheme('dark', false), 'dark');
});
t('고른 것이 없으면 기기 설정을 따른다', () => {
  assert.strictEqual(resolveTheme(null, true), 'dark');
  assert.strictEqual(resolveTheme(null, false), 'light');
  assert.strictEqual(resolveTheme(undefined, true), 'dark');
});
t('모르는 저장값은 버린다', () => {
  assert.strictEqual(resolveTheme('purple', false), 'light');
  assert.strictEqual(resolveTheme('', true), 'dark');
});
t('전환은 밝게 ↔ 어둡게', () => {
  assert.strictEqual(nextTheme('dark'), 'light');
  assert.strictEqual(nextTheme('light'), 'dark');
});
t('첫 그림 전에 도는 스크립트가 같은 저장 키와 같은 속성을 쓴다', () => {
  assert.ok(THEME_BOOT_SCRIPT.includes(JSON.stringify(THEME_KEY)));
  assert.ok(THEME_BOOT_SCRIPT.includes('data-theme'));
  assert.ok(src('../app/layout.tsx').includes('THEME_BOOT_SCRIPT'));
});

const css = src('../app/tokens.css');
const block = (re) => { const m = css.match(re); assert.ok(m, `블록 없음: ${re}`); return m[1]; };
const names = (body) => [...body.matchAll(/--(c-[a-z0-9-]+)\s*:/g)].map((m) => m[1]).sort();
const light = names(block(/:root\s*\{([^}]*)\}/));
const darkPicked = names(block(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/));
const darkSystem = names(block(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}/));

t('토큰이 밝은 쪽·고른 어두운 쪽·기기 어두운 쪽에 같은 이름으로 있다', () => {
  assert.ok(light.length >= 12, `토큰 ${light.length}개`);
  assert.deepStrictEqual(darkPicked, light);
  assert.deepStrictEqual(darkSystem, light);
});
t('토큰 값은 투명도를 줄 수 있는 세 숫자 꼴이다', () => {
  for (const m of css.matchAll(/--c-[a-z0-9-]+\s*:\s*([^;]+);/g)) assert.match(m[1].trim(), /^\d{1,3} \d{1,3} \d{1,3}$/, m[0]);
});
t('Tailwind 설정이 가리키는 토큰은 전부 정의돼 있다', () => {
  const used = [...src('../tailwind.config.ts').matchAll(/var\(--(c-[a-z0-9-]+)\)/g)].map((m) => m[1]);
  assert.ok(used.length >= 12);
  for (const u of used) assert.ok(light.includes(u), `정의 없는 토큰 ${u}`);
});
t('바탕과 글자색을 토큰으로 칠한다', () => {
  const g = src('../app/globals.css');
  assert.ok(g.includes("@import './tokens.css'") || src('../app/layout.tsx').includes('tokens.css'));
  assert.ok(/background:\s*rgb\(var\(--c-surface\)\)/.test(g) && /color:\s*rgb\(var\(--c-ink\)\)/.test(g));
});
t('채팅 화면 부품에 회색 계열 원색 클래스가 남아 있지 않다', () => {
  assert.ok(SHELL_FILES.length >= 6);
  for (const f of SHELL_FILES) {
    const left = [...src('../' + f).matchAll(/\b(?:bg|text|border|ring|divide|placeholder|from|to|via)-(?:slate|gray|zinc)-\d{2,3}\b/g)].map((m) => m[0]);
    assert.deepStrictEqual([...new Set(left)], [], f);
  }
});
t('대조군: 손대지 않은 화면에는 원색 클래스가 있다 (검사가 실제로 찾는다)', () => {
  assert.ok(/\bbg-slate-\d{3}\b/.test(src('../components/landing/LandingPage.tsx')));
});

if (fail.length) { console.error(`theme: ${pass} 통과, ${fail.length} 실패`); for (const f of fail) console.error('  ✗ ' + f); process.exit(1); }
console.log(`theme: ${pass} 통과`);
