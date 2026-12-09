/**
 * logos_web 타입 정의
 */

// Session (Conversation) types
export interface Session {
  id: string;
  user_id: string;
  project_id?: string;
  title?: string;
  summary?: string;
  message_count: number;
  created_at: string;
  updated_at: string;
  last_message_at?: string;
}

export interface SessionListResponse {
  sessions: Session[];
  total: number;
}

export interface Message {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  agent_type?: string;
  tokens_used?: number;
  extra_data?: Record<string, any>;
  created_at: string;
}

export interface MessageListResponse {
  messages: Message[];
  total: number;
}

// Artifact types (에이전트가 생성한 파일)
export interface Artifact {
  type: string;           // 'pptx' | 'xlsx' | 'pdf' | 'docx' | 'csv' | 'png' | 'html'
  file_path: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  agent_id?: string;
  mode?: string;          // 'desktop_native' | 'artifact'
}

// 채팅 메시지·스트림 상태·그래프 타입은 hooks/useChat.ts 와 utils/streaming.ts 에 한 벌만 둔다.

// Memory types
export interface Memory {
  id: string;
  user_id: string;
  memory_type: 'fact' | 'preference' | 'context' | 'instruction';
  content: string;
  category?: string;
  importance: number;
  source_conversation_id?: string;
  is_active: boolean;
  access_count: number;
  last_accessed_at?: string;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}
