'use client';

/**
 * GoalProgress — Real-time goal decomposition progress display.
 *
 * Shows agent's plan (sub-goals) and their execution progress.
 * Receives events: plan_created, goal_started, goal_completed, goal_failed, plan_completed
 */

import { useState, useEffect } from 'react';

interface GoalData {
  id: string;
  title: string;
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  result?: string;
  sub_goals?: GoalData[];
}

interface GoalProgressProps {
  events: Array<{ type: string; data: any }>;
}

export default function GoalProgress({ events }: GoalProgressProps) {
  const [goals, setGoals] = useState<GoalData[]>([]);
  const [totalGoals, setTotalGoals] = useState(0);
  const [completedCount, setCompletedCount] = useState(0);
  const [isComplete, setIsComplete] = useState(false);

  useEffect(() => {
    for (const event of events) {
      const { type, data } = event;

      if (type === 'plan_created') {
        setTotalGoals(data.goals || 0);
        const tree = data.tree;
        if (tree?.sub_goals) {
          setGoals(tree.sub_goals.map((sg: any) => ({
            id: sg.id,
            title: sg.title || '',
            status: 'pending' as const,
            sub_goals: sg.sub_goals || [],
          })));
        }
      }

      if (type === 'goal_started') {
        setGoals(prev => prev.map(g =>
          g.id === data.goal_id ? { ...g, status: 'in_progress' as const } : g
        ));
      }

      if (type === 'goal_completed') {
        setGoals(prev => prev.map(g =>
          g.id === data.goal_id
            ? { ...g, status: 'completed' as const, result: data.result }
            : g
        ));
        setCompletedCount(prev => prev + 1);
      }

      if (type === 'goal_failed') {
        setGoals(prev => prev.map(g =>
          g.id === data.goal_id
            ? { ...g, status: 'failed' as const, result: data.error }
            : g
        ));
      }

      if (type === 'plan_completed') {
        setIsComplete(true);
      }
    }
  }, [events]);

  if (goals.length === 0) return null;

  const progress = totalGoals > 0 ? (completedCount / totalGoals) * 100 : 0;

  const statusIcon = (status: string) => {
    switch (status) {
      case 'pending': return '⬜';
      case 'in_progress': return '🔄';
      case 'completed': return '✅';
      case 'failed': return '❌';
      default: return '⬜';
    }
  };

  const statusColor = (status: string) => {
    switch (status) {
      case 'pending': return 'text-slate-500';
      case 'in_progress': return 'text-blue-400';
      case 'completed': return 'text-green-400';
      case 'failed': return 'text-red-400';
      default: return 'text-slate-500';
    }
  };

  return (
    <div className="bg-slate-900/50 border border-slate-800 rounded-lg p-4 my-3">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-medium text-slate-400">
          {isComplete ? '✅ Plan Complete' : '🧠 Executing Plan'}
        </span>
        <span className="text-xs text-slate-500">
          {completedCount}/{totalGoals} goals
        </span>
      </div>

      {/* Progress bar */}
      <div className="h-1.5 bg-slate-800 rounded-full mb-3 overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-purple-500 to-blue-500 rounded-full transition-all duration-500"
          style={{ width: `${progress}%` }}
        />
      </div>

      {/* Goal list */}
      <div className="space-y-1.5">
        {goals.map((goal) => (
          <div key={goal.id} className="flex items-start gap-2">
            <span className="text-sm mt-0.5">{statusIcon(goal.status)}</span>
            <div className="flex-1 min-w-0">
              <span className={`text-sm ${statusColor(goal.status)}`}>
                {goal.title}
              </span>
              {goal.status === 'completed' && goal.result && (
                <p className="text-xs text-slate-600 mt-0.5 truncate">
                  {goal.result.substring(0, 80)}
                </p>
              )}
              {goal.status === 'in_progress' && (
                <span className="inline-block ml-2 text-xs text-blue-400 animate-pulse">
                  processing...
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
