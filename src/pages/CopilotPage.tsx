import React, { useEffect, useRef, useState } from 'react';
import { Bot, Check, Loader2, Send } from 'lucide-react';
import { StudentMemory, WeeklyPlanItem } from '../shared/types';
import { acceptAcknowledgedMemory, apiFetch, getErrorMessage, isApiError } from '../lib/api';

export async function applyCopilotProposal(proposalId: string, expectedRevision: number) {
  return apiFetch<{ memory: StudentMemory; alreadyApplied?: boolean }>('/api/supervisor/apply', {
    method: 'POST',
    body: JSON.stringify({ proposalId, expectedRevision }),
  });
}

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

interface ProposalState {
  proposalId: string;
  baseRevision: number;
  sessionId: string;
  routedRole: string;
  nextBestAction: string;
  dailyMinutes?: number;
  weeklyPlan?: WeeklyPlanItem[];
  roadmapAdjustmentNote?: string;
}

const DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

function normalizeDayLabel(day: string): string {
  const key = day.trim().toLowerCase().slice(0, 3);
  const map: Record<string, string> = {
    mon: 'Mon',
    tue: 'Tue',
    wed: 'Wed',
    thu: 'Thu',
    fri: 'Fri',
    sat: 'Sat',
    sun: 'Sun',
  };
  return map[key] || day;
}

function groupScheduleByDay(items: WeeklyPlanItem[]): { day: string; totalMinutes: number; items: WeeklyPlanItem[] }[] {
  const buckets = new Map<string, WeeklyPlanItem[]>();
  for (const item of items) {
    const label = normalizeDayLabel(item.day);
    const list = buckets.get(label) || [];
    list.push(item);
    buckets.set(label, list);
  }
  const ordered: { day: string; totalMinutes: number; items: WeeklyPlanItem[] }[] = [];
  for (const day of DAY_ORDER) {
    const list = buckets.get(day);
    if (list && list.length > 0) {
      ordered.push({
        day,
        totalMinutes: list.reduce((sum, x) => sum + x.minutes, 0),
        items: list,
      });
      buckets.delete(day);
    }
  }
  for (const [day, list] of buckets.entries()) {
    ordered.push({
      day,
      totalMinutes: list.reduce((sum, x) => sum + x.minutes, 0),
      items: list,
    });
  }
  return ordered;
}

export function getLocalCopilotFallback(memory: StudentMemory, err: unknown): string | null {
  if (!isApiError(err) || err.code !== 'SERVICE_UNAVAILABLE') {
    return null;
  }

  const pendingWeekly = (memory.weeklyPlan ?? []).find(
    (item) => !item.completed && item.focus.trim().length > 0
  );
  if (pendingWeekly) {
    const day = normalizeDayLabel(pendingWeekly.day).trim() || 'Unspecified day';
    return `Local non-AI guidance (from saved memory): Next pending weekly item — ${pendingWeekly.focus} (${day}, ${pendingWeekly.minutes} min).`;
  }

  const pendingTask = (memory.learningTasks ?? []).find(
    (task) => !task.completed && task.title.trim().length > 0
  );
  if (pendingTask) {
    return `Local non-AI guidance (from saved memory): Next incomplete learning task — ${pendingTask.title}.`;
  }

  return 'Local non-AI guidance (from saved memory): No saved pending work is available.';
}

export interface CopilotMemoryIdentity {
  sessionId: string;
  revision: number;
}

/**
 * Resolves local fallback only if the captured memory's sessionId and revision
 * still match the current render identity, preventing stale async errors from
 * restoring pre-reset or outdated student text.
 */
export function getGuardedLocalCopilotFallback(
  capturedMemory: StudentMemory,
  currentIdentity: CopilotMemoryIdentity,
  err: unknown
): string | null {
  if (
    capturedMemory.sessionId !== currentIdentity.sessionId ||
    capturedMemory.revision !== currentIdentity.revision
  ) {
    return null;
  }
  return getLocalCopilotFallback(capturedMemory, err);
}

export const CopilotPage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [proposal, setProposal] = useState<ProposalState | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');
  const [localFallback, setLocalFallback] = useState<string | null>(null);

  // Updated synchronously during render so async error handlers see reset/revision changes immediately.
  const currentMemoryIdentityRef = useRef<CopilotMemoryIdentity>({
    sessionId: memory.sessionId,
    revision: memory.revision,
  });
  currentMemoryIdentityRef.current = {
    sessionId: memory.sessionId,
    revision: memory.revision,
  };

  useEffect(() => {
    if (proposal && (memory.sessionId !== proposal.sessionId || memory.revision !== proposal.baseRevision)) {
      setProposal(null);
    }
  }, [memory.sessionId, memory.revision, proposal]);

  useEffect(() => {
    setLocalFallback(null);
  }, [memory.sessionId, memory.revision]);

  const sendMessage = async (msg: string) => {
    if (!msg.trim() || loading) return;
    const capturedMemory = memory;
    setLoading(true);
    setError('');
    setLocalFallback(null);
    setStatusMessage('Asking AI Career Copilot...');
    try {
      const res = await apiFetch<{
        reply: string;
        routedRole: string;
        nextBestAction: string;
        proposalId?: string;
        baseRevision?: number;
        proposedChanges?: {
          dailyMinutes?: number;
          weeklyPlan?: WeeklyPlanItem[];
          roadmapAdjustmentNote?: string;
        };
        memory: StudentMemory;
      }>('/api/supervisor', {
        method: 'POST',
        body: JSON.stringify({ message: msg }),
      });
      const accepted = acceptAcknowledgedMemory(res.memory);
      if (!accepted) {
        setStatusMessage('');
        return;
      }
      onUpdate(accepted);
      setInput('');
      if (res.proposalId && res.proposedChanges) {
        setProposal({
          proposalId: res.proposalId,
          baseRevision: res.baseRevision ?? accepted.revision,
          sessionId: accepted.sessionId,
          routedRole: res.routedRole,
          nextBestAction: res.nextBestAction,
          ...res.proposedChanges,
        });
        setStatusMessage('Supervisor response received with a proposed schedule ready to review.');
      } else {
        setProposal(null);
        setStatusMessage('Supervisor response received.');
      }
    } catch (err) {
      setStatusMessage('');
      setError(getErrorMessage(err, 'Supervisor request failed'));
      const fallback = getGuardedLocalCopilotFallback(
        capturedMemory,
        currentMemoryIdentityRef.current,
        err
      );
      if (fallback !== null) {
        setLocalFallback(fallback);
      }
    } finally {
      setLoading(false);
    }
  };

  const applyProposal = async () => {
    if (!proposal?.proposalId || applying) return;
    setApplying(true);
    setError('');
    setStatusMessage('Applying proposed plan to shared state...');
    try {
      const res = await applyCopilotProposal(proposal.proposalId, proposal.baseRevision);
      const accepted = acceptAcknowledgedMemory(res.memory);
      if (accepted) {
        onUpdate(accepted);
      }
      setProposal(null);
      setStatusMessage(
        res.alreadyApplied
          ? 'Proposed plan was already applied to shared state.'
          : 'Proposed plan applied to shared state.'
      );
    } catch (err) {
      setStatusMessage('');
      setError(getErrorMessage(err, 'Failed to apply proposal'));
    } finally {
      setApplying(false);
    }
  };

  const completedWeeklyCount = memory.weeklyPlan.filter((w) => w.completed).length;
  const previewPendingItems = proposal
    ? (proposal.weeklyPlan ?? memory.weeklyPlan.filter((w) => !w.completed))
    : [];
  const previewDailyBudget = proposal?.dailyMinutes ?? memory.profile.dailyMinutes;
  const groupedPreview = proposal ? groupScheduleByDay(previewPendingItems) : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Personal AI Career Agent</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Central Supervisor with shared memory across all 8 CareerOS modules.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => sendMessage('I recently started an internship, so I only have 30 minutes a day to learn.')}
          disabled={loading}
          className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-60 dark:border-indigo-900/50 dark:bg-indigo-950/40 dark:text-indigo-300"
        >
          Try: "I started an internship, only 30 min/day"
        </button>
        <button
          type="button"
          onClick={() => sendMessage('What should be my next best action this week?')}
          disabled={loading}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
        >
          "What is my next best action?"
        </button>
      </div>

      <div role="status" aria-live="polite" className="min-h-4 text-xs font-medium text-teal-700 dark:text-teal-300">
        {statusMessage}
      </div>

      {proposal && (
        <section
          aria-label="Proposed Plan Adaptation"
          className="space-y-3 rounded-xl border border-teal-300 bg-teal-50/70 p-4 dark:border-teal-800 dark:bg-teal-950/30"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-bold text-teal-900 dark:text-teal-200">
              Proposed Plan Adaptation ({proposal.routedRole})
            </div>
            <button
              type="button"
              onClick={applyProposal}
              disabled={applying}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-60"
            >
              {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {applying ? 'Applying Plan...' : 'Apply to Shared State'}
            </button>
          </div>
          {proposal.dailyMinutes !== undefined && (
            <p className="text-xs text-teal-800 dark:text-teal-300">
              New daily budget: <span className="font-mono font-bold">{proposal.dailyMinutes} min/day</span>{' '}
              (completed milestones and {completedWeeklyCount} completed weekly item{completedWeeklyCount === 1 ? '' : 's'} preserved)
            </p>
          )}
          {proposal.roadmapAdjustmentNote && (
            <p className="text-xs text-teal-800 dark:text-teal-300">{proposal.roadmapAdjustmentNote}</p>
          )}

          <div className="space-y-2 pt-1">
            <div className="text-xs font-semibold uppercase tracking-wider text-teal-900 dark:text-teal-200">
              Schedule Preview by Day (Budget: {previewDailyBudget} min/day)
            </div>
            {groupedPreview.length === 0 ? (
              <p className="text-xs text-teal-800 dark:text-teal-300">
                No pending weekly tasks in this proposal; existing completed history remains preserved.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {groupedPreview.map((group) => (
                  <div
                    key={group.day}
                    className="rounded-lg border border-teal-200 bg-white/80 p-3 dark:border-teal-800/60 dark:bg-slate-900/70"
                  >
                    <div className="flex items-center justify-between border-b border-teal-100 pb-1.5 text-xs font-semibold text-teal-900 dark:border-teal-900/50 dark:text-teal-200">
                      <span>{group.day}</span>
                      <span className="font-mono">
                        {group.totalMinutes} / {previewDailyBudget} min
                      </span>
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {group.items.map((item) => (
                        <li key={item.id} className="flex items-start justify-between gap-2 text-xs text-slate-700 dark:text-slate-300">
                          <span>
                            <span className="font-medium">{item.focus}</span>{' '}
                            <span className="text-slate-500">({item.module})</span>
                          </span>
                          <span className="shrink-0 font-mono text-slate-500">{item.minutes}m</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div
          tabIndex={0}
          role="region"
          aria-label="Conversation history"
          className="max-h-96 space-y-3 overflow-y-auto rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 dark:focus-visible:ring-indigo-400 dark:focus-visible:ring-offset-slate-900"
        >
          {memory.recentInteractions.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500">
              <Bot className="mx-auto mb-2 h-7 w-7 text-indigo-500" />
              Ask your CareerOS Supervisor anything about your roadmap, skills, projects, or schedule.
            </div>
          ) : (
            memory.recentInteractions.map((msg, i) => (
              <div
                key={i}
                className={`rounded-lg p-3 text-sm ${
                  msg.role === 'user'
                    ? 'ml-8 bg-indigo-600 text-white'
                    : 'mr-8 bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                {msg.text}
              </div>
            ))
          )}
        </div>

        {error && (
          <p role="alert" aria-live="assertive" className="text-xs font-medium text-red-600 dark:text-red-400">
            {error}
          </p>
        )}

        {localFallback && (
          <div
            role="note"
            aria-label="Local Non-AI Fallback Guidance"
            className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <p className="font-semibold">Local Non-AI Guidance (Saved Memory Only)</p>
            <p className="mt-1">{localFallback}</p>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="flex gap-2 border-t border-slate-100 pt-3 dark:border-slate-800"
        >
          <label htmlFor="copilot-message-input" className="sr-only">
            Message to AI Career Copilot
          </label>
          <input
            id="copilot-message-input"
            aria-label="Message to AI Career Copilot"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Tell CareerOS about your goals, schedule changes, or questions..."
            className="flex-1 rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
          />
          <button
            type="submit"
            aria-label="Send message to AI Career Copilot"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </form>
      </div>
    </div>
  );
};
