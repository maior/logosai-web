'use client';

import { useState, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { markdownRehypePlugins, markdownRemarkRehypeOptions } from '@/utils/markdownSanitize.mjs';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { cn } from '@/utils/cn';
import { Message } from '@/hooks/useChat';
import { KnowledgeGraphData, StreamingState } from '@/utils/streaming';
import { SimpleStreamingIndicator } from './SimpleStreamingIndicator';
import { parseShoppingData, ShoppingResults } from './ShoppingResults';
import { parseMapData, MapData } from './MapRenderer';
import dynamic from 'next/dynamic';
const MapRenderer = dynamic(() => import('./MapRenderer'), { ssr: false });
import { FeedbackButtons } from './FeedbackButtons';
import ArtifactCard from './ArtifactCard';
import { RunTrace, RunBar, VerdictNote } from './run/RunTrace';
import { storedParts } from '@/utils/runView.mjs';

interface MessageListProps {
  messages: Message[];
  className?: string;
  onShowKnowledgeGraph?: (data: KnowledgeGraphData) => void;
  onOpenPanel?: (messageId: string, tab: 'run' | 'verdict') => void;
  streamingState?: StreamingState | null;
}

export function MessageList({ messages, className, onShowKnowledgeGraph, onOpenPanel, streamingState }: MessageListProps) {
  // Show thinking bubble when streaming is active and the last message is from the user
  // When onMessage fires (assistant message added), last message becomes 'assistant' → bubble disappears
  const showThinking = !!(
    streamingState?.isProcessing &&
    messages.length > 0 &&
    messages[messages.length - 1].role === 'user'
  );

  return (
    <div className={cn('py-6 space-y-6', className)}>
      {messages.map((message, idx) => (
        <MessageItem
          key={message.id}
          message={message}
          isLast={idx === messages.length - 1 && !showThinking}
          onShowKnowledgeGraph={onShowKnowledgeGraph}
          onOpenPanel={onOpenPanel}
        />
      ))}
      {showThinking && streamingState && (
        <ThinkingMessage streamingState={streamingState} />
      )}
    </div>
  );
}

// Thinking bubble - renders in assistant message position during streaming
function ThinkingMessage({ streamingState }: { streamingState: StreamingState }) {
  return (
    <div className="px-4">
      <div className="max-w-3xl mx-auto">
        <div className="space-y-2">
          {/* Processing label with ping animation */}
          <div className="flex items-center gap-2 text-xs text-ink-mute">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-purple-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-purple-500" />
            </span>
            Processing
            {streamingState.memoryCount != null && streamingState.memoryCount > 0 && (
              <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] bg-purple-500/10 text-accent-ink border border-purple-500/20">
                🧠 {streamingState.memoryCount}
              </span>
            )}
          </div>
          {/* 계획과 단계 — 쌓이고 남는다 */}
          {streamingState.parts && streamingState.parts.some((p) => p.kind === 'step' || p.kind === 'plan') && (
            <div className="rounded-xl border border-line-soft bg-panel/40 px-3.5 py-3">
              <RunTrace parts={streamingState.parts} />
            </div>
          )}
          {/* 지금 하고 있는 일 한 줄 */}
          <div className="pl-3 border-l-2 border-purple-500/20">
            <SimpleStreamingIndicator state={streamingState} />
          </div>
        </div>
      </div>
    </div>
  );
}

function MessageItem({
  message,
  isLast,
  onShowKnowledgeGraph,
  onOpenPanel
}: {
  message: Message;
  isLast: boolean;
  onShowKnowledgeGraph?: (data: KnowledgeGraphData) => void;
  onOpenPanel?: (messageId: string, tab: 'run' | 'verdict') => void;
}) {
  const isUser = message.role === 'user';
  // 스트림으로 받은 답은 조각을 갖고 있고, 다시 읽은 답은 저장된 기록으로 만든다
  const runParts = useMemo(() => (message.role === 'assistant' ? storedParts(message) : []), [message]);
  const [iframeHeight, setIframeHeight] = useState(400);
  const hasKnowledgeGraph = message.knowledgeGraph && message.knowledgeGraph.nodes?.length > 0;

  // Detect shopping data
  const shoppingData = useMemo(() => parseShoppingData(message.content), [message.content]);

  // Detect map data — prefer structured message.mapData (정공법), fallback to content parsing (해킹)
  const mapData = useMemo(() => {
    // 1. 정공법: orchestrator → streaming.ts → message.mapData 직접 전달
    if ((message as any).mapData?.markers?.length > 0 || (message as any).mapData?.route) {
      return (message as any).mapData as MapData;
    }
    // 2. Fallback: <!--MAP_DATA:...--> 마커에서 파싱 (ACP 직접 호출 시)
    return parseMapData(message.content);
  }, [message.content, (message as any).mapData]);

  // Detect chart HTML — 우선 message.chartHtml(정공법), 폴백은 본문 내
  // 완성 HTML 문서 블록 분리 (DB 리로드·ACP 직접 호출 경로 커버).
  // 차트+markdown 혼합 시 전체가 iframe으로 렌더되어 markdown이 깨지던
  // all-or-nothing 판정의 수리 (2026-07-18).
  const chartSplit = useMemo(() => {
    const explicit = (message as any).chartHtml as string | undefined;
    const content = typeof message.content === 'string' ? message.content : '';
    const docRe = /<!DOCTYPE[\s\S]*?<\/html\s*>|<html[\s\S]*?<\/html\s*>/i;
    const m = content.match(docRe);
    const html = explicit || (m ? m[0] : null);
    if (!html) return null;
    const text = m
      ? (content.slice(0, m.index) + content.slice((m.index || 0) + m[0].length)).trim()
      : content.trim();
    return { html, text };
  }, [message.content, (message as any).chartHtml]);

  // Detect if content is HTML that should be rendered in iframe
  const contentType = useMemo(() => {
    if (!message.content || typeof message.content !== 'string') return 'markdown';

    const content = message.content;

    // Skip short error HTML (e.g., "403 Forbidden" pages) — render as markdown
    if (content.length < 500 && (content.includes('Forbidden') || content.includes('Error') || content.includes('Not Found'))) {
      return 'markdown';
    }

    // Full HTML document (must be substantial content, not error pages)
    if ((content.includes('<html') || content.includes('<!DOCTYPE')) && content.length > 500) return 'html';

    // HTML fragments with substantial structure
    const htmlPatterns = [/<table[\s>]/i, /<div[\s>]/i, /<style[\s>]/i];
    const hasHtmlTags = htmlPatterns.some(p => p.test(content));
    const hasClosingTags = /<\/[a-z]+>/i.test(content);

    if (hasHtmlTags && hasClosingTags) return 'html';

    return 'markdown';
  }, [message.content]);

  // User message - simple and clean
  if (isUser) {
    return (
      <div className="px-4">
        <div className="max-w-3xl mx-auto">
          <div className="flex justify-end">
            <div className="max-w-[85%]">
              <p className="inline-block rounded-2xl rounded-br-md bg-panel px-4 py-2.5 text-[15px] text-ink leading-relaxed whitespace-pre-wrap text-left">
                {message.content}
              </p>
              <p className="text-[11px] text-ink-faint mt-1 text-right">
                {message.timestamp.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // AI Response - natural flow
  return (
    <div className="px-4">
      <div className="max-w-3xl mx-auto">
        {/* Response content */}
        <div className="space-y-3">
          {shoppingData ? (
            <ShoppingResults data={shoppingData} />
          ) : mapData ? (
            <>
              <MapRenderer data={mapData} />
              {/* Render remaining text (answer without MAP_DATA marker) as markdown */}
              {(() => {
                const cleanContent = message.content.replace(/<!--MAP_DATA:[\s\S]*?-->/g, '').trim();
                if (!cleanContent) return null;
                return (
                  <div className="prose dark:prose-invert prose-slate max-w-none prose-p:text-ink-2 prose-p:text-[15px] prose-p:my-2 prose-strong:text-ink prose-a:text-accent-ink prose-ul:text-ink-2 prose-li:text-ink-2">
                    <ReactMarkdown remarkPlugins={[remarkGfm]} remarkRehypeOptions={markdownRemarkRehypeOptions} rehypePlugins={markdownRehypePlugins}>{cleanContent}</ReactMarkdown>
                  </div>
                );
              })()}
            </>
          ) : chartSplit ? (
            <>
              <HtmlContent content={chartSplit.html} iframeHeight={iframeHeight} setIframeHeight={setIframeHeight} />
              {chartSplit.text && (
                <div className="prose dark:prose-invert prose-slate max-w-none prose-p:text-ink-2 prose-p:text-[15px] prose-p:my-2 prose-strong:text-ink prose-a:text-accent-ink prose-ul:text-ink-2 prose-li:text-ink-2 prose-headings:text-ink prose-table:text-sm prose-th:text-ink-dim prose-td:text-ink-dim">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} remarkRehypeOptions={markdownRemarkRehypeOptions} rehypePlugins={markdownRehypePlugins}>{chartSplit.text}</ReactMarkdown>
                </div>
              )}
            </>
          ) : contentType === 'html' ? (
            <HtmlContent content={message.content} iframeHeight={iframeHeight} setIframeHeight={setIframeHeight} />
          ) : (
            <div className={cn(
              "prose dark:prose-invert prose-slate max-w-none",
              "prose-p:text-ink-2 prose-p:leading-7 prose-p:text-[15px] prose-p:my-2",
              "prose-headings:text-ink prose-headings:font-medium prose-headings:mt-4 prose-headings:mb-2",
              "prose-h1:text-lg prose-h2:text-base prose-h3:text-sm",
              "prose-strong:text-ink prose-strong:font-medium",
              "prose-a:text-accent-ink prose-a:no-underline hover:prose-a:underline",
              "prose-code:text-accent-ink prose-code:bg-panel/50 prose-code:px-1 prose-code:py-0.5 prose-code:rounded prose-code:text-sm prose-code:before:content-none prose-code:after:content-none",
              "prose-pre:bg-transparent prose-pre:border-0 prose-pre:p-0 prose-pre:my-3",
              "prose-ul:text-ink-2 prose-ol:text-ink-2 prose-ul:my-2 prose-ol:my-2",
              "prose-li:text-ink-2 prose-li:leading-7 prose-li:my-0.5",
              "prose-blockquote:border-line-strong prose-blockquote:text-ink-dim prose-blockquote:not-italic",
              "prose-table:text-sm prose-table:my-3",
              "prose-th:text-ink-dim prose-th:font-medium prose-th:bg-panel/30 prose-th:px-3 prose-th:py-2",
              "prose-td:text-ink-dim prose-td:px-3 prose-td:py-2 prose-td:border-line/30",
              "prose-hr:border-line/20 prose-hr:my-3",
              // Shopping card styling: h4 becomes card header
              "prose-h4:text-sm prose-h4:font-semibold prose-h4:mt-1 prose-h4:mb-1",
            )}>
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                remarkRehypeOptions={markdownRemarkRehypeOptions}
                rehypePlugins={markdownRehypePlugins}
                components={{
                  a({ href, children }) {
                    return (
                      <a
                        href={href || '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-accent-ink no-underline hover:underline hover:text-accent-ink transition-colors"
                      >
                        {children}
                      </a>
                    );
                  },
                  img({ src, alt }) {
                    return (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={src || ''}
                        alt={alt || ''}
                        loading="lazy"
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                        className="rounded-lg border border-line/30 object-cover w-28 h-28 my-1.5 bg-panel/30 hover:scale-105 transition-transform duration-200"
                      />
                    );
                  },
                  code({ node, className, children }) {
                    const match = /language-(\w+)/.exec(className || '');
                    const language = match ? match[1] : '';
                    const isInline = !match && !String(children).includes('\n');

                    if (isInline) {
                      return (
                        <code className="text-accent-ink bg-panel/50 px-1.5 py-0.5 rounded text-sm">
                          {children}
                        </code>
                      );
                    }

                    return (
                      <CodeBlock language={language}>
                        {String(children).replace(/\n$/, '')}
                      </CodeBlock>
                    );
                  },
                }}
              >
                {message.content}
              </ReactMarkdown>
            </div>
          )}

          {/* Artifact cards (generated files) */}
          {message.artifacts && message.artifacts.length > 0 && (
            <div className="mt-2 space-y-2">
              {message.artifacts.map((artifact: any, idx: number) => (
                <ArtifactCard key={idx} artifact={artifact} />
              ))}
            </div>
          )}

          {/* 통과하지 못한 답의 사유, 그리고 실행 요약 — 누르면 작업 패널 */}
          <VerdictNote parts={runParts} />
          <RunBar parts={runParts} metadata={message.metadata} onOpen={(tab) => onOpenPanel?.(message.id, tab)} />

          {/* Timestamp and feedback */}
          <div className="flex items-center gap-3 text-[11px] text-ink-faint group">
            <span>
              {message.timestamp.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}
            </span>
            <FeedbackButtons
              agentId={message.agentResults?.[0]?.agent_id || message.metadata?.agent_name || 'unknown'}
              query={message.content?.substring(0, 200)}
            />
            {hasKnowledgeGraph && onShowKnowledgeGraph && (
              <>
                <span>•</span>
                <button
                  onClick={() => onShowKnowledgeGraph(message.knowledgeGraph!)}
                  className="flex items-center gap-1 text-accent-ink/70 hover:text-accent-ink transition-colors"
                >
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="3" strokeWidth="2" />
                    <path strokeWidth="2" d="M12 1v6m0 6v6M1 12h6m6 0h6" />
                  </svg>
                  Knowledge Graph
                </button>
              </>
            )}
          </div>

        </div>
      </div>
    </div>
  );
}

// HTML content renderer
function HtmlContent({
  content,
  iframeHeight,
  setIframeHeight
}: {
  content: string;
  iframeHeight: number;
  setIframeHeight: (h: number) => void;
}) {
  const isFullDoc = content.includes('<html') || content.includes('<!DOCTYPE');
  const htmlContent = isFullDoc ? content : `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      margin: 0;
      padding: 16px;
      background: transparent;
      color: #cbd5e1;
      line-height: 1.6;
      font-size: 14px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 12px 0;
    }
    th, td {
      padding: 10px 14px;
      text-align: left;
      border-bottom: 1px solid rgba(51, 65, 85, 0.3);
    }
    th {
      color: #94a3b8;
      font-weight: 500;
      font-size: 12px;
    }
    tr:last-child td { border-bottom: none; }
    a { color: #a78bfa; text-decoration: none; }
    a:hover { text-decoration: underline; }
    h1, h2, h3 { color: #e2e8f0; margin: 16px 0 8px; font-weight: 500; }
    h1 { font-size: 18px; }
    h2 { font-size: 16px; }
    h3 { font-size: 14px; }
    code {
      background: rgba(30, 41, 59, 0.5);
      color: #a78bfa;
      padding: 2px 5px;
      border-radius: 3px;
      font-size: 13px;
    }
    pre {
      background: rgba(30, 41, 59, 0.3);
      border-radius: 6px;
      padding: 12px;
      overflow-x: auto;
    }
    pre code { background: none; padding: 0; }
  </style>
</head>
<body>
${content}
</body>
</html>`;

  return (
    <div className="w-full rounded-lg overflow-hidden">
      <iframe
        srcDoc={htmlContent}
        className="w-full border-0 bg-transparent"
        style={{ height: `${iframeHeight}px`, minHeight: '150px' }}
        onLoad={(e) => {
          const iframe = e.target as HTMLIFrameElement;
          try {
            const h = iframe.contentDocument?.body.scrollHeight || 300;
            // 차트 카드(약 800~900px)가 잘리지 않도록 — 600 캡은 인사이트 섹션을 자름
            setIframeHeight(Math.min(h + 20, 960));
          } catch {
            setIframeHeight(300);
          }
        }}
        sandbox="allow-scripts allow-same-origin"
      />
    </div>
  );
}

// Code block with syntax highlighting
function CodeBlock({ children, language }: { children: string; language: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(children);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Language display names
  const languageNames: Record<string, string> = {
    python: 'Python',
    py: 'Python',
    javascript: 'JavaScript',
    js: 'JavaScript',
    typescript: 'TypeScript',
    ts: 'TypeScript',
    java: 'Java',
    cpp: 'C++',
    c: 'C',
    csharp: 'C#',
    cs: 'C#',
    go: 'Go',
    rust: 'Rust',
    ruby: 'Ruby',
    php: 'PHP',
    swift: 'Swift',
    kotlin: 'Kotlin',
    sql: 'SQL',
    bash: 'Bash',
    shell: 'Shell',
    sh: 'Shell',
    json: 'JSON',
    yaml: 'YAML',
    xml: 'XML',
    html: 'HTML',
    css: 'CSS',
    scss: 'SCSS',
    markdown: 'Markdown',
    md: 'Markdown',
  };

  const displayLanguage = languageNames[language.toLowerCase()] || language.toUpperCase() || 'Code';

  return (
    <div className="relative group rounded-lg overflow-hidden my-3">
      {/* Header with language and copy button */}
      <div className="flex items-center justify-between px-4 py-2 bg-panel/80 border-b border-line/50">
        <span className="text-xs font-medium text-ink-dim">{displayLanguage}</span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1.5 text-xs text-ink-dim hover:text-ink transition-colors"
        >
          {copied ? (
            <>
              <svg className="w-4 h-4 text-good-ink" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              <span className="text-good-ink">Copied!</span>
            </>
          ) : (
            <>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      {/* Code content */}
      <SyntaxHighlighter
        language={language || 'text'}
        style={oneDark}
        customStyle={{
          margin: 0,
          padding: '16px',
          background: 'rgba(30, 41, 59, 0.5)',
          fontSize: '13px',
          lineHeight: '1.6',
        }}
        showLineNumbers={children.split('\n').length > 5}
        lineNumberStyle={{
          minWidth: '2.5em',
          paddingRight: '1em',
          color: 'rgba(148, 163, 184, 0.4)',
          userSelect: 'none',
        }}
      >
        {children}
      </SyntaxHighlighter>
    </div>
  );
}

