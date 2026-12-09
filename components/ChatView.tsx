'use client';

import { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { useChat } from '@/hooks/useChat';
import { MessageList } from './MessageList';
import { ChatInput } from './ChatInput';
import { KnowledgeGraphPopup } from './KnowledgeGraphPopup';
import { KnowledgeGraphData } from '@/utils/streaming';
import { uploadFileForRAG, getSessionMessages } from '@/utils/api';
import { cn } from '@/utils/cn';
import { InteractionDialog } from './InteractionDialog';
import { WorkPanel, PanelTab } from './run/WorkPanel';
import { storedParts } from '@/utils/runView.mjs';

interface ChatViewProps {
  email: string;
  sessionId?: string;
  projectId?: string;
  className?: string;
  onSessionChange?: (sessionId: string) => void;
}

// Simple example prompts
const EXAMPLE_PROMPTS = [
  "What's the weather in Seoul?",
  "Calculate 100 + 250 * 3",
  "Search for latest AI trends",
  "Write a Fibonacci function in Python",
  "Show my schedule for tomorrow",
  "What's the USD exchange rate?",
];

export function ChatView({ email, sessionId, projectId = 'default', className, onSessionChange }: ChatViewProps) {
  const { messages, streamingState, isLoading, error, currentSessionId, sendMessage, loadMessages, clearMessages, clearPendingInteraction, stop } =
    useChat(email, sessionId, {
      onSessionCreated: (newSessionId) => {
        console.log('[ChatView] Session created/updated:', newSessionId);
        onSessionChange?.(newSessionId);
      },
    });
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [knowledgeGraphData, setKnowledgeGraphData] = useState<KnowledgeGraphData | null>(null);
  const [showKnowledgeGraph, setShowKnowledgeGraph] = useState(false);
  const [uploadedFileIds, setUploadedFileIds] = useState<string[]>([]);
  const [isLoadingSession, setIsLoadingSession] = useState(false);
  // 작업 패널: 어느 답의 어느 탭을 열었는가 (닫혀 있으면 null)
  const [panel, setPanel] = useState<{ messageId: string; tab: PanelTab } | null>(null);
  const panelMessage = panel ? messages.find((m) => m.id === panel.messageId) : undefined;
  const closePanel = useCallback(() => setPanel(null), []);

  // Track if this is an explicit session switch (from sidebar)
  const lastLoadedSessionRef = useRef<string | undefined>(undefined);
  const isNewSessionCreationRef = useRef(false);

  // Load messages when sessionId changes (only for explicit session switches)
  useEffect(() => {
    const loadSessionMessages = async () => {
      // Skip if no sessionId
      if (!sessionId) {
        lastLoadedSessionRef.current = undefined;
        return;
      }

      // Skip if this session was already loaded
      if (lastLoadedSessionRef.current === sessionId) {
        console.log('[ChatView] Session already loaded, skipping fetch:', sessionId);
        return;
      }

      // Skip if we already have messages for this session (created during this conversation)
      // This prevents re-fetching when a new session is created mid-conversation
      if (messages.length > 0 && currentSessionId === sessionId) {
        console.log('[ChatView] Messages already exist for session, skipping fetch:', sessionId);
        lastLoadedSessionRef.current = sessionId;
        return;
      }

      console.log('[ChatView] Loading session messages:', sessionId);
      setIsLoadingSession(true);

      try {
        const response = await getSessionMessages(sessionId);
        if (response.messages && response.messages.length > 0) {
          loadMessages(response.messages);
        } else {
          // Clear messages for empty session (switching to new empty session)
          clearMessages();
        }
        lastLoadedSessionRef.current = sessionId;
      } catch (err) {
        console.error('[ChatView] Failed to load session messages:', err);
      }
      setIsLoadingSession(false);
    };

    loadSessionMessages();
  }, [sessionId]); // Intentionally minimal dependencies to control when this runs

  // 그래프가 붙은 답과 그 앞의 질문 — 그래프 창 아래 실행 흐름의 재료
  const graphFlow = useMemo(() => {
    const i = knowledgeGraphData ? messages.findIndex((m) => m.knowledgeGraph === knowledgeGraphData) : -1;
    if (i < 0) return null;
    const answer = messages[i];
    const asked = messages.slice(0, i).reverse().find((m) => m.role === 'user');
    return { query: asked?.content || '', parts: storedParts(answer), answer: answer.content, metadata: answer.metadata, agentResults: answer.agentResults };
  }, [knowledgeGraphData, messages]);

  const handleShowKnowledgeGraph = (data: KnowledgeGraphData) => {
    setKnowledgeGraphData(data);
    setShowKnowledgeGraph(true);
  };

  // 전송 핸들러 — 첨부가 있으면 RAG 인덱싱 없이 저장(auto_process=false) 후 file_ids 로
  // 요약/분석 라우팅. 첨부 없으면 일반 전송. (드롭 즉시 RAG 하던 동작을 대체)
  const handleSend = useCallback(async (message: string, files?: File[]) => {
    const q = message.trim() || (files && files.length ? '첨부한 문서를 요약해줘' : '');
    if (!q) return;
    if (files && files.length > 0) {
      const fileIds: string[] = [];
      for (const f of files) {
        try {
          const r = await uploadFileForRAG(f, projectId, undefined, false); // 저장만, 인덱싱 X
          if (r?.file?.file_id) fileIds.push(r.file.file_id);
        } catch (e) {
          console.error('[ChatView] attachment upload failed:', e);
        }
      }
      await sendMessage(q, fileIds.length ? fileIds : undefined);
    } else {
      await sendMessage(q);
    }
  }, [projectId, sendMessage]);

  // 지식베이스 추가(RAG) — auto_process=true 로 임베딩/인덱싱. 채팅 전송 없이 영속화.
  const handleAddToKnowledge = useCallback(async (files: File[]): Promise<boolean> => {
    try {
      for (const f of files) {
        const r = await uploadFileForRAG(f, projectId, undefined, true); // RAG 인덱싱
        if (r?.file?.file_id) setUploadedFileIds(prev => [...prev, r.file.file_id]);
      }
      return true;
    } catch (error) {
      console.error('[ChatView] RAG add failed:', error);
      return false;
    }
  }, [projectId]);

  // Auto scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingState]);

  // Show loading spinner only when:
  // 1. isLoadingSession is true
  // 2. We don't have any messages yet (not mid-conversation)
  // 3. We're not currently streaming
  const showLoadingSpinner = isLoadingSession && messages.length === 0 && !streamingState && !isLoading;

  return (
    <div className={cn('flex h-full bg-surface', className)}>
    <div className="flex flex-col h-full min-w-0 flex-1">
      {/* Messages area */}
      <div className="flex-1 overflow-y-auto">
        {showLoadingSpinner ? (
          // Loading session messages (only for session switches)
          <div className="h-full flex items-center justify-center">
            <div className="text-center">
              <div className="w-6 h-6 border-2 border-line-strong border-t-ink-dim rounded-full animate-spin mx-auto" />
              <p className="mt-3 text-ink-mute text-sm">Loading conversation...</p>
            </div>
          </div>
        ) : messages.length === 0 && !streamingState ? (
          // Empty State - Minimal
          <div className="h-full flex flex-col items-center justify-center px-4">
            <div className="max-w-2xl w-full text-center">
              {/* Simple greeting */}
              <h2 className="text-3xl text-ink font-semibold tracking-[-0.02em] mb-3">
                무엇을 도와드릴까요?
              </h2>
              <p className="text-ink-dim text-[15px] mb-10">
                계획을 세우고, 전문 에이전트가 실행하고, 답을 채점해서 함께 보여 드립니다.
              </p>

              {/* Example prompts - subtle */}
              <div className="flex flex-wrap justify-center gap-2">
                {EXAMPLE_PROMPTS.map((prompt, i) => (
                  <button
                    key={i}
                    onClick={() => sendMessage(prompt)}
                    className="px-4 py-2 text-sm text-ink-mute hover:text-ink-2
                      border border-line/50 hover:border-line-strong
                      rounded-full transition-colors duration-200"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div>
            <MessageList
              messages={messages}
              onShowKnowledgeGraph={handleShowKnowledgeGraph}
              onOpenPanel={(messageId, tab) => setPanel({ messageId, tab })}
              streamingState={streamingState}
            />

            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Error display */}
      {error && (
        <div className="mx-4 mb-2">
          <p className="text-sm text-crit-ink/80 px-4 py-2">
            {error}
          </p>
        </div>
      )}

      {/* Input area */}
      <div className="border-t border-line-soft/50">
        <div className="max-w-3xl mx-auto">
          <ChatInput
            onSend={handleSend}
            onAddToKnowledge={handleAddToKnowledge}
            onStop={stop}
            isLoading={isLoading}
            placeholder="메시지를 입력하거나 파일을 드롭하세요"
          />
        </div>
      </div>

    </div>

      {/* 작업 패널 — 답 하나의 실행 과정·판정·산출물 */}
      {panel && panelMessage && (
        <WorkPanel
          message={panelMessage}
          tab={panel.tab}
          onTab={(tab) => setPanel({ messageId: panel.messageId, tab })}
          onClose={closePanel}
          onShowKnowledgeGraph={handleShowKnowledgeGraph}
        />
      )}

      {/* Knowledge Graph Popup */}
      <KnowledgeGraphPopup
        data={knowledgeGraphData}
        flow={graphFlow}
        isOpen={showKnowledgeGraph}
        onClose={() => setShowKnowledgeGraph(false)}
      />

      {/* SSE Bidirectional V2 — Interaction Dialog */}
      {streamingState?.pendingInteraction && (
        <InteractionDialog
          interaction={streamingState.pendingInteraction}
          onResolved={() => {
            clearPendingInteraction();
          }}
        />
      )}
    </div>
  );
}
