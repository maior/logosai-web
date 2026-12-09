'use client';

import { SessionProvider } from 'next-auth/react';
import { ThemeSync } from '@/components/ThemeToggle';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <ThemeSync />
      {children}
    </SessionProvider>
  );
}
