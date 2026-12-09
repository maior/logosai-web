# CLAUDE.md - logos_web Development Guidelines

Development guide for the logos_web Next.js frontend.

## Project Overview

| Item | Details |
|------|---------|
| **Project Name** | logos_web |
| **Tech Stack** | Next.js 14 + TypeScript + Tailwind CSS |
| **Port** | 8010 |
| **Backend** | logos_api (8090) |
| **Status** | Development |

## Service Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                     logos_web Service Architecture                   │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│   User Browser                                                       │
│        │                                                             │
│        ▼                                                             │
│   ┌─────────────────┐                                                │
│   │ logos_web (8010)│  Next.js Frontend                              │
│   │   app/          │                                                │
│   └────────┬────────┘                                                │
│            │ HTTP/SSE                                                │
│            ▼                                                         │
│   ┌─────────────────┐                                                │
│   │ logos_api (8090)│  FastAPI Backend                               │
│   │   /api/v1/      │                                                │
│   └────────┬────────┘                                                │
│            │                                                         │
│            ▼                                                         │
│   ┌─────────────────┐                                                │
│   │ ACP Server(8888)│  Agent Execution Runtime                       │
│   └─────────────────┘                                                │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

## Key Files

| File | Description |
|------|-------------|
| `app/page.tsx` | Main page (login + chat + sidebar) |
| `app/layout.tsx` | Root layout |
| `components/ChatView.tsx` | Unified chat UI component |
| `components/AppSidebar.tsx` | 사이드바 — 새 대화·검색·대화 목록·사용자 메뉴 (2026-12-10, 예전 헤더 + ConversationSidebar 대체) |
| `components/run/` | 실행 과정(RunTrace)·작업 패널(WorkPanel)·실행 흐름(FlowGraph)·그래프 통계(GraphStats) |
| `app/tokens.css` | 색 토큰 (밝은/어두운 테마) |
| `components/MessageList.tsx` | Message list display |
| `components/ChatInput.tsx` | Chat input |
| `components/SimpleStreamingIndicator.tsx` | Single-line SSE streaming status indicator |
| `utils/api.ts` | logos_api client |
| `utils/streaming.ts` | SSE streaming handler (includes answer extraction) |
| `utils/auth.ts` | JWT authentication utilities |
| `hooks/useChat.ts` | Chat state management hook |
| `hooks/useConversations.ts` | Conversation list management hook (NEW) |
| `components/ArtifactCard.tsx` | Artifact 파일 다운로드 카드 (NEW) |
| `types/index.ts` | TypeScript type definitions (NEW) |

## Starting the Server

```bash
# Install dependencies
cd logos_web
npm install

# Start development server
npm run dev
# → http://localhost:8010

# Production build
npm run build
npm run start
```

## Environment Configuration

`.env.local`:
```bash
NEXT_PUBLIC_API_URL=http://localhost:8090
NEXT_PUBLIC_API_VERSION=v1
NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=...   # MapRenderer 지도 키 (2026-11-19)
```

⚠️ **키는 소스에 두지 않는다** (2026-11-19). `MapRenderer.tsx` 에 지도 키가 하드코딩돼 공개
저장소(logosai-web)로 나갈 수 있었다. 값은 `.env.local`(gitignore), `.env.example` 엔 이름만.
키가 없으면 지도 자리에 "지도 키가 설정되지 않았습니다"를 띄운다. 시험 `node utils/mapsKey.test.mjs`
가 소스 트리 전체에서 `AIza…` 문자열을 찾는다.

⚠️ **`NEXT_PUBLIC_*` 는 빌드 때 번들에 박힌다 — 그리고 서비스는 production 모드다.**
`scripts/start.sh` 는 `.next` 가 **없을 때만** 빌드한다. 그래서 코드·`.env.local` 을 바꾸고
재기동만 하면 **옛 번들이 그대로 뜬다** (2026-11-19: 지도 키 '확인'이 실은 하드코딩된 옛 번들을
본 것이었다). 반영 순서: `npm run build` → 감독 해제 → stop.sh → start.sh → 감독 재설치.

## SSE Event Handling

### Supported Events

| Event | Handled | Description |
|-------|---------|-------------|
| `memory_context` | ✅ | User memory loaded (brain badge + purple log) (NEW) |
| `initialization` | ✅ | System initialization |
| `ontology_init` | ✅ | Ontology analysis started |
| `multi_agent_init` | ✅ | Multi-agent processing started |
| `query_analysis_started` | ✅ | Query analysis started |
| `intent_analysis` | ✅ | Intent analysis |
| `agent_scoring` | ✅ | Agent scoring |
| `agents_selected` | ✅ | Agent selection complete |
| `agent_started` | ✅ | Agent execution started |
| `agent_completed` | ✅ | Agent execution completed |
| `integration_started` | ✅ | Result integration started |
| `integration_completed` | ✅ | Result integration completed |
| `final_result` | ✅ | Final result |
| `message_saved` | ✅ | Message saved |
| `error` | ✅ | Error handling |

### final_result Structure

```javascript
// Triple-nested structure handling
{
  "event": "final_result",
  "data": {
    "code": 0,
    "data": {
      "result": "## Result...",
      "agent_results": [...],
      "metadata": {...}
    }
  }
}
```

## Testing

```bash
# Generate JWT token (Python)
python -c "
from datetime import datetime, timedelta, timezone
from jose import jwt
expire = datetime.now(timezone.utc) + timedelta(hours=24)
payload = {'sub': 'test@example.com', 'exp': expire, 'type': 'access'}
print(jwt.encode(payload, 'your-super-secret-key-change-this-in-production', algorithm='HS256'))
"

# Test server connection
curl http://localhost:8010

# Test logos_api connection
curl http://localhost:8090/health
```

## Important Notes

### 1. JWT Token Required
- logos_api requires JWT authentication
- Generate a token using Python for testing
- The email in the token must exist in the database

### 2. CORS Configuration
- API proxy is configured via Next.js rewrites
- `/api/*` → `http://localhost:8090/api/*`

### 3. SSE Streaming (Important)
- Requires `text/event-stream` Accept header
- Be aware of the triple-nested final_result structure
- **CRLF line handling**: Server sends `\r\n`, `rawLine.trim()` is required

## Streaming System Details (CRITICAL)

### Streaming Architecture

```
User Input → useChat.ts → startChatStream() → SSE Events → UI Update
                              ↓
                    streaming.ts (processEvent)
                              ↓
               ┌──────────────┼──────────────┐
               ↓              ↓              ↓
        State Update    Final Message    Error Handle
               ↓              ↓
     SimpleStreamingIndicator  MessageList
```

### Core Components

#### 1. SimpleStreamingIndicator.tsx
- **Role**: Single-line streaming progress display
- **Features**:
  - Animated pulse dot
  - Stage-specific icons (🔍 analyzing, 🎯 selecting, ⚙️ executing, etc.)
  - Shimmer effect text
  - Current agent badge

```typescript
// Usage in ChatView.tsx
{streamingState && streamingState.isProcessing && (
  <SimpleStreamingIndicator state={streamingState} />
)}
```

#### 2. streaming.ts - Answer Extraction Logic
Extracts clean answers from agent responses:

```typescript
// 0. 다단계 워크플로우 → 마지막 stage 만 (stageFilter.mjs, 2026-07-07)
//    metadata.result_evaluation.fallback_to_full=true 면 전체 유지
const forceFull = !!(metadata?.result_evaluation?.fallback_to_full);
filterLastStage(agentResults, forceFull)

// 1. Try extracting answer from agent_results
extractCleanResponse(agentResults, forceFull)

// 2. Fall back to extracting from the result field
extractAnswerFromContent(rawResult)

// 3. JSON response handling
// "json\n{\"answer\": \"...\", \"source\": \"...\"}" → "..." extraction
```

**🎯 CRITICAL 동기화 (2026-07-07)**: `stageFilter.mjs` 의 마지막 stage 규칙은
logos_api 의 `chat_service.extract_display_content` /
`orchestrator_service._shape_final_content` 와 동일해야 한다 (스트리밍 표시 =
DB 저장 = data.result). 규칙 변경 시 세 곳 + 테스트
(`utils/stageFilter.test.mjs`, `logos_api/tests/test_final_result_shaping.py`)
동시 수정. 상세: `logos_api/CLAUDE.md` "다단계 최종 결과 정리 + 쿼리 기반 평가".

#### 3. SSE Line Parsing Notes
```typescript
// CRITICAL: CRLF handling is required
for (const rawLine of lines) {
  const line = rawLine.trim();  // Must remove \r!
  if (line.startsWith('event:')) {
    currentEvent = line.slice(6).trim();
  } else if (line.startsWith('data:')) {
    currentData = line.slice(5).trim();
  } else if (line === '' && currentData) {
    // Process event
  }
}
```

### Streaming Stages (STAGE_CONFIG)

| Stage | Icon | Description |
|-------|------|-------------|
| `connecting` | 🔗 | Connecting |
| `initializing` | ⚡ | Initializing |
| `analyzing` | 🔍 | Analyzing query |
| `selecting` | 🎯 | Selecting agents |
| `agents_ready` | 🤖 | Agents ready |
| `planning` | 📋 | Planning workflow |
| `executing` | ⚙️ | Executing |
| `integrating` | 🔄 | Integrating results |
| `streaming` | 📡 | Generating response |
| `completed` | ✨ | Completed |

### Test Commands

```bash
# Direct SSE streaming test
curl -s -X POST 'http://localhost:8090/api/v1/chat/stream' \
  -H 'Content-Type: application/json' \
  -H 'Accept: text/event-stream' \
  -d '{"query": "1+1", "email": "test@example.com"}'

# Count events
curl ... | grep "^event:" | wc -l

# Check final_result only
curl ... | grep "final_result" -A 1
```

### Debugging

Check in browser console:
```
[useChat] Starting chat stream...
[SSE] Event: initialization
[SSE] Event: agents_selected
[SSE] Event: agent_started
[SSE] Event: agent_completed
[SSE] Event: final_result
[Streaming] final_result parsed: {hasAnswer: true, answerLength: 123, ...}
[useChat] Received message via onMessage callback
```

### Troubleshooting

| Problem | Cause | Solution |
|---------|-------|----------|
| 0 events received | CRLF line handling missing | Verify `rawLine.trim()` |
| JSON response displayed raw | Answer extraction failed | Check `extractAnswerFromContent` |
| Message appears then disappears | React state issue | Check `messageReceivedRef` |
| Result truncated (e.g., 277 chars) | LLM response truncated at ACP server | See below |

### Result Truncation Issue (CRITICAL)

**Symptom**: Response ends with `"reasoning":...` and is truncated at around 277 characters

**Cause**: LLM response is truncated at the ACP server level
- `agent_results[].result.content` contains incomplete JSON
- Truncated in the form `"answer": "...", "source": "...", "reasoning":...`

**Frontend workaround** (streaming.ts):
```typescript
// Can extract answer even from truncated JSON
const answerMatch = jsonStr.match(/"answer"\s*:\s*"((?:[^"\\]|\\.)*)"/);
if (answerMatch) {
  return answerMatch[1]
    .replace(/\\n/g, '\n')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}
```

**Root cause fix**: Check response length limits in the ACP server or LLM agents
- Review agent code in `logosai/logosai/examples/agents/`
- Check `max_tokens` settings in LLM API calls (llm_search_agent: 3000, internet_agent: 50000, etc.)

## Related Fixes (2026-01-30)

### task_classifier_agent Template Bug Fix (Resolved)
**File**: `logosai/logosai/examples/agents/task_classifier_agent.py` (lines 318-332)

**Problem**: Langchain ChatPromptTemplate mistakenly treated curly braces as template variables
1. Pydantic's `get_format_instructions()` includes JSON examples (`{...}`)
2. agents.json capabilities stored as dicts, producing curly braces when stringified

**Error**: `'Input to ChatPromptTemplate is missing variables {"'id'"}'`

**Fix (2026-01-31)**:
```python
# Escape curly braces in both format_instructions and agent_descriptions
format_instructions = self.output_parser.get_format_instructions()
format_instructions_escaped = format_instructions.replace("{", "{{").replace("}", "}}")

agent_descriptions_joined = "\n".join(agent_descriptions)
agent_descriptions_escaped = agent_descriptions_joined.replace("{", "{{").replace("}", "}}")

formatted_system_template = system_template.format(
    agent_descriptions=agent_descriptions_escaped,
    format_instructions=format_instructions_escaped
)
```

### Ontology System Verification (Confirmed Working)

- `unified_query_processor.py` uses LLM-based agent selection (`_select_agent_by_llm()`)
- No hardcoded keyword matching (Samsung domain exception for business requirements)
- Agent metadata (description, capabilities, tags) is passed to the LLM for semantic matching

## Conversation History Sidebar (NEW 2026-02-03)

> ⚠️ 2026-12-10 에 `AppSidebar.tsx` 로 대체됐다. 아래는 당시 기록이고, 지금 구조는 맨 아래 "채팅 화면 개편" 절.

### Features

- **Conversation list**: Displays all user conversation sessions
- **Conversation switching**: Click to load a previous conversation
- **New conversation**: Create a new session with the "New Chat" button
- **Conversation deletion**: Double-click to confirm and delete
- **Collapse/expand**: Toggle button to show/hide the sidebar

### Usage

```
1. After login, click the left arrow button to open the sidebar
2. Select a previous conversation from the list to load message history
3. Click "New Chat" button to start a new conversation
4. Hover over a conversation item to reveal the delete button
5. Click the delete button twice to confirm deletion
```

### Architecture

```
page.tsx (state management)
    ├── ConversationSidebar (conversation list)
    │   ├── New Chat button
    │   ├── Conversation list (Session[])
    │   └── Delete confirmation logic
    │
    └── ChatView (chat UI)
        ├── sessionId prop → load session
        ├── loadMessages → restore messages
        └── sendMessage → send message
```

### API Integration

| Feature | API | Description |
|---------|-----|-------------|
| Session list | `GET /api/v1/sessions` | Retrieve user conversation list |
| Session creation | `POST /api/v1/sessions` | Create a new conversation session |
| Session deletion | `DELETE /api/v1/sessions/{id}` | Delete a conversation session |
| Message retrieval | `GET /api/v1/sessions/{id}/messages` | Retrieve session messages |

### Authentication

logos_api supports both JWT and email-based authentication.
For Google OAuth users, authentication is done via the `X-User-Email` header.

```typescript
// utils/api.ts - getHeaders()
export function getHeaders(): HeadersInit {
  const token = tokenManager.getToken();
  const email = tokenManager.getEmail();
  return {
    'Content-Type': 'application/json',
    ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
    ...(email ? { 'X-User-Email': email } : {}),
  };
}
```

### logosus Schema Compatibility

Updated to match the logos_api logosus schema migration:
- User identification: UUID `user_id` (internal), `email` (API-compatible)
- Conversation sessions: `Conversation` model (logosus.conversations table)
- Messages: `Message` model (logosus.messages table)

## Development Process (MANDATORY)

### 1. 분석 → 2. 계획 → 3. 구현 → 4. 테스트 → 5. 평가 → 6. 문서화

**⚠️ "완료" 선언 금지 조건:**
- UI 변경인데 **실제 브라우저에서 확인하지 않은 경우**
- 새 컴포넌트인데 **실제 렌더링을 확인하지 않은 경우**
- DB 관련 변경인데 **리로드 후 데이터 유지를 확인하지 않은 경우**
- 빌드 에러가 남아있는 경우

### Testing Checklist

- [ ] TypeScript 빌드 확인 (`npx tsc --noEmit` 또는 `npm run build`)
- [ ] 서버 재시작 후 `http://localhost:8010` 접속 확인
- [ ] **실제 브라우저에서 UI 동작 확인** (스크린샷 또는 직접 확인)
- [ ] **리로드 후 데이터 유지 확인** (세션/메시지 복원)
- [ ] SSE 이벤트 수신 + 파싱 정상 동작

## Backend Changes Require E2E Testing (MANDATORY)

When the SSE response format in logos_api changes, you must verify compatibility with the `streaming.ts` extraction logic in logos_web.

**Key verification items**:
1. `final_result` event triple-nested structure (`data.data.result`) parses correctly
2. `extractCleanResponse(agentResults)` extracts the answer successfully
3. `extractAnswerFromContent(content)` handles JSON/text correctly
4. Actual answer is displayed instead of "No response received."
5. **`artifacts` 배열이 있으면 ArtifactCard가 렌더링되는지 확인**
6. **리로드 후 메시지 + artifacts가 유지되는지 확인**

> For detailed testing procedures, refer to the "Mandatory E2E Test Rules" section in `logos_api/CLAUDE.md`

## Related Documentation

- [../logos_api/CLAUDE.md](../logos_api/CLAUDE.md) - Backend API guide
- [../CLAUDE.md](../CLAUDE.md) - Main project guide

## Memory UI Indicator (NEW 2026-02-08)

When user memories are loaded, visual feedback is displayed in the streaming UI:

### StreamingState Extension

```typescript
// utils/streaming.ts
export interface StreamingState {
  // ... existing fields ...
  memoryCount?: number;  // Number of loaded memories
}
```

### memory_context SSE Event Handling

```typescript
// streaming.ts processEvent()
case 'memory_context':
  return {
    state: { ...currentState, memoryCount: data.memory_count || 0 },
  };
```

### UI Display

| Location | Component | Display |
|----------|-----------|---------|
| Streaming log | `SimpleStreamingIndicator.tsx` | `🧠 User memories: 3 referenced` (purple) |
| Processing label | `MessageList.tsx` (ThinkingMessage) | `🧠 3` badge (purple) |

### SSE Event Order

```
[memory_context] → initialization → ontology_init → ... → final_result → message_saved
```

`memory_context` is only emitted for users with existing memories, and it appears before `initialization`.

---

## SSE Bidirectional V2 — InteractionDialog (NEW 2026-04-02)

에이전트 실행 전 사용자와 사전 인터랙션을 수행하는 UI 시스템.

### InteractionDialog.tsx

4종 인터랙션 타입을 지원하는 다이얼로그 컴포넌트:

| 타입 | UI | 설명 |
|------|-----|------|
| `confirm` | Yes/No 버튼 | 위험 작업 확인 |
| `select` | 라디오 버튼 목록 | 단일 선택 |
| `checkbox` | 체크박스 목록 | 복수 선택 |
| `form` | 입력 필드 그룹 | 구조화 입력 (제목, 날짜 등) |

### streaming.ts — interaction_required 이벤트 처리

```typescript
// streaming.ts processEvent()
case 'interaction_required':
  return {
    state: {
      ...currentState,
      pendingInteraction: {
        requestId: data.request_id,
        type: data.type,        // 'confirm' | 'select' | 'checkbox' | 'form'
        message: data.message,
        options: data.options,
        fields: data.fields,
      },
    },
  };
```

### StreamingState 확장

```typescript
export interface StreamingState {
  // ... existing fields ...
  pendingInteraction?: {
    requestId: string;
    type: 'confirm' | 'select' | 'checkbox' | 'form';
    message: string;
    options?: string[];
    fields?: { name: string; label: string; type: string; required?: boolean }[];
  };
}
```

### 사용자 응답 전송

```typescript
// InteractionDialog에서 사용자 응답 후
await fetch(`/api/v1/interaction/${requestId}`, {
  method: 'POST',
  body: JSON.stringify({ response: userResponse }),
});
```

### SSE 이벤트 순서 (인터랙션 있는 경우)

```
initialization → interaction_required → (사용자 응답 대기) → agent_started → ... → final_result
```

---

---

## Artifact System — 파일 다운로드 (NEW 2026-04-05)

에이전트가 생성한 파일(PPT, Excel 등)을 채팅 메시지에 다운로드 카드로 표시.

### 데이터 흐름

```
에이전트 (file_path, file_name, file_size 반환)
  → 오케스트레이터 (_extract_artifacts → artifacts 배열)
  → SSE final_result.data.data.artifacts
  → streaming.ts (artifacts 추출 → finalMessage.artifacts)
  → useChat.ts (Message.artifacts)
  → MessageList.tsx (ArtifactCard 렌더링)
  → 사용자 Download 클릭 → /api/v1/artifacts/download
```

### Artifact 타입

| 타입 | 아이콘 | 에이전트 |
|------|--------|----------|
| `pptx` | P (빨강) | pptx_generator_agent |
| `xlsx` | X (초록) | (향후) |
| `pdf` | PDF (빨강) | document_agent |
| `docx` | W (파랑) | (향후) |
| `csv` | CSV (파랑) | (향후) |

### 컴포넌트

| 파일 | 역할 |
|------|------|
| `components/ArtifactCard.tsx` | 파일 아이콘 + 이름 + 크기 + Download 버튼 |
| `types/index.ts` | `Artifact` 인터페이스 |
| `hooks/useChat.ts` | `Message.artifacts` 필드 |
| `utils/streaming.ts` | `final_result`에서 `artifacts` 추출 |

### API

| 엔드포인트 | 설명 |
|-----------|------|
| `GET /api/v1/artifacts/download?file_path=...&file_name=...` | 파일 다운로드 |

### final_result 구조 (artifacts 포함)

```json
{
  "event": "final_result",
  "data": {
    "code": 0,
    "data": {
      "result": "PPT 3장 생성 완료",
      "agent_results": [...],
      "artifacts": [
        {
          "type": "pptx",
          "file_path": "/tmp/SpaceX.pptx",
          "file_name": "SpaceX.pptx",
          "mime_type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          "file_size": 32768,
          "agent_id": "pptx_generator_agent"
        }
      ]
    }
  }
}
```

---

## /admin — 판정은 한 곳에서만 (2026-07-31)

`/admin` 은 **집행(관리 동작)** 화면이고, LogosPulse 는 **관측**으로 남는다.

### 원칙

> **판정은 한 곳에서만 나온다. Pulse 가 판정하고 `/admin` 은 그것을 읽는다.**

예전 `/admin` 은 ACP 를 직접 불러 성공률·유휴 에이전트를 **자체 계산**했다.
같은 사실을 Pulse 도 판정하므로 두 화면의 숫자가 갈렸고, 어느 쪽을 믿을지 알 수
없었다 (레지스트리 ↔ 라이브 ↔ KG 가 서로 다른 수를 말하던 문제와 같은 부류).

### 읽기 경로

| 무엇 | 원천 | 근거 |
|------|------|------|
| 실행·성공률·비용, 에이전트별 수치 | Pulse `GET /api/v1/dashboard` | ACP `/api/failures/stats` 는 같은 사실의 두 번째 장부였다 |
| 유령·잔재·미사용(유휴) 판정 | Pulse `GET /api/v1/system/drift` | `agents_live_not_observed` 가 예전의 "idle agents" 자체 계산과 같은 판정 |
| 원천별 자산 수 + 원천 간 불일치 | Pulse `GET /api/v1/system/assets` | 불일치(`discrepancies`)도 Pulse 가 판정 — 프론트는 빼기 계산 금지 |
| 서비스 가동 여부 | Pulse `GET /api/v1/system/topology` | 브라우저가 포트를 직접 찌르면 위치·CORS 에 따라 답이 갈린다 |
| **살아있는 에이전트 명부**(id/name/type/description) | **ACP** `list_agents` | 판정이 아니라 정체성. Pulse 는 개수만 알고 설명·타입이 없다 |
| **ACP 자신의 버전·uptime·auto-select** | **ACP** `get_server_info` | ACP 런타임의 사실. Pulse 가 노출하지 않는다 |
| **파이프라인 원시 이벤트** | **ACP** `/api/pipeline/events` (SSE) | 판정이 아니라 사건. Pulse 는 이걸 스트리밍하지 않는다 |

`drift` 그룹의 `covers` 필드가 흡수한 `assets.discrepancies` 항목은 화면에서 뺀다
(`selectDiscrepancies`). 같은 사실을 두 번 말하면 판정을 한 곳에 모은 의미가 없다.

### 쓰기 경로 (⚠️ 아직 구현하지 않음)

```
브라우저(/admin) → logos_api(:8090) → ACP(:8888)
```

에이전트 상태 스키마가 아직 없어 이번엔 쓰기 동작을 만들지 않았다.
앞으로 **은퇴·비활성·재배포**를 붙일 때:

- ❌ 브라우저 → ACP 직접 호출 — 인증도 감사 기록도 없는 경로다
- ❌ Pulse 에 쓰기 — 관측 도구에 쓰기를 붙이면 그 수치가 실측인지 조작된
  결과인지 구분할 수 없게 된다
- ✅ 브라우저 → `NEXT_PUBLIC_API_URL`(logos_api) → ACP — 누가 무엇을 바꿨는지 남는다

### "모름"과 "없음"은 다르다 (CRITICAL)

Pulse 가 죽어도 화면은 깨지지 않지만, **0 이나 "이상 없음"으로 렌더하면 안 된다.**
판정 원천을 못 읽으면 순수 헬퍼가 `null` 을 돌려주고 화면은 `?` / `SourceUnavailable`
로 "판정 원천을 읽을 수 없음"을 명시한다. Overview 상단에는 죽은 원천 목록 배너가 뜬다.

에이전트 행은 세 상태를 구분한다:

| 표시 | 뜻 |
|------|-----|
| `?` (amber) | Pulse 를 못 읽음 — **모름** |
| `—` | Pulse 는 읽혔고 이 기간 호출이 0 — **없음** |
| `93%` | 실제 판정값 |

### 파일

| 파일 | 역할 |
|------|------|
| `utils/adminSources.mjs` | 원천 상태 3-상태(loading/ok/unavailable) + 판정 정규화 순수 함수. **어떤 함수도 성공률·유령·불일치를 스스로 계산하지 않는다** |
| `utils/adminSources.test.mjs` | `node utils/adminSources.test.mjs` (러너 부재 — 저장소 관례) |
| `app/admin/page.tsx` | 화면. 상단 주석에 읽기/쓰기 경계 명시 |

환경변수: `NEXT_PUBLIC_ACP_URL` · `NEXT_PUBLIC_PULSE_API` · `NEXT_PUBLIC_PULSE_UI` (`.env.example` 참조)

---

## /docs — 사본을 만들지 않는다 (2026-08-03)

저장소 전역에 흩어진 HTML 문서 **89건**의 카탈로그. 7개 저장소(`docs/`,
`forge/docs/`, `logos_rpa/docs/`, `logos_rpa/logos_orama/`, `ontology/docs/`,
`logosai/docs/`, `logosai/samples/standard_protocols/`)에서 모은다.

### 원칙

> **원본을 복사하지 않는다. URL 이 곧 저장소 경로다.**

예전에는 `scripts/sync-docs.sh` 가 `docs/*.html` 을 `public/docs-files/` 로
복사했다. 그 사본은 두 가지로 배신했다:

| 배신 | 실측 |
|------|------|
| 복사 대상이 일부뿐 | 89건 중 38건만 복사 — 나머지 51건은 파일로만 존재 |
| 복사됐는데 링크 없음 | `logosai-kt-agentic-seminar` · `logosai-vs-langchain-comparison` 2건이 사본에는 있으나 매니페스트에 없어 아무 데서도 못 감 |

이제 `/api/doc/<저장소 상대 경로>` 가 디스크에서 직접 읽는다. 사본이 없으므로
어긋날 것도 없다. URL 계층 = 저장소 계층이라 문서 안의 **상대 링크**
(`../docs/x.html`, 형제 `.html`, `assets/style.css`)가 재작성 없이 그대로 맞는다.

### 분류 규칙

주제(FORGE·온톨로지·ACP)가 아니라 **문서가 답하는 질문의 종류**로 가른다.
같은 FORGE 문서라도 "무엇을 만들 것인가(설계)"·"지금 무엇이 도는가(아키텍처)"·
"재봤더니 어땠나(진단)"는 읽는 사람도 읽는 시점도 다르다.

`설계` · `아키텍처` · `진단/검증/진행` · `가이드` · `개념 설명` · `포지셔닝` ·
`연구(LogosOrama)` · `대외 제안` 8종. 규칙 문장은 화면 상단에 그대로 노출된다.

### 서브카테고리 — 두 번째 축은 **대상** (2026-08-04)

그룹 안에서 다시 "무엇에 관한 것인가"로 나눈다. 축이 그룹마다 다른 건 타협이
아니라 코퍼스가 그렇게 생겼기 때문이다 — 시스템 문서는 **하위 시스템**(ACP·
온톨로지·FORGE·연합·관측·SDK·명부·RPA), 제안은 **청중**(공공·금융·기업·일반),
연구는 **연구의 어느 부분**(모델·실험·데이터·출판·기록).

**매니페스트에 필드를 더하지 않는다.** 판정 근거는 이미 있는 `tags` 뿐이다
(사람이 문서마다 손으로 적으면 그 순간부터 태그와 어긋난다 — 사본을 만들지
않는 것과 같은 이유). 규칙은 순서가 있고 먼저 맞는 것이 이긴다.

**억지로 2단을 만들지 않는다** (`logos_pulse/.../pulseNav.mjs` 선례). 문서 8건
이상 **그리고** 갈래 3개 이상인 그룹만 서브메뉴를 갖는다 — 현재 5/8:

| 서브메뉴 있음 | 없음 (이유) |
|---|---|
| 설계 14 · 아키텍처 20 · 진단 12 · 연구 20 · 제안 11 | 가이드 3 · 포지셔닝 4 (한 화면에 다 보인다) · 개념 설명 5 (전부 온톨로지 — 갈라질 것이 없다) |

### 겹침 — 근거 없는 "비슷함"은 금지

유사도 점수만 보여 주면 반증할 수 없고, 한 번 틀리면 아무도 안 믿는다.
모든 판정은 **무엇이 겹쳤는지**를 함께 돌려준다. 성격이 다른 셋을 구분한다:

| 갈래 | 근거 | 뜻 |
|------|------|-----|
| **시리즈** | 파일명 버전 접미사 · 제목의 `N편` 표기 (사람이 남긴 선언) | 정상. 최신판만 알려주면 된다 |
| **중복 후보** | 같은 그룹 + 태그 Jaccard ≥0.5 + (지도 역할 충돌 \| 변별 어휘 4개 이상) | 손볼 것 |
| **동반** | 같은 대상이 2개 이상 그룹에 걸침 | **의도된 분리 — 결함이 아니다** |

`presentation`·`seminar`·`comparison` 은 지도 역할에서 **일부러 뺐다**. 형식이지
역할이 아니다 — 이 구분이 없을 때 서로 다른 두 제안 덱이 중복으로 잡혔다.

2026-08-04 실측: 중복 후보 3 · 시리즈 2 · 동반 대상 5 (89건 중 12건이 걸림).

### 파일

| 파일 | 역할 |
|------|------|
| `app/docs/manifest.ts` | **데이터만** — 경로·제목·설명·날짜·태그. 판정 없음 |
| `utils/docCatalog.mjs` | **판정** — 분류·정렬·신선도·필터·딥링크 순수 함수 |
| `utils/docSubjects.mjs` | **판정** — 서브카테고리(대상) 규칙 · 서브메뉴 자격 |
| `utils/docOverlap.mjs` | **판정** — 시리즈 · 중복 후보 · 동반 |
| `utils/docCatalog.test.mjs` | `node utils/docCatalog.test.mjs` (38 케이스) |
| `utils/docSubjects.test.mjs` | `node utils/docSubjects.test.mjs` (23 케이스) |
| `utils/docOverlap.test.mjs` | `node utils/docOverlap.test.mjs` (25 케이스 — 실제 문서 픽스처, **거짓 양성 4건을 명시적으로 고정**) |
| `app/api/doc/[...path]/route.ts` | 원본 서빙. `ALLOWED_ROOTS` + 확장자 허용목록 + realpath 경계 검사 |
| `app/docs/page.tsx` | 화면. 렌더만 한다 |
| `scripts/check-doc-links.mjs` | 죽은 링크 · **미등록 문서** · 날짜 드리프트 · HTTP 200 |

### 검색 · 딥링크

검색은 **제목 · 설명 · 태그 · 경로** 4개 필드만 본다. 문서 본문(HTML)은 검색하지
않으며 그 사실을 화면에 명시한다 — 본문까지 찾는다고 믿으면 "없음"을 오해한다.

주소는 `#g=<분류>&s=<대상>&q=<검색어>&view=overlap`. 카탈로그는 사람이 링크로
건네는 물건이라, 고른 서브카테고리와 검색어가 리로드/공유 후에도 남아야 한다.
모르는 값은 조용히 버린다 (낡은 링크로 화면이 죽으면 안 된다).

### 새 문서를 추가할 때

1. 원본 HTML 을 자기 저장소의 `docs/` 에 둔다 (복사 단계 **없음**)
2. 새 디렉토리면 `route.ts` 의 `ALLOWED_ROOTS` + `check-doc-links.mjs` 에 한 줄
3. `app/docs/manifest.ts` 에 항목 등록
4. `node scripts/check-doc-links.mjs --http` 로 검증

②를 빼먹으면 라우트가 404 를 내고, ③을 빼먹으면 "미등록 문서" 오류가 난다 —
과거 2건이 조용히 사라졌던 실패 방식을 검사기가 잡는다.

`updated` 는 git 커밋일과 파일 mtime 중 나중. git 미추적 파일은 `tracked:false`
로 표시하고 화면에 `~` 를 붙인다 — **"오래된 날짜"와 "근거 없는 날짜"는 다르다.**

---

## /monitoring 로그 콘솔 (2026-11-19)

화면 폭 전체를 쓰는 콘솔 하나. "Needs attention" 은 옆 칸이 아니라 같은 콘솔의 탭이다.
판정은 `utils/logView.mjs`(순수 함수), 그리기는 `components/monitor/LogConsole.tsx`.

| 판정 | 규칙 |
|------|------|
| 줄 나누기 | loguru · python logging · uvicorn/aiohttp 접근 로그 · 꾸밈 없는 줄 → 시각·레벨·출처·메시지·HTTP |
| 레벨 | **줄에 적힌 레벨이 먼저**(INFO 줄의 "Error:" 는 info). 적힌 게 없으면 내용으로(`Traceback` → error, `⚠`/`Warning:` → warn). 5xx 는 INFO 로 적혀도 error |
| 반복 | 연속된 같은 줄(서비스·출처·메시지가 같고 시각만 다름)은 `×N` 으로 접는다 |
| 묶음 | Needs attention 은 같은 메시지끼리 묶어 횟수·처음–마지막 시각 |

**필터는 검색창이 아니라 조건식이다**: 단어(AND) · `-단어` · `"구절"` · `svc:acp,forge` ·
`level:warn` · `status:5xx|404` · `path:/api`. 모르는 `키:값` 은 단어로 남긴다(조건이 조용히
사라지면 '없음'으로 오독한다). 조건은 칩으로 보이고, `svc:` 는 서비스 칩에도 반영된다 —
두 장치가 다른 말을 하지 않게. `/` 로 필터, Esc 로 지우기.

시험: `node utils/logView.test.mjs` (36, 실측 로그 줄) · `node utils/monitorView.test.mjs` (33).
린트: logos_web 에는 ESLint 설정이 없고 Next 16 에서 `next lint` 가 사라졌다 — `npx tsc --noEmit` 만 돈다.

---

## 채팅 화면 개편 (2026-12-09~10)

logos_api 는 바꾸지 않았다. 서버 이벤트는 그대로 받고, 화면 쪽에서 다시 묶는다.
**판단은 `utils/*.mjs` 순수 함수, 컴포넌트는 그리기만** — 시험은 `node utils/<이름>.test.mjs`.

| 층 | 판단 (시험) | 그리기 |
|----|------|--------|
| 메시지 조각 | `parts.mjs` — 이벤트 → text·plan·step·ask·artifact·verdict·error (`parts.test.mjs`, 녹화 4종 `fixtures/sse/`) | `streaming.ts` 가 `state.parts`·`finalMessage.parts` 로 싣는다 |
| 실행 과정·판정 | `runView.mjs` — 단계 묶음·요약·저장된 대화 복원 | `components/run/RunTrace.tsx`(RunTrace·RunBar·VerdictNote) · `WorkPanel.tsx` |
| 실행 흐름 그림 | `flowGraph.mjs` — 질문 → 단계 → 답 배치, 그래프 점과 짝짓기 | `components/run/FlowGraph.tsx` (그래프 창에서 기존 그래프 **아래**) |
| 그래프 통계 | `graphStats.mjs` — 종류별 개수·연결 수·에이전트별 시간 | `components/run/GraphStats.tsx` (그래프 창 Stats 탭) |
| 사이드바 | `sidebar.mjs` — 날짜 묶음·제목 검색·시각 표기·사용자 메뉴 | `components/AppSidebar.tsx` |
| 테마 | `theme.mjs` — 저장값·시스템 설정 → 테마, 토큰만 쓰는 파일 목록 | `app/tokens.css` · `components/ThemeToggle.tsx` |
| 랜딩 3D | `graph3d.mjs` — 점 구름·회전·투영·장면 | `components/landing/Graph3D.tsx` (canvas 2D) |

| 지킬 것 | 이유 |
|---|---|
| **단계와 시간은 실행 기록(조각)에서 가져온다** | 서버의 `knowledge_graph_visualization` 은 동시에 돈 에이전트를 `THEN` 으로 이어 차례로 돈 것처럼 적고, 마지막 에이전트의 `execution_time` 에 요청 전체 시간을 적는다(녹화 실측: 6.25초, 실제 2.4초). 기존 그래프는 그 데이터를 그대로 그리고, 실행 흐름·Stats 는 쓰지 않는다 |
| **저장된 대화에는 단계별 시간·평가가 없다** | 서버가 `result_evaluation` 과 단계 시간을 메시지에 저장하지 않는다. `storedParts()` 는 `execution_time: 0` 을 '모름'으로 읽고, 화면은 "기록 없음"이라 적는다 — 0초로 꾸미지 않는다 |
| **색은 토큰으로** | `theme.mjs` 의 `SHELL_FILES` 에 든 파일은 `slate-*`·`gray-*` 를 쓰지 않는다(시험이 막는다). 새 채팅 컴포넌트는 목록에 올린다 |
| **그래프 창은 항상 어둡다** | 그 안에 넣는 새 부분은 `.force-dark` 로 토큰을 어두운 값에 고정한다. 바탕은 창과 같은 `bg-surface` — `bg-sunken` 을 쓰면 주변보다 검게 뜬다(2026-12-10 지적) |
| **관리자 메뉴는 `hasAdminAccess` 로 가린다** | 사용자 메뉴의 지식 그래프·자동 리포트·모니터링·관리는 관리자에게만. `/admin` 과 같은 함수다. ⚠️ 화면을 가릴 뿐이다 — `/monitoring`·`/auto-reports`·`/ml-dashboard` 를 주소로 직접 열 때 막히는지는 확인하지 않았다 |
| **테마가 적용되는 화면은 `/` 뿐** | `THEMED_PATHS`. 다른 화면은 어두운 테마로 고정된다 |

단축키: `⌘K` 새 대화 · `/` 대화 검색(화살표·Enter·Esc). 대화 이름 바꾸기는 `PUT /api/v1/sessions/{id}` (`utils/api.ts:renameSession`).
`/landing` 은 로그인해도 랜딩을 보여 주는 확인용 주소다. 랜딩 문구(`components/landing/content.mjs`)의 실행 예시는 녹화와 같아야 한다(`landingContent.test.mjs`).

⚠️ 아직 없는 것: 답 문장 옆 근거 번호·근거 탭(데이터가 채팅까지 오지 않는다) · 새 질문을 보낸 뒤의 화면 확인(녹화 재생으로만 시험) · 밝은 테마의 그래프 창.

---

*Last updated: 2026-12-10 (채팅 화면 개편 — 조각 모델·실행 과정·사이드바·그래프 창 실행 흐름과 Stats·테마·랜딩)*
