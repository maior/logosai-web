/**
 * 랜딩 문구 — 한 곳에 모은다. 화면(LandingPage.tsx)은 이것을 그리기만 한다.
 *
 * 여기 적는 것은 사실이어야 한다:
 *  - RUN · MISS 는 지어낸 예시가 아니라 녹화된 실제 실행이다 (utils/fixtures/sse/multi.sse · map.sse).
 *    값을 고치면 utils/landingContent.test.mjs 가 녹화와 대조해 잡는다.
 *  - 재지 않은 숫자(에이전트 수, 평균 응답 시간, 성공률)는 적지 않는다.
 *  - ROSTER 의 id 는 참조 배포에 실제로 등록된 에이전트다.
 */

export const HERO = {
  badge: 'Multi-agent runtime for your own servers',
  title: 'Answers that show their work.',
  titleDim: 'And say so when they fall short.',
  scroll: 'Scroll — the graph will follow one real request',
  lead: 'LogosAI plans each request, hands the steps to specialist agents, and grades the result against what you asked — before you read it. The plan, every step and the grade stay on the page.',
  cta: 'Sign in with Google',
  secondary: 'See one request, start to finish',
};

/** 녹화된 실행 — 날씨 비교 (multi.sse). */
export const RUN = {
  recordedOn: '2026-12-09',
  query: '서울과 부산의 오늘 날씨를 비교해줘',
  gloss: 'Compare today’s weather in Seoul and Busan',
  plan: [
    { type: 'parallel', agents: ['weather_agent', 'weather_agent'] },
    { type: 'sequential', agents: ['llm_search_agent'] },
  ],
  steps: [
    { agent: 'weather_agent', stage: 1, ms: 2677, note: 'Seoul' },
    { agent: 'weather_agent', stage: 1, ms: 3872, note: 'Busan' },
    { agent: 'llm_search_agent', stage: 2, ms: 2375, note: 'compare' },
  ],
  answer: '오늘 날씨는 서울이 5.07°C로 부산(8.33°C)보다 쌀쌀하며, 습도 또한 서울(75%)이 부산(83%)보다 낮습니다.',
  answerGloss: 'Seoul is colder at 5.07°C than Busan at 8.33°C, and less humid (75% vs 83%).',
  verdict: { passed: true, score: 1 },
};

/** 녹화된 실행 — 평가를 통과하지 못한 답 (map.sse). */
export const MISS = {
  query: '서울역 근처 카페 3곳을 지도에 표시해줘',
  gloss: 'Show three cafés near Seoul Station on a map',
  agent: 'restaurant_map_agent',
  verdict: {
    passed: false,
    score: 0.3,
    reason: '응답은 5곳의 카페 정보를 나열하고 지도에 표시하는 기능은 제대로 수행하지 못했습니다.',
    reasonGloss: 'The answer listed five cafés, not three, and did not put them on the map as asked.',
  },
};

export const STAGES = [
  { id: 'plan', title: 'Plan', scene: 'A path lights up across the graph: the agents chosen for this request, in order.', body: 'A planner reads the request and writes the steps: which agents, in what order, which can run side by side.' },
  { id: 'check', title: 'Check the plan', scene: 'The lit path holds still while it is checked.', body: 'Before anything runs, the plan is checked — is this agent actually fit for this request, does every step have the input it needs.' },
  { id: 'ask', title: 'Ask first', scene: 'Traffic on the graph quiets down. Nothing moves until you answer.', body: 'When a request is risky or underspecified, you get a question — confirm, pick one, pick several, or fill a short form — before agents act.' },
  { id: 'run', title: 'Run', scene: 'Signals race along the path as agents work.', body: 'Agents run and report as they go. Each step shows who ran, on what sub-question, and how long it took.' },
  { id: 'grade', title: 'Grade', scene: 'The path turns green only if the answer passes.', body: 'The final answer is graded against your original request. A pass or a miss, with the reason, travels with the answer.' },
];

export const ASKS = [
  { title: 'Compare live data', ask: 'Compare today’s weather in Seoul and Busan', agents: ['weather_agent', 'llm_search_agent'], get: 'Two lookups in parallel, then one comparison written from both.' },
  { title: 'Calculate', ask: 'What is 256 times 37?', agents: ['calculator_agent'], get: 'Computed by a calculation agent rather than recalled by a language model.' },
  { title: 'Chart your numbers', ask: 'Draw a bar chart of sales: Jan 120, Feb 150, Mar 90, Apr 200', agents: ['analysis_agent', 'data_visualization_agent'], get: 'An interactive chart rendered in the conversation.' },
  { title: 'Find places', ask: 'Show cafés near Seoul Station on a map', agents: ['restaurant_map_agent'], get: 'A map with markers you can open — and a grade that tells you when it missed.' },
  { title: 'Write a report', ask: 'Research this topic and make a Word report', agents: ['internet_agent', 'docx_generator_agent'], get: 'A search step feeds a document step; the file arrives as a download.' },
  { title: 'Build slides', ask: 'Make a presentation about this', agents: ['internet_agent', 'pptx_generator_agent'], get: 'A deck with a theme picked for the subject, delivered as a file.' },
];

export const FOUNDATIONS = [
  { key: 'model', title: 'Your servers, your model', body: 'The model is a setting, not a dependency. Point LogosAI at Gemini, OpenAI or Anthropic — or at any OpenAI-compatible endpoint you host yourself, such as Ollama or vLLM.' },
  { key: 'graph', title: 'A knowledge graph agents can read', body: 'Load your documents once. Agents get tools to search passages, follow relations between entities, and open the source paragraph an answer came from.' },
  { key: 'record', title: 'Every run is on the record', body: 'Each request leaves a trace: the plan, each agent step, each model call with its tokens and cost. Failures are recorded as failures.' },
  { key: 'growth', title: 'Growth needs your approval', body: 'When agents keep falling short on a kind of request, the system can propose a new agent or a new procedure. Nothing is added until a person approves it.' },
  { key: 'results', title: 'Results you can keep', body: 'Charts, maps, slide decks, Word and Excel files come back as things you can open and download, not as descriptions of them.' },
  { key: 'protocols', title: 'Speaks the open protocols', body: 'Agents can be exposed and consumed over MCP and A2A, so LogosAI works alongside the tools you already run.' },
];

export const ROSTER = [
  { id: 'internet_agent', name: 'Web search' },
  { id: 'llm_search_agent', name: 'General answers' },
  { id: 'calculator_agent', name: 'Calculator' },
  { id: 'analysis_agent', name: 'Data analysis' },
  { id: 'data_visualization_agent', name: 'Charts' },
  { id: 'weather_agent', name: 'Weather' },
  { id: 'currency_exchange_agent', name: 'Exchange rates' },
  { id: 'stock_price_agent', name: 'Stock prices' },
  { id: 'google_place_agent', name: 'Places' },
  { id: 'google_directions_agent', name: 'Directions' },
  { id: 'restaurant_map_agent', name: 'Places on a map' },
  { id: 'summarization_agent', name: 'Summaries' },
  { id: 'translation_agent', name: 'Translation' },
  { id: 'writing_agent', name: 'Writing' },
  { id: 'scheduler_agent', name: 'Scheduling' },
  { id: 'file_agent', name: 'Local files' },
  { id: 'rag_agent', name: 'Document Q&A' },
  { id: 'pptx_generator_agent', name: 'Slide decks' },
  { id: 'docx_generator_agent', name: 'Word reports' },
  { id: 'xlsx_generator_agent', name: 'Spreadsheets' },
  { id: 'code_generation_agent', name: 'Code' },
  { id: 'crawler_agent', name: 'Web pages' },
  { id: 'memo_agent', name: 'Notes' },
  { id: 'shopping_agent', name: 'Shopping' },
];

export const CLOSING = {
  title: 'Ask one thing.',
  titleDim: 'Watch how it gets answered.',
  lead: 'Sign in, ask a question, and read the plan, the steps and the grade next to the answer.',
};

/** 모델 연결 — 설정 값으로 고르는 것들 (logosai LLMClient 가 실제로 받는 이름). */
export const MODELS = ['google', 'openai', 'anthropic', 'ollama', 'any OpenAI-compatible URL'];

/** 녹화된 실행에 없던 단계를 지어내지 않는다 — 그 실행에서는 묻지 않았다. */
export const RUN_NOTES = {
  check: 'Plan accepted. Every step has an agent and the input it needs.',
  ask: 'Nothing needed confirming here, so no question was asked.',
};
