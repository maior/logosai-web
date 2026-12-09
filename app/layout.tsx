import type { Metadata } from 'next';
import { Providers } from './providers';
import { THEME_BOOT_SCRIPT } from '@/utils/theme.mjs';
import './globals.css';

export const metadata: Metadata = {
  title: 'LogosAI - Intelligent Multi-Agent System',
  description: 'LogosAI Intelligent Multi-Agent AI System',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* 첫 그림 전에 테마를 정한다 — 밝은 화면이 어둡게 번쩍였다 바뀌지 않게 */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="antialiased">
        <Providers>
          {children}
        </Providers>
      </body>
    </html>
  );
}
