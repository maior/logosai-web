'use client';

import { useState, useCallback } from 'react';

const PULSE_URL = process.env.NEXT_PUBLIC_PULSE_API || 'http://localhost:8095';

interface FeedbackButtonsProps {
  agentId: string;
  query?: string;
  executionId?: string;
  userEmail?: string;
}

export function FeedbackButtons({ agentId, query, executionId, userEmail }: FeedbackButtonsProps) {
  const [submitted, setSubmitted] = useState<number | null>(null);
  const [sending, setSending] = useState(false);

  const sendFeedback = useCallback(async (rating: number) => {
    if (submitted !== null || sending) return;
    setSending(true);
    try {
      await fetch(`${PULSE_URL}/api/v1/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent_id: agentId,
          rating,
          query: query || '',
          execution_id: executionId || '',
          user_email: userEmail || '',
        }),
      });
      setSubmitted(rating);
    } catch {
      // Silent fail
    } finally {
      setSending(false);
    }
  }, [agentId, query, executionId, userEmail, submitted, sending]);

  if (submitted !== null) {
    return (
      <span className="text-xs text-ink-mute ml-2">
        {submitted > 0 ? '👍' : '👎'} Thanks
      </span>
    );
  }

  return (
    <span className="inline-flex gap-1 ml-2 opacity-0 group-hover:opacity-100 transition-opacity">
      <button
        onClick={() => sendFeedback(1)}
        disabled={sending}
        className="text-xs px-1.5 py-0.5 rounded hover:bg-green-500/10 text-ink-mute hover:text-good-ink transition-colors"
        title="Good response"
      >
        👍
      </button>
      <button
        onClick={() => sendFeedback(-1)}
        disabled={sending}
        className="text-xs px-1.5 py-0.5 rounded hover:bg-red-500/10 text-ink-mute hover:text-crit-ink transition-colors"
        title="Bad response"
      >
        👎
      </button>
    </span>
  );
}
