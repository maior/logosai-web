'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { API_BASE, getHeaders } from '@/utils/api';

interface InteractionOption {
  id: string;
  label: string;
  description?: string;
}

interface InteractionField {
  id: string;
  label: string;
  type: string;
  required: boolean;
  default?: any;
  placeholder?: string;
}

interface PendingInteraction {
  requestId: string;
  type: 'confirm' | 'select' | 'checkbox' | 'form';
  question: string;
  options: InteractionOption[];
  fields: InteractionField[];
  details: Record<string, any>;
  timeout: number;
  step: number;
  totalSteps: number;
}

interface InteractionDialogProps {
  interaction: PendingInteraction;
  onResolved: () => void;
}

export function InteractionDialog({ interaction, onResolved }: InteractionDialogProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedOption, setSelectedOption] = useState<string>('');
  const [checkedOptions, setCheckedOptions] = useState<Set<string>>(new Set());
  const [formValues, setFormValues] = useState<Record<string, any>>({});
  const [timeLeft, setTimeLeft] = useState(interaction.timeout);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  // Initialize form defaults
  useEffect(() => {
    if (interaction.type === 'form') {
      const defaults: Record<string, any> = {};
      interaction.fields.forEach(f => {
        if (f.default !== undefined) defaults[f.id] = f.default;
      });
      setFormValues(defaults);
    }
  }, [interaction]);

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
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [interaction.requestId]);

  const submitResponse = useCallback(async (response: any) => {
    setIsSubmitting(true);
    try {
      await fetch(`${API_BASE}/interaction/${interaction.requestId}`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ response }),
      });
    } catch (err) {
      console.error('Failed to submit interaction:', err);
    } finally {
      setIsSubmitting(false);
      onResolved();
    }
  }, [interaction.requestId, onResolved]);

  const handleConfirm = (confirmed: boolean) => submitResponse(confirmed);

  const handleSelect = () => {
    if (selectedOption) submitResponse(selectedOption);
  };

  const handleCheckbox = () => {
    if (checkedOptions.size > 0) submitResponse(Array.from(checkedOptions));
  };

  const handleForm = () => {
    // Validate required fields
    const missing = interaction.fields
      .filter(f => f.required && !formValues[f.id])
      .map(f => f.label);
    if (missing.length > 0) return;
    submitResponse(formValues);
  };

  const toggleCheckbox = (id: string) => {
    setCheckedOptions(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const canSubmit = () => {
    if (interaction.type === 'select') return !!selectedOption;
    if (interaction.type === 'checkbox') return checkedOptions.size > 0;
    if (interaction.type === 'form') {
      return interaction.fields
        .filter(f => f.required)
        .every(f => formValues[f.id]);
    }
    return true;
  };

  const typeIcon = {
    confirm: '🔐',
    select: '📋',
    checkbox: '☑️',
    form: '✏️',
  }[interaction.type];

  const typeTitle = {
    confirm: 'Confirmation',
    select: 'Select an Option',
    checkbox: 'Select Options',
    form: 'Additional Information',
  }[interaction.type];

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 backdrop-blur-sm">
      <div className="bg-surface border border-line rounded-xl shadow-2xl max-w-md w-full mx-4 overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-line/50 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-lg">{typeIcon}</span>
            <h3 className="text-sm font-medium text-ink">{typeTitle}</h3>
            {interaction.totalSteps > 1 && (
              <span className="text-xs text-ink-mute ml-2">
                Step {interaction.step}/{interaction.totalSteps}
              </span>
            )}
          </div>
          <span className="text-xs text-ink-mute font-mono tabular-nums">{timeLeft}s</span>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-3 max-h-96 overflow-y-auto">
          {/* Question */}
          <p className="text-sm text-ink-2">{interaction.question}</p>

          {/* Details preview */}
          {Object.keys(interaction.details).length > 0 && (
            <div className="bg-panel/50 rounded-lg p-3 space-y-1">
              {Object.entries(interaction.details).map(([key, value]) => (
                <div key={key} className="flex text-xs">
                  <span className="text-ink-mute w-24 flex-shrink-0">{key}:</span>
                  <span className="text-ink-2 truncate">{String(value)}</span>
                </div>
              ))}
            </div>
          )}

          {/* === CONFIRM === */}
          {interaction.type === 'confirm' && (
            <div className="text-xs text-ink-mute mt-2">
              Confirm or cancel this action.
            </div>
          )}

          {/* === SELECT === */}
          {interaction.type === 'select' && (
            <div className="space-y-1.5">
              {interaction.options.map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => setSelectedOption(opt.id)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                    selectedOption === opt.id
                      ? 'bg-purple-500/20 border border-purple-500/40 text-accent-ink'
                      : 'bg-panel/50 border border-line/30 text-ink-2 hover:bg-panel'
                  }`}
                >
                  <div>{opt.label}</div>
                  {opt.description && (
                    <div className="text-xs text-ink-mute mt-0.5">{opt.description}</div>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* === CHECKBOX === */}
          {interaction.type === 'checkbox' && (
            <div className="space-y-1.5">
              {interaction.options.map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => toggleCheckbox(opt.id)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors flex items-center gap-2 ${
                    checkedOptions.has(opt.id)
                      ? 'bg-purple-500/20 border border-purple-500/40 text-accent-ink'
                      : 'bg-panel/50 border border-line/30 text-ink-2 hover:bg-panel'
                  }`}
                >
                  <span className="text-base">{checkedOptions.has(opt.id) ? '☑' : '☐'}</span>
                  <div>
                    <div>{opt.label}</div>
                    {opt.description && (
                      <div className="text-xs text-ink-mute mt-0.5">{opt.description}</div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* === FORM === */}
          {interaction.type === 'form' && (
            <div className="space-y-3">
              {interaction.fields.map((field) => (
                <div key={field.id}>
                  <label className="block text-xs text-ink-dim mb-1">
                    {field.label} {field.required && <span className="text-crit-ink">*</span>}
                  </label>
                  {field.type === 'textarea' ? (
                    <textarea
                      value={formValues[field.id] || ''}
                      onChange={(e) => setFormValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                      placeholder={field.placeholder}
                      rows={3}
                      className="w-full px-3 py-2 bg-panel/50 border border-line/30 rounded-lg text-sm text-ink placeholder-ink-mute focus:outline-none focus:border-purple-500/50 resize-none"
                    />
                  ) : field.type === 'checkbox' ? (
                    <button
                      onClick={() => setFormValues(prev => ({ ...prev, [field.id]: !prev[field.id] }))}
                      className="flex items-center gap-2 text-sm text-ink-2"
                    >
                      <span>{formValues[field.id] ? '☑' : '☐'}</span>
                      <span>{field.placeholder || field.label}</span>
                    </button>
                  ) : (
                    <input
                      type={field.type === 'number' ? 'number' : 'text'}
                      value={formValues[field.id] || ''}
                      onChange={(e) => setFormValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                      placeholder={field.placeholder}
                      className="w-full px-3 py-2 bg-panel/50 border border-line/30 rounded-lg text-sm text-ink placeholder-ink-mute focus:outline-none focus:border-purple-500/50"
                      autoFocus={interaction.fields.indexOf(field) === 0}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Timer bar */}
        <div className="h-0.5 bg-panel">
          <div
            className="h-full bg-purple-500/50 transition-all duration-1000 ease-linear"
            style={{ width: `${(timeLeft / interaction.timeout) * 100}%` }}
          />
        </div>

        {/* Actions */}
        <div className="px-5 py-3 flex gap-2 justify-end border-t border-line-soft/50">
          {interaction.type === 'confirm' ? (
            <>
              <button
                onClick={() => handleConfirm(false)}
                disabled={isSubmitting}
                className="px-4 py-1.5 text-sm text-ink-dim hover:text-ink transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={() => handleConfirm(true)}
                disabled={isSubmitting}
                className="px-4 py-1.5 text-sm bg-purple-500/20 text-accent-ink border border-purple-500/30 rounded-lg hover:bg-purple-500/30 transition-colors disabled:opacity-50"
              >
                {isSubmitting ? 'Sending...' : 'Confirm'}
              </button>
            </>
          ) : (
            <>
              <button
                onClick={onResolved}
                disabled={isSubmitting}
                className="px-4 py-1.5 text-sm text-ink-dim hover:text-ink transition-colors disabled:opacity-50"
              >
                Skip
              </button>
              <button
                onClick={interaction.type === 'select' ? handleSelect : interaction.type === 'checkbox' ? handleCheckbox : handleForm}
                disabled={isSubmitting || !canSubmit()}
                className="px-4 py-1.5 text-sm bg-purple-500/20 text-accent-ink border border-purple-500/30 rounded-lg hover:bg-purple-500/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSubmitting ? 'Sending...' : 'Submit'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
