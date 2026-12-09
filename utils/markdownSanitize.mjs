/**
 * 모델 출력 마크다운의 rehype 플러그인 — MessageList 의 모든 ReactMarkdown 이 이 배열을 쓴다.
 *
 * rehypeRaw 는 에이전트 답에 섞인 HTML(표, <details>, <img>, <br> …)을 그리려고 들어갔다.
 * 그런데 그 답은 검색 결과·문서·웹 페이지 글이 섞인 **모델 출력**이라 신뢰할 수 없다.
 * rehypeRaw 만 두면 <script>, on* 핸들러, <iframe>, <style>, javascript: 주소가 그대로
 * 우리 출처(origin)에서 그려진다. 그래서 바로 뒤에서 허용 목록으로 거른다.
 *
 * 허용 목록 = rehype-sanitize 기본값(GitHub 규칙): 표, details/summary, 강조, 목록, 인용,
 * 링크(http·https·mailto), 이미지(http·https·상대 경로), 코드의 `language-*` 클래스.
 * style 속성·임의 class 는 지워진다. 필요한 태그가 생기면 여기 한 곳에서만 넓힌다.
 *
 * ⚠️ 순서가 계약이다 — sanitize 는 rehypeRaw **뒤**여야 한다. 앞에 두면 원본 HTML 이
 *    아직 문자열(raw 노드)이라 거르지 못한다.
 * ⚠️ 차트 HTML(chartHtml / HtmlContent)은 이 경로가 아니다 — iframe 으로 따로 그린다.
 */
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';

const PREFIX = defaultSchema.clobberPrefix || '';

/**
 * sanitize 는 id 에 접두사를 붙여 페이지의 id 를 덮지 못하게 한다. 그러면 문서 안 링크
 * (`#fn-1`)가 가리킬 곳을 잃으므로 같은 접두사를 붙여 준다 (각주가 이것을 쓴다).
 */
function rehypePrefixHashLinks() {
  return (tree) => {
    (function walk(node) {
      const href = node.type === 'element' && node.tagName === 'a' ? node.properties?.href : undefined;
      if (typeof href === 'string' && href.length > 1 && href.startsWith('#') && !href.startsWith('#' + PREFIX)) {
        node.properties.href = '#' + PREFIX + href.slice(1);
      }
      (node.children || []).forEach(walk);
    })(tree);
  };
}

/** remark-rehype 가 id 에 접두사를 미리 붙이지 않게 한다 — sanitize 가 한 번만 붙인다. */
export const markdownRemarkRehypeOptions = { clobberPrefix: '' };

/**
 * 기본 규칙 + <style> 은 내용까지 버린다 (기본값은 태그만 벗겨 CSS 가 본문 글자로 남는다).
 */
export const markdownSanitizeSchema = {
  ...defaultSchema,
  strip: [...(defaultSchema.strip || []), 'style'],
};

/** @type {import('unified').PluggableList} */
export const markdownRehypePlugins = [rehypeRaw, [rehypeSanitize, markdownSanitizeSchema], rehypePrefixHashLinks];
