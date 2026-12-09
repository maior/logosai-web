'use client';

import { useState, useEffect, useCallback } from 'react';

interface AgentMemory {
  id: number;
  agent_id: string;
  key: string;
  content: string;
  memory_type: string;
  importance: number;
  tags: string;
  access_count: number;
  created_at: number;
}

interface AgentStats {
  agent_id: string;
  count: number;
  avg_importance: number;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8090';

export default function AgentMemoriesPage() {
  const [stats, setStats] = useState<AgentStats[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedAgent, setSelectedAgent] = useState<string>('');
  const [memories, setMemories] = useState<AgentMemory[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/v1/agent-memories/stats`);
      const data = await res.json();
      setStats(data.agents || []);
      setTotal(data.total || 0);
    } catch (e) {
      console.error('Failed to fetch stats:', e);
    }
  }, []);

  const fetchMemories = useCallback(async (agentId: string, query?: string) => {
    setLoading(true);
    try {
      let url = `${API_URL}/api/v1/agent-memories/${agentId}?limit=100`;
      if (query) {
        url = `${API_URL}/api/v1/agent-memories/?agent_id=${agentId}&query=${encodeURIComponent(query)}`;
      }
      const res = await fetch(url);
      const data = await res.json();
      setMemories(data.memories || []);
    } catch (e) {
      console.error('Failed to fetch memories:', e);
    }
    setLoading(false);
  }, []);

  const deleteMemory = useCallback(async (agentId: string, key: string) => {
    if (!confirm(`Delete memory "${key}" from ${agentId}?`)) return;
    try {
      await fetch(`${API_URL}/api/v1/agent-memories/${agentId}/${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
      setMemories(prev => prev.filter(m => m.key !== key));
    } catch (e) {
      console.error('Failed to delete:', e);
    }
  }, []);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  useEffect(() => {
    if (selectedAgent) {
      fetchMemories(selectedAgent, searchQuery || undefined);
    }
  }, [selectedAgent, fetchMemories]);

  const handleSearch = () => {
    if (selectedAgent) {
      fetchMemories(selectedAgent, searchQuery || undefined);
    }
  };

  const importanceColor = (imp: number) => {
    if (imp >= 0.8) return 'text-red-400';
    if (imp >= 0.5) return 'text-yellow-400';
    return 'text-slate-500';
  };

  const importanceLabel = (imp: number) => {
    if (imp >= 0.9) return 'Critical';
    if (imp >= 0.7) return 'High';
    if (imp >= 0.4) return 'Medium';
    return 'Low';
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 p-6">
      <div className="max-w-6xl mx-auto">
        <h1 className="text-2xl font-semibold mb-6">Agent Memories</h1>

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <div className="bg-slate-900 rounded-lg p-4 border border-slate-800">
            <div className="text-3xl font-bold text-purple-400">{total}</div>
            <div className="text-sm text-slate-400">Total Memories</div>
          </div>
          <div className="bg-slate-900 rounded-lg p-4 border border-slate-800">
            <div className="text-3xl font-bold text-blue-400">{stats.length}</div>
            <div className="text-sm text-slate-400">Agents with Memory</div>
          </div>
        </div>

        {/* Agent List */}
        <div className="flex flex-wrap gap-2 mb-6">
          {stats.map(s => (
            <button
              key={s.agent_id}
              onClick={() => setSelectedAgent(s.agent_id)}
              className={`px-3 py-1.5 rounded-full text-sm transition-colors ${
                selectedAgent === s.agent_id
                  ? 'bg-purple-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {s.agent_id} ({s.count})
            </button>
          ))}
        </div>

        {/* Search */}
        {selectedAgent && (
          <div className="flex gap-2 mb-4">
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSearch()}
              placeholder="Search memories..."
              className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-sm focus:outline-none focus:border-purple-500"
            />
            <button
              onClick={handleSearch}
              className="px-4 py-2 bg-purple-600 text-white rounded-lg text-sm hover:bg-purple-500"
            >
              Search
            </button>
          </div>
        )}

        {/* Memory List */}
        {loading ? (
          <div className="text-center py-8 text-slate-500">Loading...</div>
        ) : memories.length > 0 ? (
          <div className="space-y-2">
            {memories.map(m => (
              <div key={m.id} className="bg-slate-900 border border-slate-800 rounded-lg p-4 hover:border-slate-700 transition-colors">
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-medium text-slate-200">{m.key}</span>
                      <span className={`text-xs px-2 py-0.5 rounded-full bg-slate-800 ${importanceColor(m.importance)}`}>
                        {importanceLabel(m.importance)} ({(m.importance * 100).toFixed(0)}%)
                      </span>
                      <span className="text-xs text-slate-600">{m.memory_type}</span>
                    </div>
                    <p className="text-sm text-slate-400 leading-relaxed">{m.content}</p>
                    <div className="flex items-center gap-4 mt-2 text-xs text-slate-600">
                      <span>Accessed: {m.access_count}x</span>
                      <span>{new Date(m.created_at * 1000).toLocaleDateString('ko-KR')}</span>
                      {m.tags && m.tags !== '[]' && (
                        <span>Tags: {JSON.parse(m.tags).join(', ')}</span>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => deleteMemory(m.agent_id, m.key)}
                    className="text-slate-600 hover:text-red-400 ml-3 p-1"
                    title="Delete memory"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : selectedAgent ? (
          <div className="text-center py-8 text-slate-500">No memories for {selectedAgent}</div>
        ) : (
          <div className="text-center py-8 text-slate-500">Select an agent to view memories</div>
        )}
      </div>
    </div>
  );
}
