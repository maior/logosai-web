import type { Config } from 'tailwindcss';

const config: Config = {
  // dark: 변형은 기기 설정이 아니라 고른 테마(<html data-theme>)를 따른다
  darkMode: ['selector', '[data-theme="dark"]'],
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // 전역 토큰 (app/tokens.css) — 밝은·어두운 테마가 같은 이름을 쓴다
        'sunken': 'rgb(var(--c-sunken) / <alpha-value>)',
        'surface': 'rgb(var(--c-surface) / <alpha-value>)',
        'panel': 'rgb(var(--c-panel) / <alpha-value>)',
        'raised': 'rgb(var(--c-raised) / <alpha-value>)',
        'raised-2': 'rgb(var(--c-raised-2) / <alpha-value>)',
        line: { DEFAULT: 'rgb(var(--c-line) / <alpha-value>)', soft: 'rgb(var(--c-line-soft) / <alpha-value>)', strong: 'rgb(var(--c-line-strong) / <alpha-value>)' },
        ink: { DEFAULT: 'rgb(var(--c-ink) / <alpha-value>)', strong: 'rgb(var(--c-ink-strong) / <alpha-value>)', 2: 'rgb(var(--c-ink-2) / <alpha-value>)', dim: 'rgb(var(--c-ink-dim) / <alpha-value>)', mute: 'rgb(var(--c-ink-mute) / <alpha-value>)', faint: 'rgb(var(--c-ink-faint) / <alpha-value>)', ghost: 'rgb(var(--c-ink-ghost) / <alpha-value>)' },
        'accent-ink': 'rgb(var(--c-accent-ink) / <alpha-value>)',
        'good-ink': 'rgb(var(--c-good-ink) / <alpha-value>)',
        'info-ink': 'rgb(var(--c-info-ink) / <alpha-value>)',
        'warn-ink': 'rgb(var(--c-warn-ink) / <alpha-value>)',
        'crit-ink': 'rgb(var(--c-crit-ink) / <alpha-value>)',
        primary: {
          50: '#f0f9ff',
          100: '#e0f2fe',
          200: '#bae6fd',
          300: '#7dd3fc',
          400: '#38bdf8',
          500: '#0ea5e9',
          600: '#0284c7',
          700: '#0369a1',
          800: '#075985',
          900: '#0c4a6e',
        },
      },
    },
  },
  plugins: [
    require('@tailwindcss/typography'),
  ],
};

export default config;
