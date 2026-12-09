// 사이드바의 판단 — 메뉴, 대화 묶음, 검색, 시각 표기. 화면은 components/AppSidebar.tsx 가 그린다.

/** 사용자를 누르면 나오는 메뉴. admin 은 관리자에게만 보인다. href 는 다른 화면, action 은 이 화면 안의 동작. */
export const NAV = [
  { key: 'memory', label: '메모리', action: 'memory' },
  { key: 'graph', label: '지식 그래프', href: '/ml-dashboard', admin: true },
  { key: 'reports', label: '자동 리포트', href: '/auto-reports', admin: true },
  { key: 'monitoring', label: '모니터링', href: '/monitoring', admin: true },
  { key: 'admin', label: '관리', href: '/admin', admin: true },
];

/** 이 사용자에게 보일 메뉴. 화면을 가릴 뿐이고, 실제 권한 경계는 서버다. */
export function menuFor(isAdmin) {
  return NAV.filter((item) => !item.admin || isAdmin);
}

const GROUPS = ['오늘', '어제', '지난 7일', '지난 30일', '그 이전'];
const DAY = 86400000;

function when(session) {
  const raw = session?.last_message_at || session?.updated_at || session?.created_at;
  const t = raw ? new Date(raw).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
}

/** 대화를 날짜로 묶는다. 빈 묶음은 내지 않고, 시각을 모르는 대화는 '그 이전'에 둔다. */
export function groupSessions(sessions, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const edges = [today, today - DAY, today - 7 * DAY, today - 30 * DAY];
  const buckets = GROUPS.map(() => []);
  for (const s of sessions || []) {
    const t = when(s);
    let i = t == null ? GROUPS.length - 1 : edges.findIndex((edge) => t >= edge);
    if (i < 0) i = GROUPS.length - 1;
    buckets[i].push(s);
  }
  return buckets
    .map((list, i) => ({ label: GROUPS[i], sessions: list.sort((a, b) => (when(b) ?? 0) - (when(a) ?? 0)) }))
    .filter((g) => g.sessions.length > 0);
}

const words = (q) => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);

/** 제목 검색. 단어가 여럿이면 모두 들어 있어야 한다. */
export function filterSessions(sessions, query) {
  const ws = words(query);
  if (!ws.length) return sessions || [];
  return (sessions || []).filter((s) => {
    const title = String(s.title || '').toLowerCase();
    return ws.every((w) => title.includes(w));
  });
}

/** 오늘은 시:분, 올해는 월.일, 다른 해는 연도까지. 모르면 빈 글. */
export function timeLabel(iso, now = new Date()) {
  const d = iso ? new Date(iso) : null;
  if (!d || !Number.isFinite(d.getTime())) return '';
  const two = (n) => String(n).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}.${d.getDate()}`;
  return `${String(d.getFullYear()).slice(2)}.${d.getMonth() + 1}.${d.getDate()}`;
}

/** 제목을 [글, 맞음] 조각으로 나눈다. 이어 붙이면 원래 제목이다. */
export function highlight(title, query) {
  const text = String(title || '');
  const ws = words(query);
  if (!ws.length || !text) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const marks = new Array(text.length).fill(false);
  for (const w of ws) {
    for (let i = lower.indexOf(w); i >= 0; i = lower.indexOf(w, i + w.length)) marks.fill(true, i, i + w.length);
  }
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.hit === marks[i]) last.text += text[i];
    else out.push({ text: text[i], hit: marks[i] });
  }
  return out;
}

/** 새 제목. 서버 상한(500자)을 넘거나 비면 null. */
export function cleanTitle(value) {
  const t = String(value ?? '').trim();
  return t && t.length <= 500 ? t : null;
}
