'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { API_BASE } from '@/utils/api';

interface PendingInteraction {
  requestId: string;
  type: 'approval' | 'choice' | 'input';
  action: string;
  description: string;
  details: Record<string, any>;
  options: string[];
  timeout: number;
  agentId: string;
}

interface ApprovalDialogProps {
  interaction: PendingInteraction;
  onResolved: () => void;
}

export function ApprovalDialog({ interaction, onResolved }: ApprovalDialogProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedOption, setSelectedOption] = useState<string>('');
  const [inputValue, setInputValue] = useState('');
  const [timeLeft, setTimeLeft] = useState(interaction.timeout);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  // Countdown timer
  useEffect(() => {
    setTimeLeft(interaction.timeout);
    timerRef.current = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          if (timerRef.current) clearInterval(timerRef.current);
          onResolved();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [interaction.requestId]);

  const submitResponse = useCallback(async (approved: boolean, response?: string) => {
    setIsSubmitting(true);
    try {
      await fetch(`${API_BASE}/approval/${interaction.requestId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved, response: response || null }),
      });
    } catch (err) {
      console.error('Failed to submit approval:', err);
    } finally {
      setIsSubmitting(false);
      onResolved();
    }
  }, [interaction.requestId, onResolved]);

  const handleApprove = () => {
    if (interaction.type === 'choice') {
      submitResponse(true, selectedOption);
    } else if (interaction.type === 'input') {
      submitResponse(true, inputValue);
    } else {
      submitResponse(true);
    }
  };

  const handleReject = () => submitResponse(false);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 backdrop-blur-sm">
      <div className="bg-slate-900 border border-slate-700 rounded-xl shadow-2xl max-w-md w-full mx-4 overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-700/50 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-lg">
              {interaction.type === 'approval' ? '🔐' : interaction.type === 'choice' ? '📋' : '✏️'}
            </span>
            <h3 className="text-sm font-medium text-slate-200">
              {interaction.type === 'approval' ? 'Approval Required'
                : interaction.type === 'choice' ? 'Choose an Option'
                : 'Input Required'}
            </h3>
          </div>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {timeLeft}s
          </span>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-3">
          {/* Description */}
          <p className="text-sm text-slate-300">{interaction.description}</p>

          {/* Details preview */}
          {Object.keys(interaction.details).length > 0 && (
            <div className="bg-slate-800/50 rounded-lg p-3 space-y-1">
              {Object.entries(interaction.details).map(([key, value]) => (
                <div key={key} className="flex text-xs">
                  <span className="text-slate-500 w-20 flex-shrink-0">{key}:</span>
                  <span className="text-slate-300 truncate">{String(value)}</span>
                </div>
              ))}
            </div>
          )}

          {/* Choice options */}
          {interaction.type === 'choice' && interaction.options.length > 0 && (
            <div className="space-y-1.5">
              {interaction.options.map((option) => (
                <button
                  key={option}
                  onClick={() => setSelectedOption(option)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                    selectedOption === option
                      ? 'bg-purple-500/20 border border-purple-500/40 text-purple-200'
                      : 'bg-slate-800/50 border border-slate-700/30 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
          )}

          {/* Free text input */}
          {interaction.type === 'input' && (
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && inputValue && handleApprove()}
              placeholder="Enter your response..."
              className="w-full px-3 py-2 bg-slate-800/50 border border-slate-700/30 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-purple-500/50"
              autoFocus
            />
          )}

          {/* Agent info */}
          <div className="text-xs text-slate-600">
            Agent: {interaction.agentId.replace(/_/g, ' ')} / Action: {interaction.action}
          </div>
        </div>

        {/* Timer bar */}
        <div className="h-0.5 bg-slate-800">
          <div
            className="h-full bg-purple-500/50 transition-all duration-1000 ease-linear"
            style={{ width: `${(timeLeft / interaction.timeout) * 100}%` }}
          />
        </div>

        {/* Actions */}
        <div className="px-5 py-3 flex gap-2 justify-end border-t border-slate-800/50">
          <button
            onClick={handleReject}
            disabled={isSubmitting}
            className="px-4 py-1.5 text-sm text-slate-400 hover:text-slate-200 transition-colors disabled:opacity-50"
          >
            {interaction.type === 'approval' ? 'Reject' : 'Cancel'}
          </button>
          <button
            onClick={handleApprove}
            disabled={isSubmitting || (interaction.type === 'choice' && !selectedOption) || (interaction.type === 'input' && !inputValue)}
            className="px-4 py-1.5 text-sm bg-purple-500/20 text-purple-300 border border-purple-500/30 rounded-lg hover:bg-purple-500/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting ? 'Sending...' : interaction.type === 'approval' ? 'Approve' : 'Submit'}
          </button>
        </div>
      </div>
    </div>
  );
}
