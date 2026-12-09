/**
 * 테마(밝게·어둡게) — 판정. 순수 함수.
 *
 * 색은 app/tokens.css 의 토큰이 정하고, 여기서는 "어느 테마인가"만 정한다.
 * 아직 토큰으로 옮기지 않은 화면(관리·모니터링·문서 등)은 어두운 색을 직접 쓰고 있어서
 * 밝은 테마에서 글자가 안 보인다. 그래서 옮긴 경로에서만 테마를 따르고 나머지는 어둡게 고정한다.
 */

export const THEME_KEY = 'logos.theme';

/** 토큰으로 옮긴 경로. 여기에 든 경로에서만 밝은 테마가 켜진다. */
export const THEMED_PATHS = ['/'];

/** 색을 토큰으로만 쓰는 파일 — theme.test.mjs 가 원색 클래스가 없는지 본다. */
export const SHELL_FILES = [
  'app/page.tsx',
  'components/ChatView.tsx',
  'components/ChatInput.tsx',
  'components/MessageList.tsx',
  'components/AppSidebar.tsx',
  'components/SimpleStreamingIndicator.tsx',
  'components/InteractionDialog.tsx',
  'components/MemoryPanel.tsx',
  'components/FeedbackButtons.tsx',
  'components/ArtifactCard.tsx',
  'components/ShoppingResults.tsx',
  'components/ThemeToggle.tsx',
  'components/run/RunTrace.tsx',
  'components/run/WorkPanel.tsx',
  'components/run/FlowGraph.tsx',
  'components/run/GraphStats.tsx',
];

/**
 * @param {string|null|undefined} stored  사용자가 고른 값
 * @param {boolean} systemDark            기기 설정이 어두운 쪽인가
 * @param {boolean} [themed]              이 경로가 토큰으로 옮겨졌는가
 * @returns {'light'|'dark'}
 */
export function resolveTheme(stored, systemDark, themed = true) {
  if (!themed) return 'dark';
  if (stored === 'light' || stored === 'dark') return stored;
  return systemDark ? 'dark' : 'light';
}

/** @param {'light'|'dark'} theme */
export function nextTheme(theme) {
  return theme === 'dark' ? 'light' : 'dark';
}

/** @param {string} pathname */
export function isThemedPath(pathname) {
  return THEMED_PATHS.includes(pathname);
}

/**
 * 첫 그림 전에 <head> 에서 도는 스크립트 — 깜빡임 없이 테마를 정한다.
 * resolveTheme 과 같은 규칙을 문자열로 한 번 더 적은 것이다(모듈을 불러올 수 없는 자리).
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var s=localStorage.getItem(${JSON.stringify(THEME_KEY)});`
  + `var themed=${JSON.stringify(THEMED_PATHS)}.indexOf(location.pathname)>=0;`
  + `var d=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;`
  + `var t=!themed?'dark':(s==='light'||s==='dark')?s:(d?'dark':'light');`
  + `document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;
