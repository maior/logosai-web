'use client';

import { useEffect, useState } from 'react';
import { signIn } from 'next-auth/react';
import { LandingPage } from '@/components/landing/LandingPage';
import { checkHealth } from '@/utils/api';

/** 소개 화면을 로그인 여부와 상관없이 보는 주소. '/' 는 로그인하면 채팅으로 바뀐다. */
export default function Landing() {
  const [connected, setConnected] = useState(false);
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    let alive = true;
    checkHealth().then((ok) => { if (alive) { setConnected(!!ok); setChecking(false); } })
      .catch(() => { if (alive) { setConnected(false); setChecking(false); } });
    return () => { alive = false; };
  }, []);
  return <LandingPage onSignIn={() => signIn('google', { callbackUrl: '/' })} isConnected={connected} isCheckingConnection={checking} />;
}
