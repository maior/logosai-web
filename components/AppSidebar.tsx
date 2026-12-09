'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, Brain, Check, FileText, LogOut, Menu, MessageSquare, Network, PanelLeft, PanelLeftClose,
  ChevronsUpDown, Pencil, Plus, Search, Settings, Trash2, X,
} from 'lucide-react';
import type { Session } from '@/types';
import { cn } from '@/utils/cn';
import { menuFor, groupSessions, filterSessions, timeLabel, highlight, cleanTitle } from '@/utils/sidebar.mjs';
import { ThemeToggle } from './ThemeToggle';

/**
 * 왼쪽 사이드바 — 새 대화, 대화 검색, 대화 목록, 계정(누르면 메뉴). 예전의 헤더와 대화 사이드바를 한 곳에 모았다.
 * 묶음·검색·시각 표기는 utils/sidebar.mjs 가 정한다.
 * 넓은 화면: 펼침(18rem) 또는 아이콘 레일. 좁은 화면: 왼쪽에서 밀려 나오는 판.
 */

const ICON: Record<string, typeof MessageSquare> = {
  graph: Network, reports: FileText, memory: Brain, monitoring: Activity, admin: Settings,
};
const COLLAPSE_KEY = 'logos.sidebar';

interface AppSidebarProps {
  sessions: Session[];
  currentSessionId?: string;
  isLoading?: boolean;
  onSelectSession: (session: Session) => void;
  onNewSession: () => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onRenameSession: (sessionId: string, title: string) => Promise<void>;
  user: { name?: string | null; email?: string | null; image?: string | null };
  isConnected: boolean;
  memoryOpen: boolean;
  onToggleMemory: () => void;
  onSignOut?: () => void;
  /** 관리자 화면 메뉴를 보일지. 화면을 가릴 뿐이고 권한 경계는 서버다. */
  isAdmin: boolean;
}

const typing = (el: EventTarget | null) => {
  const t = el as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
};

export function AppSidebar({
  sessions, currentSessionId, isLoading, onSelectSession, onNewSession, onDeleteSession, onRenameSession,
  user, isConnected, memoryOpen, onToggleMemory, onSignOut, isAdmin,
}: AppSidebarProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menu = useMemo(() => menuFor(isAdmin) as { key: string; label: string; href?: string; action?: string; admin?: boolean }[], [isAdmin]);

  // 메뉴 밖을 누르거나 Esc 를 누르면 닫힌다
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('mousedown', onDown); window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [menuOpen]);

  useEffect(() => { try { setCollapsed(localStorage.getItem(COLLAPSE_KEY) === 'rail'); } catch { /* 저장이 막힌 브라우저 */ } }, []);
  const setRail = (rail: boolean) => {
    setCollapsed(rail);
    try { localStorage.setItem(COLLAPSE_KEY, rail ? 'rail' : 'open'); } catch { /* 이번 화면에서만 */ }
  };

  const rail = collapsed && !mobileOpen;
  const found = useMemo(() => filterSessions(sessions, query) as Session[], [sessions, query]);
  const groups = useMemo(() => groupSessions(found) as { label: string; sessions: Session[] }[], [found]);
  const flat = useMemo(() => groups.flatMap((g) => g.sessions), [groups]);
  const searching = query.trim().length > 0;

  const openSearch = () => {
    setRail(false);
    setTimeout(() => searchRef.current?.focus(), 0);
  };
  const pick = (session: Session) => { onSelectSession(session); setMobileOpen(false); };
  const startNew = () => { onNewSession(); setMobileOpen(false); };

  // ⌘K / Ctrl+K 새 대화, / 대화 검색
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); startNew(); return; }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target)) { e.preventDefault(); openSearch(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onNewSession]);

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { setQuery(''); setCursor(0); e.currentTarget.blur(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(c + 1, Math.max(flat.length - 1, 0))); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
    else if (e.key === 'Enter' && flat[cursor]) { pick(flat[cursor]); }
  };

  const saveTitle = async () => {
    if (!editing) return;
    const title = cleanTitle(editing.value);
    const before = sessions.find((s) => s.id === editing.id)?.title;
    setEditing(null);
    if (!title || title === before) return;
    setBusy(editing.id);
    try { await onRenameSession(editing.id, title); } catch { /* 실패하면 제목은 그대로 남는다 */ } finally { setBusy(null); }
  };

  const remove = async (id: string) => {
    if (confirming !== id) { setConfirming(id); setTimeout(() => setConfirming((c) => (c === id ? null : c)), 3000); return; }
    setConfirming(null); setBusy(id);
    try { await onDeleteSession(id); } catch { /* 실패하면 목록에 그대로 남는다 */ } finally { setBusy(null); }
  };

  const initial = (user.name || user.email || '?')[0]?.toUpperCase();
  const railBtn = 'w-9 h-9 flex items-center justify-center rounded-lg text-ink-dim hover:text-ink hover:bg-panel transition-colors';

  return (
    <>
      {/* 좁은 화면: 여는 단추 */}
      <button type="button" onClick={() => setMobileOpen(true)} aria-label="메뉴 열기"
        className="lg:hidden fixed top-3 left-3 z-30 w-9 h-9 flex items-center justify-center rounded-lg border border-line bg-surface/90 backdrop-blur text-ink-dim">
        <Menu className="w-4 h-4" />
      </button>
      {mobileOpen && <div className="lg:hidden fixed inset-0 z-40 bg-black/50" onClick={() => setMobileOpen(false)} aria-hidden="true" />}

      <aside aria-label="사이드바"
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex flex-col bg-surface border-r border-line-soft transition-[width,transform] duration-200',
          'lg:static lg:z-auto lg:translate-x-0 lg:shrink-0',
          rail ? 'w-14' : 'w-72',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}>

        {/* 머리: 이름, 연결 상태, 접기 */}
        <div className={cn('flex items-center gap-2 px-3 pt-3 pb-2', rail && 'flex-col px-0')}>
          {rail ? (
            <button type="button" onClick={() => setRail(false)} aria-label="사이드바 펼치기" title="사이드바 펼치기" className={railBtn}>
              <PanelLeft className="w-4 h-4" />
            </button>
          ) : (
            <>
              <span className="text-[15px] font-semibold tracking-[-0.01em] text-ink">LogosAI</span>
              <span className={cn('inline-flex items-center gap-1.5 text-[11px]', isConnected ? 'text-good-ink' : 'text-crit-ink')}>
                <span className={cn('w-1.5 h-1.5 rounded-full', isConnected ? 'bg-good-ink' : 'bg-crit-ink')} />
                {isConnected ? '연결됨' : '연결 끊김'}
              </span>
              <button type="button" onClick={() => (mobileOpen ? setMobileOpen(false) : setRail(true))}
                aria-label="사이드바 접기" title="사이드바 접기" className={cn(railBtn, 'ml-auto w-8 h-8')}>
                {mobileOpen ? <X className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
              </button>
            </>
          )}
        </div>

        {/* 새 대화, 검색 */}
        <div className={cn('px-3 pb-2 space-y-2', rail && 'px-0 flex flex-col items-center')}>
          {rail ? (
            <>
              <button type="button" onClick={startNew} aria-label="새 대화" title="새 대화 (⌘K)" className={railBtn}><Plus className="w-4 h-4" /></button>
              <button type="button" onClick={openSearch} aria-label="대화 검색" title="대화 검색 (/)" className={railBtn}><Search className="w-4 h-4" /></button>
            </>
          ) : (
            <>
              <button type="button" onClick={startNew}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-xl border border-line bg-panel/60 text-[13.5px] font-medium text-ink hover:bg-panel hover:border-line-strong transition-colors">
                <Plus className="w-4 h-4 text-ink-dim" />새 대화
                <kbd className="ml-auto text-[10.5px] font-sans text-ink-mute border border-line rounded px-1.5">⌘K</kbd>
              </button>
              <label className="flex items-center gap-2 px-3 py-2 rounded-xl bg-panel/70 focus-within:ring-2 focus-within:ring-accent-ink/60">
                <Search className="w-4 h-4 text-ink-mute shrink-0" />
                <input ref={searchRef} id="sidebar-search" value={query} onChange={(e) => { setQuery(e.target.value); setCursor(0); }} onKeyDown={onSearchKey}
                  placeholder="대화 검색" aria-label="대화 검색" autoComplete="off"
                  className="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink placeholder:text-ink-mute outline-none" />
                <kbd className="text-[10.5px] font-sans text-ink-mute border border-line rounded px-1.5">{searching ? 'Esc' : '/'}</kbd>
              </label>
            </>
          )}
        </div>

        {/* 대화 목록 */}
        {!rail && (
          <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3 border-t border-line-soft">
            {isLoading && <p className="px-3 py-4 text-[12.5px] text-ink-mute">대화를 불러오는 중…</p>}
            {!isLoading && sessions.length === 0 && <p className="px-3 py-4 text-[12.5px] text-ink-mute">아직 대화가 없습니다. 첫 질문을 보내면 여기에 남습니다.</p>}
            {!isLoading && sessions.length > 0 && found.length === 0 && (
              <p className="px-3 py-4 text-[12.5px] text-ink-mute">"{query.trim()}"이(가) 제목에 들어 있는 대화가 없습니다.</p>
            )}
            {searching && found.length > 0 && <p className="px-3 pt-3 pb-1 text-[11px] text-ink-mute">대화 {found.length}건</p>}
            {groups.map((group) => (
              <section key={group.label}>
                <h3 className="px-3 pt-3 pb-1 text-[11px] font-medium text-ink-mute">{group.label}</h3>
                <ul>
                  {group.sessions.map((session) => {
                    const active = session.id === currentSessionId;
                    const focused = searching && flat[cursor]?.id === session.id;
                    const isEditing = editing?.id === session.id;
                    const stamp = timeLabel(session.last_message_at || session.updated_at || session.created_at);
                    return (
                      <li key={session.id} className={cn('group relative rounded-lg', busy === session.id && 'opacity-50 pointer-events-none')}>
                        {isEditing ? (
                          <div className="flex items-center gap-1 px-2 py-1">
                            <input autoFocus value={editing?.value ?? ''} maxLength={500} aria-label="대화 이름"
                              onChange={(e) => setEditing({ id: session.id, value: e.target.value })}
                              onKeyDown={(e) => { if (e.key === 'Enter') saveTitle(); if (e.key === 'Escape') setEditing(null); }}
                              onBlur={saveTitle}
                              className="min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 py-1 text-[13px] text-ink outline-none focus:ring-2 focus:ring-accent-ink/60" />
                            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={saveTitle} aria-label="이름 저장" className="p-1 text-good-ink"><Check className="w-3.5 h-3.5" /></button>
                          </div>
                        ) : (
                          <>
                            <button type="button" onClick={() => pick(session)} aria-current={active ? 'true' : undefined}
                              className={cn('w-full flex items-baseline gap-2 px-3 py-1.5 rounded-lg text-left text-[13.5px] transition-colors',
                                active ? 'bg-panel text-ink' : 'text-ink-2 hover:bg-panel/60 hover:text-ink',
                                focused && 'ring-2 ring-accent-ink/60')}>
                              <span className="min-w-0 flex-1 truncate">
                                {highlight(session.title || '새 대화', query).map((seg: { text: string; hit: boolean }, i: number) =>
                                  seg.hit ? <mark key={i} className="bg-accent-ink/20 text-ink rounded-sm">{seg.text}</mark> : <span key={i}>{seg.text}</span>)}
                              </span>
                              <span className="shrink-0 text-[10.5px] text-ink-mute tabular-nums group-hover:invisible group-focus-within:invisible">{stamp}</span>
                            </button>
                            <span className="absolute right-1.5 top-1/2 -translate-y-1/2 hidden group-hover:flex group-focus-within:flex items-center gap-0.5 rounded-md bg-panel">
                              <button type="button" onClick={() => setEditing({ id: session.id, value: session.title || '' })} aria-label="이름 바꾸기" title="이름 바꾸기"
                                className="p-1 rounded text-ink-mute hover:text-ink"><Pencil className="w-3.5 h-3.5" /></button>
                              <button type="button" onClick={() => remove(session.id)}
                                aria-label={confirming === session.id ? '한 번 더 누르면 지웁니다' : '대화 지우기'} title={confirming === session.id ? '한 번 더 누르면 지웁니다' : '대화 지우기'}
                                className={cn('p-1 rounded flex items-center gap-1 text-[11px]', confirming === session.id ? 'text-crit-ink' : 'text-ink-mute hover:text-crit-ink')}>
                                <Trash2 className="w-3.5 h-3.5" />{confirming === session.id && '지울까요?'}
                              </button>
                            </span>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
        {rail && <div className="flex-1" />}

        {/* 계정 — 누르면 메뉴가 나온다 */}
        <div ref={menuRef} className={cn('relative border-t border-line-soft p-2', rail && 'px-0 flex justify-center')}>
          {menuOpen && (
            <div role="menu" aria-label="사용자 메뉴"
              className={cn('absolute bottom-full mb-1 z-10 w-64 rounded-xl border border-line bg-panel shadow-xl p-1.5', rail ? 'left-2' : 'left-2')}>
              <p className="px-3 pt-1.5 pb-2 text-[12px] text-ink-mute truncate" title={user.email || undefined}>{user.email || user.name}</p>
              {menu.map((item, i) => {
                const Icon = ICON[item.key] || Settings;
                const cls = 'w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13.5px] text-ink-2 hover:bg-raised/60 hover:text-ink transition-colors text-left';
                const firstAdmin = item.admin && !menu[i - 1]?.admin;
                return (
                  <div key={item.key}>
                    {firstAdmin && <p className="mt-1.5 pt-2 px-3 pb-1 border-t border-line-soft text-[11px] text-ink-mute">관리자</p>}
                    {item.action === 'memory'
                      ? <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onToggleMemory(); }} className={cls}><Icon className="w-4 h-4 text-ink-dim" />{item.label}{memoryOpen && <span className="ml-auto text-[11px] text-accent-ink">열림</span>}</button>
                      : <a role="menuitem" href={item.href} className={cls}><Icon className="w-4 h-4 text-ink-dim" />{item.label}</a>}
                  </div>
                );
              })}
              <div className="mt-1.5 pt-1.5 border-t border-line-soft">
                <div className="flex items-center gap-2.5 pl-3 pr-1 py-0.5 text-[13.5px] text-ink-2"><span className="flex-1">테마</span><ThemeToggle /></div>
                {onSignOut && (
                  <button type="button" role="menuitem" onClick={onSignOut}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13.5px] text-ink-2 hover:bg-raised/60 hover:text-ink transition-colors text-left">
                    <LogOut className="w-4 h-4 text-ink-dim" />로그아웃
                  </button>
                )}
              </div>
            </div>
          )}
          <button type="button" onClick={() => setMenuOpen((open) => !open)} aria-haspopup="menu" aria-expanded={menuOpen}
            aria-label="사용자 메뉴" title={rail ? (user.name || user.email || '사용자 메뉴') : undefined}
            className={cn('flex items-center gap-2.5 rounded-lg hover:bg-panel transition-colors', rail ? 'p-1' : 'w-full px-2 py-1.5', menuOpen && 'bg-panel')}>
            {user.image
              ? <img src={user.image} alt="" className="w-7 h-7 rounded-full shrink-0" />
              : <span className="w-7 h-7 rounded-full bg-raised flex items-center justify-center text-[11px] text-ink-2 shrink-0">{initial}</span>}
            {!rail && <span className="min-w-0 flex-1 truncate text-left text-[13px] text-ink-2">{user.name || user.email}</span>}
            {!rail && <ChevronsUpDown className="w-3.5 h-3.5 text-ink-mute shrink-0" />}
          </button>
        </div>
      </aside>
    </>
  );
}
