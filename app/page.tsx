'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSession, signIn, signOut } from 'next-auth/react';
import { ChatView } from '@/components/ChatView';
import { AppSidebar } from '@/components/AppSidebar';
import { MemoryPanel } from '@/components/MemoryPanel';
import { LandingPage } from '@/components/landing/LandingPage';
import { checkHealth, getSessions, getSession, getHeaders, renameSession, tokenManager } from '@/utils/api';
import { Session, Message as ApiMessage } from '@/types';
import { parseAdminEmails, hasAdminAccess } from '@/utils/adminAccess.mjs';

const ADMIN_EMAILS = parseAdminEmails(process.env.NEXT_PUBLIC_ADMIN_EMAILS);

// Auth mode from environment
const AUTH_MODE = process.env.AUTH_MODE || process.env.NEXT_PUBLIC_AUTH_MODE || 'team';
const PERSONAL_EMAIL = process.env.PERSONAL_USER_EMAIL || process.env.NEXT_PUBLIC_PERSONAL_USER_EMAIL || '';

export default function Home() {
  const { data: session, status } = useSession();
  const [isConnected, setIsConnected] = useState(false);
  const [isCheckingConnection, setIsCheckingConnection] = useState(true);

  // Personal mode: create a fake session object
  const isPersonalMode = AUTH_MODE === 'personal' && PERSONAL_EMAIL;
  const effectiveSession = isPersonalMode
    ? { user: { email: PERSONAL_EMAIL, name: PERSONAL_EMAIL.split('@')[0], image: null } }
    : session;
  const effectiveStatus = isPersonalMode ? 'authenticated' : status;

  // Conversation state
  const [sessions, setSessions] = useState<Session[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | undefined>();
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);

  // Key to force ChatView remount when session changes
  const [chatKey, setChatKey] = useState(0);

  // Check server connection
  useEffect(() => {
    const checkConnection = async () => {
      setIsCheckingConnection(true);
      try {
        await checkHealth();
        setIsConnected(true);
      } catch {
        setIsConnected(false);
      }
      setIsCheckingConnection(false);
    };

    checkConnection();
    const interval = setInterval(checkConnection, 30000);
    return () => clearInterval(interval);
  }, []);

  // Store email when session is available
  const userEmail = effectiveSession?.user?.email;
  useEffect(() => {
    if (userEmail) {
      tokenManager.setEmail(userEmail);
    }
  }, [userEmail]);

  // Load sessions once on login (not on every tab focus)
  useEffect(() => {
    if (!userEmail) return;

    const loadSessions = async () => {
      setIsLoadingSessions(true);
      try {
        const sessionList = await getSessions();
        setSessions(sessionList);
      } catch (err) {
        console.error('[Home] Failed to load sessions:', err);
      }
      setIsLoadingSessions(false);
    };

    loadSessions();
  }, [userEmail]);

  // Handle session selection
  const handleSelectSession = useCallback(async (selectedSession: Session) => {
    setCurrentSessionId(selectedSession.id);
    setChatKey((k) => k + 1); // Force ChatView remount
  }, []);

  // Handle new conversation - just reset to empty state, don't create session yet
  // Session will be created automatically when user sends first message
  const handleNewSession = useCallback(() => {
    setCurrentSessionId(undefined);  // Clear current session
    setChatKey((k) => k + 1);        // Reset ChatView to empty state
  }, []);

  // Handle session created from chat (first message)
  // This is called when user sends their first message and a new session is auto-created
  // We should NOT remount ChatView here - just update the sidebar
  const handleSessionCreated = useCallback(async (newSessionId: string) => {
    // Skip if this is already the current session
    if (currentSessionId === newSessionId) {
      console.log('[Home] Session already current, just updating sidebar:', newSessionId);
    } else {
      console.log('[Home] New session created from chat:', newSessionId);
      setCurrentSessionId(newSessionId);
    }

    // Fetch session details in background to update sidebar (don't await)
    getSession(newSessionId)
      .then((newSession) => {
        setSessions((prev) => {
          // Check if session already exists
          if (prev.some((s) => s.id === newSessionId)) {
            return prev.map((s) => (s.id === newSessionId ? newSession : s));
          }
          // Add new session at the top
          return [newSession, ...prev];
        });
      })
      .catch((err) => {
        console.error('[Home] Failed to fetch new session:', err);
      });
  }, [currentSessionId]);

  // Handle session deletion - returns Promise for loading state
  const handleDeleteSession = useCallback(async (sessionId: string): Promise<void> => {
    try {
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8090'}/api/v1/sessions/${sessionId}`,
        {
          method: 'DELETE',
          headers: getHeaders(),
        }
      );

      if (response.ok) {
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        if (currentSessionId === sessionId) {
          setCurrentSessionId(undefined);
          setChatKey((k) => k + 1);
        }
      } else {
        throw new Error('Failed to delete session');
      }
    } catch (err) {
      console.error('[Home] Failed to delete session:', err);
      throw err; // Re-throw to let sidebar know deletion failed
    }
  }, [currentSessionId]);

  // 대화 이름 바꾸기 — 서버가 받아들인 뒤에만 목록을 고친다
  const handleRenameSession = useCallback(async (sessionId: string, title: string): Promise<void> => {
    const updated = await renameSession(sessionId, title);
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, title: updated?.title ?? title } : s)));
  }, []);

  // 관리자 메뉴를 보일지 — /admin 과 같은 판정. 화면을 가릴 뿐이고 권한 경계는 서버다
  const isAdmin = hasAdminAccess({
    authMode: AUTH_MODE, hasSession: !!effectiveSession, email: effectiveSession?.user?.email, adminEmails: ADMIN_EMAILS,
  });

  // Loading state
  if (effectiveStatus === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-line-strong border-t-ink-dim rounded-full animate-spin mx-auto" />
          <p className="mt-4 text-ink-mute text-sm">Loading...</p>
        </div>
      </div>
    );
  }

  // Landing page (unauthenticated)
  if (!effectiveSession) {
    return (
      <LandingPage
        onSignIn={() => signIn('google', { callbackUrl: '/' })}
        isConnected={isConnected}
        isCheckingConnection={isCheckingConnection}
      />
    );
  }

  // Main chat interface with sidebar
  return (
    <div className="h-screen flex bg-surface">
      <AppSidebar
        sessions={sessions}
        currentSessionId={currentSessionId}
        isLoading={isLoadingSessions}
        onSelectSession={handleSelectSession}
        onNewSession={handleNewSession}
        onDeleteSession={handleDeleteSession}
        onRenameSession={handleRenameSession}
        user={effectiveSession.user || {}}
        isConnected={isConnected}
        memoryOpen={memoryOpen}
        onToggleMemory={() => setMemoryOpen((open) => !open)}
        isAdmin={isAdmin}
        onSignOut={isPersonalMode ? undefined : () => signOut({ callbackUrl: '/' })}
      />

      {/* 대화 영역 — 헤더가 없어 화면 높이를 다 쓴다 */}
      <main className="flex-1 min-w-0 overflow-hidden">
        <ChatView
          key={chatKey}
          className="h-full"
          email={effectiveSession.user?.email || ''}
          sessionId={currentSessionId}
          onSessionChange={handleSessionCreated}
        />
      </main>

      {/* Memory Panel (right side) */}
      <MemoryPanel isOpen={memoryOpen} onClose={() => setMemoryOpen(false)} />
    </div>
  );
}
