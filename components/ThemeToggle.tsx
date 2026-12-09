'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { THEME_KEY, resolveTheme, nextTheme, isThemedPath } from '@/utils/theme.mjs';

type Theme = 'light' | 'dark';

const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;
const stored = () => { try { return localStorage.getItem(THEME_KEY); } catch { return null; } };
const apply = (theme: Theme) => document.documentElement.setAttribute('data-theme', theme);

/**
 * 경로가 바뀔 때마다 테마를 다시 정한다. 토큰으로 옮기지 않은 화면은 어둡게 고정이라,
 * 밝은 채팅 화면에서 관리 화면으로 넘어가면 여기서 어둡게 되돌린다.
 */
export function ThemeSync() {
  const pathname = usePathname() || '/';
  useEffect(() => {
    apply(resolveTheme(stored(), systemDark(), isThemedPath(pathname)));
  }, [pathname]);
  return null;
}

/** 밝게 ↔ 어둡게. 고른 값은 이 브라우저에 남는다. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(null);
  useEffect(() => { setTheme(resolveTheme(stored(), systemDark())); }, []);

  const toggle = () => {
    const next = nextTheme(theme ?? 'dark') as Theme;
    try { localStorage.setItem(THEME_KEY, next); } catch { /* 저장이 막힌 브라우저 — 이번 화면에서만 바뀐다 */ }
    apply(next);
    setTheme(next);
  };

  const label = theme === 'light' ? '어둡게 보기' : '밝게 보기';
  return (
    <button type="button" onClick={toggle} title={label} aria-label={label}
      className="p-2 text-ink-mute hover:text-ink-2 transition-colors">
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        {theme === 'light' ? (
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" />
        ) : (
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 3v2m0 14v2m9-9h-2M5 12H3m15.4-6.4L17 7M7 17l-1.4 1.4m12.8 0L17 17M7 7 5.6 5.6M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
        )}
      </svg>
    </button>
  );
}
