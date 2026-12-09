'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { startChatStream, StreamingState, StreamMessage, KnowledgeGraphData, Part } from '@/utils/streaming';
import { Message as ApiMessage } from '@/types';

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  agentResults?: any[];
  metadata?: any;
  knowledgeGraph?: KnowledgeGraphData | null;
  mapData?: any;       // Google Maps 지도 데이터
  chartHtml?: string;  // 시각화 HTML (본문과 분리 렌더)
  artifacts?: any[];
  parts?: Part[];      // 메시지 조각 — 계획·단계·질문·산출물·판정·글 (새로 받은 답에만 있다)
}

export interface UseChatOptions {
  onSessionCreated?: (sessionId: string) => void;
}

export interface UseChatReturn {
  messages: Message[];
  streamingState: StreamingState | null;
  isLoading: boolean;
  error: string | null;
  currentSessionId: string | undefined;
  sendMessage: (query: string, fileIds?: string[]) => Promise<void>;
  clearMessages: () => void;
  loadMessages: (apiMessages: ApiMessage[]) => void;
  clearPendingInteraction: () => void;
  stop: () => void;
}

export function useChat(
  email: string,
  initialSessionId?: string,
  options?: UseChatOptions
): UseChatReturn {
  const [messages, setMessages] = useState<Message[]>([]);
  const [streamingState, setStreamingState] = useState<StreamingState | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentSessionId, setCurrentSessionId] = useState<string | undefined>(initialSessionId);

  // Ref to track if message was already added via onMessage callback
  const messageReceivedRef = useRef(false);

  // 진행 중인 스트림의 중단 손잡이 (없으면 null)
  const abortRef = useRef<AbortController | null>(null);

  // Update currentSessionId when initialSessionId changes
  useEffect(() => {
    setCurrentSessionId(initialSessionId);
  }, [initialSessionId]);

  // Load messages from API response (for session restore)
  const loadMessages = useCallback((apiMessages: ApiMessage[]) => {
    const convertedMessages: Message[] = apiMessages.map((msg) => {
      let content = msg.content;

      // If DB content lacks images but agent_results has rich content, use that instead
      const agentResults = msg.extra_data?.agent_results;
      const isRich = (s: string) => s.includes('![') || s.includes('<img') || s.includes('<!--SHOP_DATA:');
      if (content && !isRich(content) && agentResults?.length) {
        let bestRich = '';
        for (const ar of agentResults) {
          const ac = typeof ar.result === 'string'
            ? ar.result
            : ar.result?.content || ar.result?.answer || '';
          if (typeof ac === 'string' && ac.length > bestRich.length && isRich(ac)) {
            bestRich = ac;
          }
        }
        if (bestRich && bestRich.length > content.length) {
          content = bestRich;
        }
      }

      return {
        id: msg.id,
        role: msg.role as 'user' | 'assistant',
        content,
        timestamp: new Date(msg.created_at),
        metadata: msg.extra_data,
        agentResults: agentResults || undefined,
        knowledgeGraph: msg.extra_data?.knowledge_graph || null,
        artifacts: msg.extra_data?.artifacts || undefined,
      };
    });
    setMessages(convertedMessages);
    setError(null);
  }, []);

  const sendMessage = useCallback(async (query: string, fileIds?: string[]) => {
    if (!query.trim() || isLoading) return;

    if (!email) {
      setError('Email information not found. Please sign in again.');
      return;
    }

    setIsLoading(true);
    setError(null);
    messageReceivedRef.current = false;

    // 사용자 메시지 추가
    const userMessage: Message = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: query,
      timestamp: new Date(),
    };
    setMessages((prev) => [...prev, userMessage]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      console.log('[useChat] Starting chat stream...', { query, email, sessionId: currentSessionId });

      const result = await startChatStream({
        query,
        email,
        sessionId: currentSessionId,
        fileIds,
        signal: controller.signal,
        onStateChange: (state) => {
          console.log('[useChat] State change:', state.currentStage, state.progress + '%');
          setStreamingState(state);

          // Handle final result from streaming state
          if (state.currentStage === 'completed' && state.progress === 100) {
            console.log('[useChat] Stream completed via state');
          }
        },
        onSessionCreated: (newSessionId) => {
          // 새 세션이 생성되었을 때
          console.log('[useChat] New session created:', newSessionId);
          setCurrentSessionId(newSessionId);
          options?.onSessionCreated?.(newSessionId);
        },
        onMessage: (message) => {
          // Mark that we received the message via callback
          messageReceivedRef.current = true;
          console.log('[useChat] Received message via onMessage callback:', {
            contentLength: message.content?.length,
            hasAgentResults: !!message.agentResults?.length,
            hasKnowledgeGraph: !!message.knowledgeGraph,
            knowledgeGraphNodes: message.knowledgeGraph?.nodes?.length || 0,
            hasMapData: !!message.mapData,
            mapMarkers: message.mapData?.markers?.length || 0,
            sessionId: message.sessionId,
          });

          // 세션 ID 업데이트 (메시지에 포함된 경우)
          if (message.sessionId && message.sessionId !== currentSessionId) {
            setCurrentSessionId(message.sessionId);
            options?.onSessionCreated?.(message.sessionId);
          }

          // 어시스턴트 메시지 추가
          const assistantMessage: Message = {
            id: `assistant-${Date.now()}`,
            role: 'assistant',
            content: message.content,
            timestamp: new Date(),
            agentResults: message.agentResults,
            metadata: message.metadata,
            knowledgeGraph: message.knowledgeGraph,
            mapData: message.mapData,
            chartHtml: message.chartHtml,
            artifacts: message.artifacts,
            parts: message.parts,
          };
          setMessages((prev) => {
            console.log('[useChat] Adding assistant message, previous count:', prev.length);
            return [...prev, assistantMessage];
          });
        },
        onError: (err) => {
          console.error('[useChat] Stream error:', err.message);
          setError(err.message);
        },
      });

      console.log('[useChat] Stream finished, result:', {
        hasResult: !!result,
        hasContent: !!result?.content,
        messageReceived: messageReceivedRef.current,
        sessionId: result?.sessionId,
      });

      // Fallback: if onMessage wasn't called but we have a result
      if (result && result.content && !messageReceivedRef.current) {
        console.log('[useChat] Using fallback to add message from result');
        const assistantMessage: Message = {
          id: `assistant-${Date.now()}`,
          role: 'assistant',
          content: result.content,
          timestamp: new Date(),
          agentResults: result.agentResults,
          metadata: result.metadata,
          knowledgeGraph: result.knowledgeGraph,
          mapData: result.mapData,
          chartHtml: result.chartHtml,
          artifacts: result.artifacts,
          parts: result.parts,
        };
        setMessages((prev) => [...prev, assistantMessage]);

        // 세션 ID 업데이트
        if (result.sessionId && result.sessionId !== currentSessionId) {
          setCurrentSessionId(result.sessionId);
          options?.onSessionCreated?.(result.sessionId);
        }
      } else if (!result && !messageReceivedRef.current) {
        console.warn('[useChat] No result received and no message callback triggered');
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';
      setError(errorMessage);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setIsLoading(false);
      setStreamingState(null);
    }
  }, [isLoading, email, currentSessionId, options]);

  // 생성 중단 — 연결을 끊는다. 이미 받은 메시지는 그대로 남고, 오류로 표시하지 않는다.
  // 상태 정리(isLoading, streamingState)는 sendMessage 의 finally 가 한다.
  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const clearMessages = useCallback(() => {
    setMessages([]);
    setError(null);
    setStreamingState(null);
    setCurrentSessionId(undefined);
  }, []);

  const clearPendingInteraction = useCallback(() => {
    setStreamingState(prev => prev ? { ...prev, pendingInteraction: undefined } : null);
  }, []);

  return {
    messages,
    streamingState,
    isLoading,
    error,
    currentSessionId,
    sendMessage,
    clearMessages,
    loadMessages,
    clearPendingInteraction,
    stop,
  };
}
