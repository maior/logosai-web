"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { opsFontClass } from "../opsFonts";
import {
  nextRun, relTime, stripCells, dayTimeline, summarize, fmtClock, daysLabel, recentHistory, withLanes, runOutcome,
} from "@/utils/autoReportSchedule.mjs";
import {
  Clock, Search, Send, Mail, MessageSquare, Plus, Trash2,
  Play, Pause, RefreshCw, CheckCircle, AlertCircle, X, Save,
  Zap, Calendar, ChevronRight, Bot, Edit3, Settings
} from "lucide-react";

const ACP_URL = process.env.NEXT_PUBLIC_ACP_URL || "http://localhost:8888";

interface HistoryEntry {
  timestamp: string;
  success: boolean;
  search_result: string;
  delivery: string;
  delivered?: boolean;
  content_check?: { verdict: 'complete' | 'partial' | 'missing'; missing: string[] } | null;
}

interface AutoReport {
  id: string;
  name: string;
  search_query: string;
  deliver_via: "kakaotalk" | "email" | "telegram";
  recipient: string;
  recipient_email: string;
  hour: number;
  minute: number;
  days: string;
  enabled: boolean;
  created_at: string;
  last_run: string | null;
  last_result: string | null;
  history?: HistoryEntry[];
}

const DELIVER_OPTIONS = [
  { value: "kakaotalk", label: "KakaoTalk", icon: MessageSquare, color: "text-yellow-400", bg: "bg-yellow-500/10 border-yellow-500/20", iconBg: "bg-yellow-500/20" },
  { value: "email", label: "Gmail", icon: Mail, color: "text-red-400", bg: "bg-red-500/10 border-red-500/20", iconBg: "bg-red-500/20" },
  { value: "telegram", label: "Telegram", icon: Send, color: "text-blue-400", bg: "bg-blue-500/10 border-blue-500/20", iconBg: "bg-blue-500/20" },
];

const DAY_OPTIONS = [
  { value: "매일", label: "Every Day" },
  { value: "평일", label: "Weekdays (Mon-Fri)" },
  { value: "주말", label: "Weekends (Sat-Sun)" },
  { value: "월", label: "Monday" }, { value: "화", label: "Tuesday" },
  { value: "수", label: "Wednesday" }, { value: "목", label: "Thursday" },
  { value: "금", label: "Friday" }, { value: "토", label: "Saturday" }, { value: "일", label: "Sunday" },
  { value: "월/수/금", label: "Mon / Wed / Fri" },
  { value: "화/목", label: "Tue / Thu" },
];

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, i) => i);
const MINUTE_OPTIONS = [0, 5, 10, 15, 20, 30, 45];

type ModalMode = "create" | "edit" | null;

export default function AutoReportsPage() {
  const [reports, setReports] = useState<AutoReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);

  const emptyForm: Partial<AutoReport> = {
    name: "", search_query: "", deliver_via: "kakaotalk",
    recipient: "", recipient_email: "", hour: 8, minute: 0, days: "매일",
  };
  const [form, setForm] = useState<Partial<AutoReport>>(emptyForm);
  const [editId, setEditId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  // 남은 시간·시간표의 '지금'이 멈춰 있지 않게 30초마다 다시 그린다.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(i); }, []);

  const fetchReports = useCallback(async () => {
    try {
      const res = await fetch(`${ACP_URL}/api/auto-reports`);
      const data = await res.json();
      setReports(data.reports || []);
      setLoadError(false);
    } catch { setLoadError(true); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchReports(); const i = setInterval(fetchReports, 15000); return () => clearInterval(i); }, [fetchReports]);

  const showToast = (msg: string, type: "success" | "error") => {
    setToast({ msg, type }); setTimeout(() => setToast(null), 4000);
  };

  const openCreate = () => { setForm(emptyForm); setEditId(null); setModalMode("create"); };
  const openEdit = (r: AutoReport) => { setForm({ ...r }); setEditId(r.id); setModalMode("edit"); };
  const closeModal = () => { setModalMode(null); setEditId(null); };

  const handleSave = async () => {
    if (!form.name || !form.search_query) { showToast("이름과 검색어를 입력해주세요.", "error"); return; }
    try {
      if (modalMode === "create") {
        const res = await fetch(`${ACP_URL}/api/auto-reports`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
        });
        if (res.ok) showToast("리포트가 등록되었습니다!", "success");
      } else if (modalMode === "edit" && editId) {
        const res = await fetch(`${ACP_URL}/api/auto-reports/${editId}`, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
        });
        if (res.ok) showToast("리포트가 수정되었습니다!", "success");
      }
      closeModal(); fetchReports();
    } catch { showToast("저장에 실패했습니다.", "error"); }
  };

  const handleToggle = async (r: AutoReport) => {
    await fetch(`${ACP_URL}/api/auto-reports/${r.id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !r.enabled }),
    }); fetchReports();
  };

  const handleDelete = async (r: AutoReport) => {
    if (!confirm(`'${r.name}' 리포트를 삭제하시겠습니까?`)) return;
    await fetch(`${ACP_URL}/api/auto-reports/${r.id}`, { method: "DELETE" });
    showToast("삭제되었습니다.", "success"); fetchReports();
  };

  const handleRun = async (r: AutoReport) => {
    setRunningId(r.id);
    try {
      const res = await fetch(`${ACP_URL}/api/auto-reports/${r.id}/run`, { method: "POST" });
      const data = await res.json();
      showToast(data.success ? "실행 완료!" : "실행 실패", data.success ? "success" : "error");
      fetchReports();
    } catch { showToast("실행 실패", "error"); }
    finally { setRunningId(null); }
  };

  const getOpt = (via: string) => DELIVER_OPTIONS.find(o => o.value === via) || DELIVER_OPTIONS[0];
  const fmtTime = (h: number, m: number) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;

  const summary = useMemo(() => summarize(reports, now), [reports, now]);
  const timeline = useMemo(() => dayTimeline(reports, now), [reports, now]);
  const lanes = useMemo(() => withLanes(timeline.markers, 16, timeline.nowPct), [timeline]);
  // 켜진 것을 먼저, 그 안에서는 다음 실행이 이른 순.
  const ordered = useMemo(() => [...reports].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    const na = nextRun(a, now); const nb = nextRun(b, now);
    return (na ? na.getTime() : Infinity) - (nb ? nb.getTime() : Infinity);
  }), [reports, now]);
  const timelineLabel = `Today's schedule, now ${timeline.nowLabel}: ` + (timeline.markers.length
    ? timeline.markers.map((m: any) => `${m.name} ${m.time} ${m.state}`).join(', ') : 'nothing scheduled today');

  // ─── Render ───
  return (
    <div className={`ops-root ${opsFontClass} min-h-screen bg-[#F3F4F7] text-[#0E1116]`}>
      {/* Toast */}
      {toast && (
        <div className={`fixed top-6 right-6 z-50 px-5 py-3 rounded-xl shadow-2xl flex items-center gap-3 backdrop-blur-sm border transition-all
          ${toast.type === "success" ? "bg-emerald-900/80 border-emerald-600/30" : "bg-red-900/80 border-red-600/30"}`}
          style={{ animation: "slideIn .3s ease-out" }}>
          {toast.type === "success" ? <CheckCircle className="w-5 h-5 text-emerald-400" /> : <AlertCircle className="w-5 h-5 text-red-400" />}
          <span className="text-sm font-medium">{toast.msg}</span>
        </div>
      )}

      {/* ─── Modal (Create / Edit) ─── */}
      {modalMode && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm" onClick={closeModal}>
          <div className="bg-[#12121a] rounded-2xl w-[600px] border border-gray-700/40 shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
            {/* Modal Header */}
            <div className="px-8 pt-7 pb-4 border-b border-gray-800/60 flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-purple-500/20 to-indigo-500/20 border border-purple-500/20 flex items-center justify-center">
                  {modalMode === "create" ? <Plus className="w-4 h-4 text-purple-400" /> : <Settings className="w-4 h-4 text-purple-400" />}
                </div>
                <h2 className="text-lg font-bold">{modalMode === "create" ? "New Auto Report" : "Edit Report"}</h2>
              </div>
              <button onClick={closeModal} className="p-2 hover:bg-gray-800/60 rounded-lg transition-colors">
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="px-8 py-6 space-y-6 max-h-[70vh] overflow-y-auto">
              {/* Name + Search */}
              <div className="grid grid-cols-2 gap-5">
                <Field label="Report Name" placeholder="e.g. 아침 날씨 리포트"
                  value={form.name || ""} onChange={v => setForm({ ...form, name: v })} />
                <Field label="Search Query" placeholder="e.g. 오늘 서울 날씨"
                  value={form.search_query || ""} onChange={v => setForm({ ...form, search_query: v })} />
              </div>

              {/* Delivery Channel */}
              <div>
                <label className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3 block">Delivery Channel</label>
                <div className="flex gap-3">
                  {DELIVER_OPTIONS.map(opt => {
                    const Icon = opt.icon;
                    const sel = form.deliver_via === opt.value;
                    return (
                      <button key={opt.value} onClick={() => setForm({ ...form, deliver_via: opt.value as any })}
                        className={`flex-1 py-3.5 rounded-xl border text-sm font-medium transition-all flex items-center justify-center gap-2.5
                          ${sel ? `${opt.bg} ${opt.color} shadow-lg` : "bg-gray-800/20 border-gray-700/30 text-gray-500 hover:text-gray-300 hover:border-gray-600/40"}`}>
                        <Icon className="w-4.5 h-4.5" /> {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Recipient */}
              <div>
                {form.deliver_via === "email" ? (
                  <Field label="Recipient Email" placeholder="user@gmail.com" icon={<Mail className="w-4 h-4 text-gray-500" />}
                    value={form.recipient_email || ""} onChange={v => setForm({ ...form, recipient_email: v })} />
                ) : (
                  <Field label={form.deliver_via === "kakaotalk" ? "KakaoTalk Name" : "Telegram Username"} icon={
                    form.deliver_via === "kakaotalk" ? <MessageSquare className="w-4 h-4 text-gray-500" /> : <Send className="w-4 h-4 text-gray-500" />
                  } placeholder={form.deliver_via === "kakaotalk" ? "e.g. 이성정" : "e.g. @username"}
                    value={form.recipient || ""} onChange={v => setForm({ ...form, recipient: v })} />
                )}
              </div>

              {/* Schedule */}
              <div>
                <label className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3 block">Schedule</label>
                <div className="grid grid-cols-3 gap-4">
                  {/* Days */}
                  <div className="col-span-1">
                    <label className="text-[11px] text-gray-500 mb-1.5 block">Repeat</label>
                    <select value={form.days || "매일"} onChange={e => setForm({ ...form, days: e.target.value })}
                      className="w-full px-3 py-3 bg-gray-800/40 rounded-xl border border-gray-700/40 outline-none text-sm focus:border-purple-500/40 transition-colors">
                      {DAY_OPTIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
                    </select>
                  </div>
                  {/* Hour */}
                  <div>
                    <label className="text-[11px] text-gray-500 mb-1.5 block">Hour</label>
                    <select value={form.hour ?? 8} onChange={e => setForm({ ...form, hour: parseInt(e.target.value) })}
                      className="w-full px-3 py-3 bg-gray-800/40 rounded-xl border border-gray-700/40 outline-none text-sm focus:border-purple-500/40 transition-colors">
                      {HOUR_OPTIONS.map(h => <option key={h} value={h}>{String(h).padStart(2, "0")}시</option>)}
                    </select>
                  </div>
                  {/* Minute */}
                  <div>
                    <label className="text-[11px] text-gray-500 mb-1.5 block">Minute</label>
                    <select value={form.minute ?? 0} onChange={e => setForm({ ...form, minute: parseInt(e.target.value) })}
                      className="w-full px-3 py-3 bg-gray-800/40 rounded-xl border border-gray-700/40 outline-none text-sm focus:border-purple-500/40 transition-colors">
                      {MINUTE_OPTIONS.map(m => <option key={m} value={m}>{String(m).padStart(2, "0")}분</option>)}
                    </select>
                  </div>
                </div>
                <p className="text-xs text-gray-600 mt-2">
                  {form.days} {fmtTime(form.hour ?? 8, form.minute ?? 0)} 에 자동 실행됩니다
                </p>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-8 py-5 border-t border-gray-800/60 flex justify-between items-center bg-gray-900/30">
              <button onClick={closeModal} className="px-5 py-2.5 text-sm text-gray-400 hover:text-gray-200 transition-colors">Cancel</button>
              <button onClick={handleSave}
                className="px-7 py-2.5 bg-gradient-to-r from-purple-600 to-indigo-600 rounded-xl text-sm font-semibold hover:from-purple-500 hover:to-indigo-500 transition-all shadow-lg shadow-purple-500/20 flex items-center gap-2">
                <Save className="w-4 h-4" /> {modalMode === "create" ? "Create" : "Save Changes"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Today (dark band) ─── */}
      <section aria-label="Today" className="bg-[#0C0F16] text-white">
        <div className="max-w-[1280px] mx-auto px-8">
          <div className="py-[18px] flex flex-wrap gap-3 items-center justify-between border-b border-[#222938]">
            <nav aria-label="Breadcrumb" className="flex gap-2.5 items-center text-[15px]">
              <a href="/" className="text-[#A7B0C0] hover:text-white">LogosAI</a>
              <span className="text-[#5F6A7C]">/</span>
              <span className="font-semibold">Auto Reports</span>
            </nav>
            <div className="flex gap-2.5 items-center">
              <button onClick={fetchReports} aria-label="Refresh"
                className="h-[46px] w-[46px] rounded-md border border-[#3A4354] flex items-center justify-center text-[#C9D1DE] hover:bg-[#151A24]">
                <RefreshCw className="w-4 h-4" />
              </button>
              <button onClick={openCreate}
                className="h-[46px] px-[22px] rounded-md bg-[#3D5BFF] hover:bg-[#5A74FF] text-white text-[15px] font-semibold">
                + New report
              </button>
            </div>
          </div>

          {loadError && (
            <div role="alert" className="mt-6 rounded-md bg-[#FFB454] text-[#1B1204] px-4 py-3 text-[15px] font-semibold">
              Cannot read reports from the agent runtime ({ACP_URL}). Numbers below are not current.
            </div>
          )}

          <div className="pt-11 pb-9 flex flex-wrap gap-10 items-end justify-between">
            <div className="flex flex-col gap-2.5">
              <span className="text-[13px] font-semibold tracking-[2px] text-[#8FA2FF]">NEXT DELIVERY · 다음 전달</span>
              {summary.next ? (
                <>
                  <div className="flex flex-wrap gap-6 items-baseline">
                    <span className="ops-mono text-[128px] font-medium leading-[0.95] tracking-[-5px] tabular-nums">
                      {fmtClock(summary.next.at.getHours(), summary.next.at.getMinutes())}
                    </span>
                    <span className="text-[28px] font-medium text-[#8FA2FF]">{relTime(summary.next.at, now)}</span>
                  </div>
                  <span className="text-[22px] font-semibold">
                    {summary.next.report.name}{' '}
                    <span className="text-[#A7B0C0] font-normal">→ {channelLabel(summary.next.report.deliver_via)} · {daysLabel(summary.next.report.days).toLowerCase()}</span>
                  </span>
                </>
              ) : (
                <>
                  <span className="ops-mono text-[128px] font-medium leading-[0.95] tracking-[-5px] text-[#5F6A7C]">--:--</span>
                  <span className="text-[22px] font-semibold text-[#A7B0C0]">
                    {loading ? 'Loading…' : 'Nothing scheduled — every report is paused'}
                  </span>
                </>
              )}
            </div>
            <div className="flex gap-11">
              <BandStat value={<>{summary.active}<span className="text-[#5F6A7C]">/{summary.total}</span></>} label="reports active" />
              <BandStat value={summary.runs} label="runs recorded" />
              <BandStat value={<span className={summary.failed ? 'text-[#FFB454]' : 'text-[#3DDBB4]'}>{summary.failed}</span>} label="failed runs" />
            </div>
          </div>

          <div className="overflow-x-auto pb-9">
            <div role="img" aria-label={timelineLabel} className="relative min-w-[820px] h-[190px]">
              <div className="absolute left-0 right-0 top-[92px] h-1 rounded-sm bg-[#222938]" />
              <div className="absolute left-0 top-[92px] h-1 rounded-sm bg-[#5F6A7C]" style={{ width: `${timeline.nowPct}%` }} />
              {lanes.map((m: any) => {
                const st = MARKER[m.state];
                return (
                  <div key={m.id}>
                    <div className="absolute flex flex-col items-center gap-0.5 whitespace-nowrap -translate-x-1/2"
                      style={{ left: `${m.pct}%`, top: m.side === 'above' ? (m.lane ? 0 : 34) : (m.lane ? 142 : 114) }}>
                      {m.side === 'above' ? (
                        <>
                          <span className="text-[15px] font-semibold leading-5">{m.name}</span>
                          <span className="ops-mono text-[13px] leading-4" style={{ color: st.ink }}>{m.time} {st.word}</span>
                        </>
                      ) : (
                        <span className="text-[13px] text-[#A7B0C0] leading-4">{m.name} · {m.time} paused</span>
                      )}
                    </div>
                    <span className="absolute rounded-full box-border -translate-x-1/2"
                      style={{ left: `${m.pct}%`, top: 94 - st.size / 2, width: st.size, height: st.size, background: st.fill, border: st.border }} />
                  </div>
                );
              })}
              <span className="absolute w-0.5 h-11 bg-white -translate-x-1/2" style={{ left: `${timeline.nowPct}%`, top: 70 }} />
              <span className="absolute ops-mono text-[13px] font-semibold whitespace-nowrap -translate-x-1/2 bg-[#0C0F16] px-1.5"
                style={{ left: `${timeline.nowPct}%`, top: 114 }}>NOW {timeline.nowLabel}</span>
              {[0, 6, 12, 18, 24].map((h) => (
                <span key={h} className="absolute ops-mono text-xs text-[#7A8597]"
                  style={h === 0 ? { left: 0, top: 172 } : h === 24 ? { right: 0, top: 172 } : { left: `${(h / 24) * 100}%`, top: 172, transform: 'translateX(-50%)' }}>
                  {String(h).padStart(2, '0')}:00
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ─── Reports (light) ─── */}
      <main className="max-w-[1280px] mx-auto px-8 pt-10 pb-16 flex flex-col gap-5">
        <div className="flex flex-wrap gap-3 items-baseline justify-between">
          <h1 className="text-[30px] font-bold tracking-[-0.5px]">Reports <span className="text-[#7A8597] font-medium">{reports.length}</span></h1>
          <div className="flex gap-[18px] items-center text-sm text-[#4A5362]">
            <Legend color="#0E9F7E" label="Delivered" />
            <Legend color="#D98A1C" label="Incomplete" />
            <Legend color="#E0452F" label="Failed" />
            <Legend color="#DADEE5" label="No run yet" />
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-24"><RefreshCw className="w-6 h-6 animate-spin text-[#7A8597]" /></div>
        ) : reports.length === 0 ? (
          <div className="bg-white border border-[#DADEE5] rounded-[10px] px-7 py-14 text-center">
            <p className="text-[20px] font-bold">{loadError ? 'Reports could not be loaded' : 'No reports yet'}</p>
            <p className="text-[#4A5362] mt-2">{loadError ? 'The agent runtime did not answer.' : 'Create one to have a search run on a schedule and delivered to you.'}</p>
          </div>
        ) : (
          ordered.map((r) => {
            const cells = stripCells(r.history);
            const done = cells.filter((c) => c !== 'none').length;
            const ok = cells.filter((c) => c === 'ok' || c === 'partial').length;
            const partial = cells.filter((c) => c === 'partial').length;
            const at = nextRun(r, now);
            const open = expandedId === r.id;
            const recent = recentHistory(r.history, 5);
            const to = r.deliver_via === 'email' ? r.recipient_email : r.recipient;
            return (
              <article key={r.id} className="bg-white border border-[#DADEE5] rounded-[10px] overflow-hidden">
                <div className="px-7 py-[26px] flex flex-wrap gap-7 items-center">
                  <div className="flex-[0_0_190px] flex flex-col gap-0.5">
                    <span className={`ops-mono text-[56px] font-medium leading-none tracking-[-2px] ${r.enabled ? 'text-[#0E1116]' : 'text-[#8A93A0]'}`}>
                      {fmtClock(r.hour, r.minute)}
                    </span>
                    <span className="text-sm font-semibold tracking-[1px] text-[#4A5362]">{daysLabel(r.days)}</span>
                  </div>

                  <div className="flex-[3_1_300px] min-w-0 flex flex-col gap-2">
                    <div className="flex flex-wrap gap-3 items-center">
                      <h2 className="text-[22px] font-bold tracking-[-0.3px]">{r.name}</h2>
                      <span className={`text-xs font-bold tracking-[1px] px-2.5 py-1 rounded ${r.enabled ? 'bg-[#D9F5EC] text-[#0A6B55]' : 'bg-[#E6E9EE] text-[#4A5362]'}`}>
                        {r.enabled ? 'ACTIVE' : 'PAUSED'}
                      </span>
                    </div>
                    <span className="text-base text-[#2B323D] truncate">“{r.search_query}”</span>
                    <span className="text-sm text-[#4A5362] truncate">
                      <strong className="text-[#0E1116]">{channelLabel(r.deliver_via)}</strong> → {to || '—'} · next {at ? `${nextDayWord(at, now)} ${fmtClock(at.getHours(), at.getMinutes())}` : 'none while paused'}
                    </span>
                  </div>

                  <button onClick={() => setExpandedId(open ? null : r.id)} aria-expanded={open}
                    className="flex-[1_1_260px] flex flex-col gap-2.5 text-left rounded-md hover:bg-[#F7F8FA] -m-2 p-2">
                    <div role="img" aria-label={`Last ${done} of 20 runs: ${ok} delivered (${partial} incomplete), ${done - ok} failed`} className="flex gap-1 items-end">
                      {cells.map((c, i) => (
                        <span key={i} className="w-[9px] h-9 rounded-sm" style={{ background: c === 'ok' ? '#0E9F7E' : c === 'partial' ? '#D98A1C' : c === 'fail' ? '#E0452F' : '#DADEE5' }} />
                      ))}
                    </div>
                    <span className="text-sm text-[#4A5362]">
                      <strong className="ops-mono text-base text-[#0E1116]">{done ? `${ok}/${done}` : '0'}</strong>{' '}
                      {done ? `delivered${partial ? ` (${partial} incomplete)` : ''} · last ${r.last_run || '—'}` : 'runs · never run'}
                      <span className="text-[#2747F5] font-semibold"> · {open ? 'hide' : 'what was sent'}</span>
                    </span>
                  </button>

                  <div className="flex gap-2 items-center">
                    <button onClick={() => handleRun(r)} disabled={runningId === r.id}
                      className="h-[46px] px-[18px] rounded-md bg-[#0E1116] hover:bg-[#2B323D] text-white text-[15px] font-semibold disabled:opacity-60">
                      {runningId === r.id ? 'Running…' : 'Run now'}
                    </button>
                    <button onClick={() => handleToggle(r)}
                      className="h-[46px] px-4 rounded-md border border-[#C3C9D3] bg-white hover:bg-[#F3F4F7] text-[15px] font-medium">
                      {r.enabled ? 'Pause' : 'Resume'}
                    </button>
                    <button onClick={() => openEdit(r)}
                      className="h-[46px] px-4 rounded-md border border-[#C3C9D3] bg-white hover:bg-[#F3F4F7] text-[15px] font-medium">Edit</button>
                    <button onClick={() => handleDelete(r)} aria-label={`Delete ${r.name}`}
                      className="h-[46px] w-[46px] rounded-md border border-[#C3C9D3] bg-white hover:bg-[#FDECE9] text-[#4A5362] hover:text-[#B3261E] flex items-center justify-center">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {open && (
                  <div className="bg-[#F7F8FA] border-t border-[#DADEE5] px-7 pt-[22px] pb-[26px] flex flex-col gap-4">
                    <span className="text-[13px] font-bold tracking-[1.5px] text-[#4A5362]">
                      WHAT WAS SENT · 전달 내용 {recent.length ? `· latest ${recent.length} of ${(r.history || []).length}` : ''}
                    </span>
                    {recent.length === 0 ? (
                      <p className="text-[#4A5362]">This report has not run yet.</p>
                    ) : recent.map((h, i) => { const o = runOutcome(h); return (
                      <div key={i} className={`flex flex-wrap gap-6 items-start ${i ? 'border-t border-[#DADEE5] pt-4' : ''}`}>
                        <div className="flex-[0_0_190px] flex flex-col gap-1">
                          <span className="ops-mono text-[15px] font-medium">{h.timestamp}</span>
                          <span className={`text-sm font-bold ${o.cell === 'ok' ? 'text-[#0B7A61]' : o.cell === 'partial' ? 'text-[#9A5B00]' : 'text-[#B3261E]'}`}>{o.label}</span>
                          {o.missing.length > 0 && <span className="text-[13px] text-[#4A5362]">Missing: {o.missing.join(', ')}</span>}
                        </div>
                        <div className="flex-[1_1_480px] min-w-0 flex flex-col gap-2">
                          <p className={`${i ? 'text-[15px]' : 'text-lg'} leading-[1.55] max-w-[760px] whitespace-pre-wrap break-words`}>{h.search_result || '—'}</p>
                          <span className="ops-mono text-[13px] text-[#4A5362] break-words">{h.delivery}</span>
                        </div>
                      </div>
                    ); })}
                  </div>
                )}
              </article>
            );
          })
        )}
      </main>

      <style jsx global>{`
        .ops-root { font-family: var(--ops-sans), system-ui, sans-serif; }
        .ops-root .ops-mono { font-family: var(--ops-mono), ui-monospace, monospace; }
        @keyframes slideIn { from { transform: translateX(100px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
      `}</style>
    </div>
  );
}

// ─── Sub-components ───

const MARKER: Record<string, { ink: string; word: string; size: number; fill: string; border: string }> = {
  delivered: { ink: "#3DDBB4", word: "delivered", size: 20, fill: "#3DDBB4", border: "4px solid #0C0F16" },
  failed: { ink: "#FFB454", word: "failed", size: 20, fill: "#FFB454", border: "4px solid #0C0F16" },
  missed: { ink: "#FFB454", word: "no run recorded", size: 20, fill: "#0C0F16", border: "3px solid #FFB454" },
  next: { ink: "#8FA2FF", word: "next", size: 28, fill: "#3D5BFF", border: "5px solid #0C0F16" },
  upcoming: { ink: "#A7B0C0", word: "later", size: 16, fill: "#0C0F16", border: "3px solid #8FA2FF" },
  paused: { ink: "#A7B0C0", word: "paused", size: 14, fill: "#0C0F16", border: "2px solid #7A8597" },
};

function channelLabel(via: string) {
  return via === "kakaotalk" ? "KakaoTalk" : via === "email" ? "Gmail" : via === "telegram" ? "Telegram" : via;
}

function nextDayWord(at: Date, now: Date) {
  const days = Math.round((new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
    - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}

function BandStat({ value, label }: { value: React.ReactNode; label: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="ops-mono text-[48px] font-medium leading-none tabular-nums">{value}</span>
      <span className="text-sm text-[#A7B0C0]">{label}</span>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return <span className="flex gap-1.5 items-center"><span className="w-2 h-[18px] rounded-sm" style={{ background: color }} />{label}</span>;
}

function Field({ label, placeholder, value, onChange, icon }: {
  label: string; placeholder: string; value: string; onChange: (v: string) => void; icon?: React.ReactNode;
}) {
  return (
    <div>
      <label className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2 block">{label}</label>
      <div className="relative">
        {icon && <div className="absolute left-3.5 top-1/2 -translate-y-1/2">{icon}</div>}
        <input value={value} onChange={e => onChange(e.target.value)}
          className={`w-full py-3 bg-gray-800/40 rounded-xl border border-gray-700/40 outline-none text-sm focus:border-purple-500/40 transition-colors ${icon ? "pl-10 pr-4" : "px-4"}`}
          placeholder={placeholder} />
      </div>
    </div>
  );
}

function ActionBtn({ onClick, title, icon, disabled, hoverBg }: {
  onClick: () => void; title: string; icon: React.ReactNode; disabled?: boolean; hoverBg?: string;
}) {
  return (
    <button onClick={onClick} disabled={disabled} title={title}
      className={`p-2.5 rounded-xl transition-colors ${hoverBg || "hover:bg-gray-800/60"} disabled:opacity-50`}>
      {icon}
    </button>
  );
}
