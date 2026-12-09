/**
 * 모델 출력 마크다운의 HTML 정화 시험 — MessageList 와 같은 플러그인 배열을 그대로 돌린다.
 * 실행: node utils/markdownSanitize.test.mjs
 */
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import { markdownRehypePlugins, markdownRemarkRehypeOptions } from './markdownSanitize.mjs';

let pass = 0;
const fail = [];
function t(name, fn) { try { fn(); pass++; } catch (e) { fail.push(`${name}: ${e.message}`); } }

/** react-markdown 과 같은 순서: remark → remark-rehype(원본 HTML 통과) → rehype 플러그인. */
function render(md) {
  const p = unified().use(remarkParse).use(remarkGfm)
    .use(remarkRehype, { ...markdownRemarkRehypeOptions, allowDangerousHtml: true })
    .use(markdownRehypePlugins);
  return p.runSync(p.parse(md));
}
function all(tree) {
  const out = [];
  (function walk(n) { if (n.type === 'element') out.push(n); (n.children || []).forEach(walk); })(tree);
  return out;
}
const tags = (tree) => all(tree).map((n) => n.tagName);
const find = (tree, tag) => all(tree).filter((n) => n.tagName === tag);
const text = (n) => n.type === 'text' ? n.value : (n.children || []).map(text).join('');
const propsDump = (tree) => JSON.stringify(all(tree).map((n) => n.properties));

// ── 막힌다 ──
t('script 는 태그도 내용도 남지 않는다', () => {
  const tree = render('안녕\n\n<script>alert(1)</script>\n\n끝');
  assert.ok(!tags(tree).includes('script'));
  assert.ok(!text(tree).includes('alert(1)'));
  assert.ok(text(tree).includes('안녕') && text(tree).includes('끝'), '주변 본문은 남는다');
});
t('이벤트 핸들러 속성은 지워지고 요소는 남는다', () => {
  const tree = render('<img src="https://example.com/a.png" onerror="alert(1)" alt="그림">\n\n<div onclick="alert(2)">본문</div>');
  assert.ok(!/onerror|onclick|alert/i.test(propsDump(tree)));
  const img = find(tree, 'img')[0];
  assert.ok(img, 'img 는 남아야 한다');
  assert.strictEqual(img.properties.src, 'https://example.com/a.png');
  assert.strictEqual(img.properties.alt, '그림');
  assert.strictEqual(text(find(tree, 'div')[0]), '본문');
});
t('iframe·object·embed·form 은 남지 않는다', () => {
  const tree = render('<iframe src="https://example.com"></iframe>\n\n<object data="x"></object><embed src="x">\n\n<form action="https://example.com"><input name="pw"></form>');
  for (const tag of ['iframe', 'object', 'embed', 'form']) assert.ok(!tags(tree).includes(tag), tag);
});
t('style 태그와 style 속성은 남지 않는다', () => {
  const tree = render('<style>body{display:none}</style>\n\n<p style="position:fixed;inset:0">덮기</p>');
  assert.ok(!tags(tree).includes('style'));
  assert.ok(!text(tree).includes('display:none'));
  assert.ok(!/style|position/i.test(propsDump(tree)));
  assert.ok(text(tree).includes('덮기'));
});
t('javascript: 주소는 링크·이미지에서 지워진다 (마크다운 문법·원본 HTML 둘 다)', () => {
  const tree = render('[눌러](javascript:alert(1))\n\n<a href="javascript:alert(2)">원본</a>\n\n<img src="javascript:alert(3)">');
  assert.ok(!/javascript:/i.test(propsDump(tree)));
  assert.ok(text(tree).includes('눌러') && text(tree).includes('원본'), '링크 글자는 남는다');
});

// ── 허용되는 것은 통과한다 ──
t('GFM 표 (정렬 포함)', () => {
  const tree = render('| 이름 | 값 |\n|:--|--:|\n| a | 1 |');
  for (const tag of ['table', 'thead', 'tbody', 'tr', 'th', 'td']) assert.ok(tags(tree).includes(tag), tag);
  assert.strictEqual(find(tree, 'td')[1].properties.align, 'right');
});
t('원본 HTML 표·details·줄바꿈·위아래 첨자', () => {
  const tree = render('<details><summary>더 보기</summary>\n\n숨은 내용\n\n</details>\n\n<table><tr><td>칸</td></tr></table>\n\nH<sub>2</sub>O x<sup>2</sup> 줄<br>바꿈');
  for (const tag of ['details', 'summary', 'table', 'td', 'sub', 'sup', 'br']) assert.ok(tags(tree).includes(tag), tag);
  assert.ok(text(tree).includes('숨은 내용'));
});
t('강조·목록·인용·제목·취소선', () => {
  const tree = render('# 제목\n\n**굵게** *기울임* ~~취소~~\n\n- 하나\n- 둘\n\n> 인용\n\n<strong>원본 굵게</strong> <span>구간</span>');
  for (const tag of ['h1', 'strong', 'em', 'del', 'ul', 'li', 'blockquote', 'span']) assert.ok(tags(tree).includes(tag), tag);
});
t('http(s)·mailto 링크와 https 이미지', () => {
  const tree = render('[문서](https://example.com/doc) <a href="mailto:a@example.com">메일</a>\n\n![그림](https://example.com/a.png)\n\n<img src="https://example.com/b.png" width="80" alt="b">');
  const hrefs = find(tree, 'a').map((a) => a.properties.href);
  assert.deepStrictEqual(hrefs, ['https://example.com/doc', 'mailto:a@example.com']);
  const imgs = find(tree, 'img');
  assert.strictEqual(imgs.length, 2);
  assert.strictEqual(imgs[1].properties.src, 'https://example.com/b.png');
  assert.strictEqual(String(imgs[1].properties.width), '80');
});
t('코드 블록의 언어 클래스가 남는다 (구문 강조가 이걸 읽는다)', () => {
  const tree = render('```python\nprint(1)\n```\n\n`inline`');
  const code = find(tree, 'code');
  assert.ok(code.some((c) => (c.properties.className || []).includes('language-python')));
  assert.ok(text(tree).includes('print(1)'));
});
t('코드 블록 안의 <script> 글자는 코드로 남는다 (실행 요소가 아니다)', () => {
  const tree = render('```html\n<script>alert(1)</script>\n```');
  assert.ok(!tags(tree).includes('script'));
  assert.ok(text(tree).includes('<script>alert(1)</script>'));
});
t('GFM 할 일 목록의 체크박스', () => {
  const tree = render('- [x] 끝남\n- [ ] 남음');
  const boxes = find(tree, 'input');
  assert.strictEqual(boxes.length, 2);
  assert.ok(boxes.every((b) => b.properties.type === 'checkbox' && b.properties.disabled === true));
});
t('각주: 참조 링크가 실제로 있는 id 를 가리킨다 (접두사가 두 번 붙지 않는다)', () => {
  const tree = render('본문[^1]\n\n[^1]: 각주 내용');
  const ids = new Set(all(tree).map((n) => n.properties.id).filter(Boolean));
  const hashes = find(tree, 'a').map((a) => String(a.properties.href)).filter((h) => h.startsWith('#'));
  assert.ok(hashes.length >= 2, '각주 링크가 없다');
  for (const h of hashes) assert.ok(ids.has(h.slice(1)), `${h} 가 가리키는 id 가 없다`);
  assert.ok([...ids].every((id) => id.startsWith('user-content-') && !id.startsWith('user-content-user-content-')));
});
t('원본 HTML 의 id 는 접두사가 붙는다 (페이지의 id 를 덮지 못한다)', () => {
  const tree = render('<div id="__next">가짜</div>');
  assert.strictEqual(find(tree, 'div')[0].properties.id, 'user-content-__next');
});

// ── 배선: MessageList 의 모든 ReactMarkdown 이 이 배열을 쓴다 ──
t('MessageList.tsx: rehypeRaw 를 단독으로 쓰는 곳이 없다', () => {
  const s = readFileSync(fileURLToPath(new URL('../components/MessageList.tsx', import.meta.url)), 'utf8');
  const uses = s.match(/<ReactMarkdown\b/g) || [];
  assert.ok(uses.length >= 3, 'ReactMarkdown 사용처를 찾지 못했다');
  assert.strictEqual((s.match(/rehypePlugins=\{markdownRehypePlugins\}/g) || []).length, uses.length);
  assert.strictEqual((s.match(/remarkRehypeOptions=\{markdownRemarkRehypeOptions\}/g) || []).length, uses.length);
  assert.ok(!/rehypePlugins=\{\[/.test(s), '플러그인 배열을 손으로 다시 적은 곳이 있다');
  assert.ok(!/rehypeRaw/.test(s), 'rehypeRaw 직접 import 가 남아 있다');
});

console.log(`markdownSanitize: ${pass} passed, ${fail.length} failed`);
if (fail.length) { console.error(fail.join('\n')); process.exit(1); }
