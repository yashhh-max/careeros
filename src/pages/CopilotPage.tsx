import React, { useEffect, useRef, useState } from 'react';
import { Bot, Check, Loader2, Send } from 'lucide-react';
import { StudentMemory, WeeklyPlanItem } from '../shared/types';
import type { CopilotResponse, OperationOutcome, PlanSnapshot } from '../shared/copilotOutcome';
import { copilotStatus } from '../shared/copilotOutcome';
import { acceptAcknowledgedMemory, apiFetch, getErrorMessage, getMemory, isApiError } from '../lib/api';

export async function applyCopilotProposal(proposalId: string, expectedRevision: number, expectedGeneration?: string) {
  return apiFetch<{ memory: StudentMemory; outcome: OperationOutcome; snapshot: PlanSnapshot; alreadyApplied?: boolean; statusMessage?: string }>('/api/supervisor/apply', {
    method: 'POST',
    headers: { 'X-Copilot-Contract': '2' },
    body: JSON.stringify({ proposalId, expectedRevision, expectedGeneration }),
  });
}

export function CopilotOutcomeRegion({ outcome, snapshot }: { outcome: OperationOutcome; snapshot: PlanSnapshot | null }) {
  const isFailure = outcome.kind === 'apply_failed' || outcome.kind === 'apply_unconfirmed';
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={`min-h-4 text-xs font-medium ${
        isFailure ? 'text-red-700 dark:text-red-300' : 'text-teal-700 dark:text-teal-300'
      }`}
    >
      {copilotStatus(outcome, snapshot)}
    </div>
  );
}

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export interface ProposalState {
  proposalId: string;
  baseRevision: number;
  sessionId: string;
  routedRole: string;
  nextBestAction: string;
  dailyMinutes?: number;
  weeklyPlan?: WeeklyPlanItem[];
  roadmapAdjustmentNote?: string;
  preserved?: { milestones: { title: string }[]; learningTasks: { title: string }[]; projects: { title: string }[]; weeklyItems: { focus: string }[] };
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
  if (!isApiError(err) || (err.code !== 'SERVICE_UNAVAILABLE' && err.code !== 'CONNECTION_ERROR')) {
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

interface ProposalPreviewCardProps {
  proposal: ProposalState;
  weeklyPlan: WeeklyPlanItem[];
  defaultDailyMinutes: number;
  applying: boolean;
  onApply: () => void;
}

export function ProposalPreviewCard({
  proposal,
  weeklyPlan,
  defaultDailyMinutes,
  applying,
  onApply,
}: ProposalPreviewCardProps) {
  const completedWeeklyCount = weeklyPlan.filter((w) => w.completed).length;
  const previewPendingItems = proposal.weeklyPlan ?? weeklyPlan.filter((w) => !w.completed);
  const previewDailyBudget = proposal.dailyMinutes ?? defaultDailyMinutes;
  const groupedPreview = groupScheduleByDay(previewPendingItems);

  return (
    <section
      aria-label="Proposed Plan Adaptation"
      className="space-y-3 rounded-xl border border-teal-300 bg-teal-50/70 p-4 dark:border-teal-800 dark:bg-teal-950/30"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold text-teal-900 dark:text-teal-200">
          Proposed Plan Adaptation (Weekly Planning)
        </div>
        <button
          type="button"
          onClick={onApply}
          disabled={applying}
          className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60"
        >
          {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          {applying ? 'Applying Plan...' : 'Apply to Shared State'}
        </button>
      </div>
      <p className="text-xs font-medium text-teal-900 dark:text-teal-200">
        Status: Pending user approval — nothing has been applied yet.
      </p>
      {proposal.dailyMinutes !== undefined && (
        <p className="text-xs text-teal-800 dark:text-teal-300">
          New daily budget: <span className="font-mono font-semibold">{proposal.dailyMinutes} min/day</span>{' '}
          (completed milestones and {completedWeeklyCount} completed weekly item{completedWeeklyCount === 1 ? '' : 's'} preserved)
        </p>
      )}
      {proposal.preserved && (
        <div className="text-xs text-teal-900 dark:text-teal-200">
          <p className="font-semibold">Completed work preserved</p>
          <ul className="list-disc pl-4">
            {[...proposal.preserved.milestones.map((item) => item.title), ...proposal.preserved.learningTasks.map((item) => item.title), ...proposal.preserved.projects.map((item) => item.title), ...proposal.preserved.weeklyItems.map((item) => item.focus)].map((title, index) => <li key={`${index}-${title}`}>{title}</li>)}
          </ul>
        </div>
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
                        <span className="text-slate-500 dark:text-slate-300">({item.module})</span>
                      </span>
                      <span className="shrink-0 font-mono text-slate-500 dark:text-slate-300">{item.minutes}m</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

interface CopilotConversationPanelProps {
  interactions: StudentMemory['recentInteractions'];
  input: string;
  loading: boolean;
  error: string;
  localFallback: string | null;
  onInputChange: (next: string) => void;
  onSubmit: () => void;
}

function CopilotConversationPanel({
  interactions,
  input,
  loading,
  error,
  localFallback,
  onInputChange,
  onSubmit,
}: CopilotConversationPanelProps) {
  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div
        tabIndex={0}
        role="region"
        aria-label="Conversation history"
        className="max-h-96 space-y-3 overflow-y-auto rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 dark:focus-visible:ring-indigo-400 dark:focus-visible:ring-offset-slate-900"
      >
        {interactions.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
            <Bot className="mx-auto mb-2 h-7 w-7 text-indigo-500" />
            Ask your CareerOS Supervisor anything about your roadmap, skills, projects, or schedule.
          </div>
        ) : (
          interactions.map((msg, i) => (
            <div
              key={i}
              className={`rounded-2xl p-3.5 text-sm ${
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
          onSubmit();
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
          onChange={(e) => onInputChange(e.target.value)}
          placeholder="Tell CareerOS about your goals, schedule changes, or questions..."
          className="field min-w-0 flex-1"
        />
        <button
          type="submit"
          aria-label="Send message to AI Career Copilot"
          disabled={loading || !input.trim()}
          className="inline-flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
    </div>
  );
}

export const CopilotPage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [proposal, setProposal] = useState<ProposalState | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [operation, setOperation] = useState<{ outcome: OperationOutcome; snapshot: PlanSnapshot | null } | null>(null);
  const [refreshedBudget, setRefreshedBudget] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [localFallback, setLocalFallback] = useState<string | null>(null);
  const [detectedMinutes, setDetectedMinutes] = useState<{ value: number; revision: number; generation?: string } | null>(null);

  // Updated synchronously during render so async error handlers see reset/revision changes immediately.
  const currentMemoryIdentityRef = useRef<CopilotMemoryIdentity>({
    sessionId: memory.sessionId,
    revision: memory.revision,
  });
  const generationRef = useRef(memory.generation);
  generationRef.current = memory.generation;
  useEffect(() => {
    setOperation(null);
    setRefreshedBudget(null);
  }, [memory.sessionId, memory.generation]);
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

  useEffect(() => {
    if (operation?.snapshot && (operation.snapshot.revision !== memory.revision || operation.snapshot.generation !== (memory.generation ?? 'legacy'))) {
      setOperation(null);
    }
  }, [memory.generation, memory.revision, operation]);

  const sendMessage = async (msg: string) => {
    if (!msg.trim() || loading) return;
    const capturedMemory = memory;
    setLoading(true);
    setError('');
    setOperation(null);
    setLocalFallback(null);
    setDetectedMinutes(null);
    setStatusMessage('Asking AI Career Copilot...');
    try {
      const res = await apiFetch<CopilotResponse & {
        reply: string;
        routedRole: string;
        nextBestAction: string;
        proposalId?: string;
        baseRevision?: number;
        preserved?: ProposalState['preserved'];
        proposedChanges?: {
          dailyMinutes?: number;
          weeklyPlan?: WeeklyPlanItem[];
          roadmapAdjustmentNote?: string;
        };
        memory: StudentMemory;
      }>(
        '/api/supervisor',
        {
          method: 'POST',
          body: JSON.stringify({ message: msg }),
        },
        capturedMemory.generation
      );
      const accepted = acceptAcknowledgedMemory(res.memory);
      if (!accepted) {
        setStatusMessage('');
        return;
      }
      onUpdate(accepted);
      setInput('');
      setStatusMessage(copilotStatus(res.outcome, res.snapshot));
      setOperation({ outcome: res.outcome, snapshot: res.snapshot });
      if (res.outcome.kind === 'none' && res.detected?.studyMinutesPerDay != null && res.detected.studyMinutesPerDay !== res.snapshot.studyMinutesPerDay) {
        setDetectedMinutes({ value: res.detected.studyMinutesPerDay, revision: accepted.revision, generation: accepted.generation });
      }
      if (res.outcome.kind === 'proposal_staged' && res.proposedChanges) {
        setProposal({
          proposalId: res.outcome.proposalId,
          baseRevision: res.outcome.baseRevision,
          sessionId: accepted.sessionId,
          routedRole: res.routedRole,
          nextBestAction: res.nextBestAction,
          preserved: res.preserved,
          ...res.proposedChanges,
        });
      } else {
        setProposal(null);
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

  const refreshSavedPlan = async (sessionId = memory.sessionId, generation = memory.generation) => {
    try {
      const refreshed = await getMemory();
      if (!refreshed) {
        return;
      }
      if (refreshed.sessionId === sessionId && refreshed.generation === generation && generationRef.current === generation && currentMemoryIdentityRef.current.sessionId === sessionId) {
        onUpdate(refreshed);
        setRefreshedBudget(refreshed.profile.dailyMinutes);
      }
    } catch {
      if (currentMemoryIdentityRef.current.sessionId === sessionId && generationRef.current === generation) setError('Could not refresh the saved plan. Please try again.');
    }
  };

  const applyProposal = async () => {
    if (!proposal?.proposalId || applying) return;
    setApplying(true);
    setOperation(null);
    setError('');
    setStatusMessage('Applying proposed plan to shared state...');
    try {
      const res = await applyCopilotProposal(proposal.proposalId, proposal.baseRevision, memory.generation);
      const accepted = acceptAcknowledgedMemory(res.memory);
      if (!accepted) {
        setStatusMessage('');
        return;
      }
      onUpdate(accepted);
      setProposal(null);
      setStatusMessage(copilotStatus(res.outcome, res.snapshot));
      setOperation({ outcome: res.outcome, snapshot: res.snapshot });
    } catch (err) {
      if (currentMemoryIdentityRef.current.sessionId !== memory.sessionId || currentMemoryIdentityRef.current.revision !== memory.revision || generationRef.current !== memory.generation) return;
      if (isApiError(err) && err.outcome?.kind === 'apply_unconfirmed') {
        setOperation({ outcome: err.outcome, snapshot: null });
        setRefreshedBudget(null);
        setStatusMessage('');
        setError('');
        await refreshSavedPlan(memory.sessionId, memory.generation);
        return;
      }
      if (isApiError(err) && err.outcome && err.snapshot) setOperation({ outcome: err.outcome, snapshot: err.snapshot });
      setStatusMessage('');
      setError(getErrorMessage(err, 'Failed to apply proposal'));
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white sm:text-4xl">Personal AI Career Agent</h1>
        <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
          Central Supervisor with shared memory across all 8 CareerOS modules.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => sendMessage('I recently started an internship, so I only have 30 minutes a day to learn.')}
          disabled={loading}
          className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-60 dark:border-indigo-900/50 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
        >
          Try: "I started an internship, only 30 min/day"
        </button>
        <button
          type="button"
          onClick={() => sendMessage('What should be my next best action this week?')}
          disabled={loading}
          className="rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          "What is my next best action?"
        </button>
      </div>

      {operation ? <CopilotOutcomeRegion outcome={operation.outcome} snapshot={operation.snapshot} /> : (
        <div role="status" aria-live="polite" className="min-h-4 text-xs font-medium text-teal-700 dark:text-teal-300">{statusMessage}</div>
      )}
      {operation?.outcome.kind === 'apply_unconfirmed' && (
        <div className="text-sm text-slate-800 dark:text-slate-200">
          {refreshedBudget !== null && <p>Currently saved daily budget: {refreshedBudget} minutes.</p>}
          <button type="button" onClick={() => void refreshSavedPlan()} className="rounded-full border border-indigo-300 px-3 py-2 text-indigo-800 focus-visible:ring-2 focus-visible:ring-indigo-600 dark:border-indigo-500 dark:text-indigo-200">Refresh saved plan</button>
        </div>
      )}
      {detectedMinutes !== null && detectedMinutes.revision === memory.revision && detectedMinutes.generation === memory.generation && (
        <button type="button" disabled={loading} onClick={() => sendMessage(`Please propose a plan for ${detectedMinutes.value} minutes per day.`)} className="rounded-full border border-indigo-300 px-3 py-2 text-sm text-indigo-800 focus-visible:ring-2 focus-visible:ring-indigo-600 dark:border-indigo-500 dark:text-indigo-200">
          Request a {detectedMinutes.value}-minute proposal
        </button>
      )}

      {proposal && (
        <ProposalPreviewCard
          proposal={proposal}
          weeklyPlan={memory.weeklyPlan}
          defaultDailyMinutes={memory.profile.dailyMinutes}
          applying={applying}
          onApply={applyProposal}
        />
      )}

      <CopilotConversationPanel
        interactions={memory.recentInteractions}
        input={input}
        loading={loading}
        error={error}
        localFallback={localFallback}
        onInputChange={setInput}
        onSubmit={() => sendMessage(input)}
      />
    </div>
  );
};
