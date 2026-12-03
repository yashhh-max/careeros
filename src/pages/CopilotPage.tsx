import React, { useState } from 'react';
import { Bot, Check, Loader2, Send } from 'lucide-react';
import { StudentMemory, WeeklyPlanItem } from '../shared/types';
import { apiFetch, saveMemory } from '../lib/api';

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export const CopilotPage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [proposal, setProposal] = useState<{
    proposalId?: string;
    baseRevision?: number;
    routedRole: string;
    nextBestAction: string;
    dailyMinutes?: number;
    weeklyPlan?: WeeklyPlanItem[];
    roadmapAdjustmentNote?: string;
  } | null>(null);
  const [error, setError] = useState('');

  const sendMessage = async (msg: string) => {
    if (!msg.trim()) return;
    setLoading(true);
    setError('');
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
      onUpdate(res.memory);
      setInput('');
      if (res.proposedChanges && (res.proposedChanges.weeklyPlan || res.proposedChanges.dailyMinutes)) {
        setProposal({
          proposalId: res.proposalId,
          baseRevision: res.baseRevision,
          routedRole: res.routedRole,
          nextBestAction: res.nextBestAction,
          ...res.proposedChanges,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Supervisor request failed');
    } finally {
      setLoading(false);
    }
  };

  const applyProposal = async () => {
    if (!proposal || applying) return;
    setApplying(true);
    setError('');
    try {
      if (proposal.proposalId) {
        const res = await apiFetch<{ memory: StudentMemory }>('/api/supervisor/apply', {
          method: 'POST',
          body: JSON.stringify({
            proposalId: proposal.proposalId,
            expectedRevision: proposal.baseRevision ?? memory.revision,
          }),
        });
        onUpdate(res.memory);
        setProposal(null);
      } else {
        const updated: StudentMemory = {
          ...memory,
          profile: {
            ...memory.profile,
            dailyMinutes: proposal.dailyMinutes ?? memory.profile.dailyMinutes,
          },
          weeklyPlan: proposal.weeklyPlan ?? memory.weeklyPlan,
        };
        const saved = await saveMemory({ profile: updated.profile, weeklyPlan: updated.weeklyPlan });
        onUpdate(saved);
        setProposal(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply proposal');
    } finally {
      setApplying(false);
    }
  };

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
          onClick={() => sendMessage('I recently started an internship, so I only have 30 minutes a day to learn.')}
          className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/50 dark:bg-indigo-950/40 dark:text-indigo-300"
        >
          Try: "I started an internship, only 30 min/day"
        </button>
        <button
          onClick={() => sendMessage('What should be my next best action this week?')}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
        >
          "What is my next best action?"
        </button>
      </div>

      {proposal && (
        <div className="rounded-xl border border-teal-300 bg-teal-50/70 p-4 dark:border-teal-800 dark:bg-teal-950/30">
          <div className="flex items-center justify-between">
            <div className="text-sm font-bold text-teal-900 dark:text-teal-200">
              Proposed Plan Adaptation ({proposal.routedRole})
            </div>
            <button
              onClick={applyProposal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-700"
            >
              <Check className="h-3.5 w-3.5" /> Apply to Shared State
            </button>
          </div>
          {proposal.dailyMinutes && (
            <p className="mt-1 text-xs text-teal-800 dark:text-teal-300">
              New daily budget: <span className="font-mono font-bold">{proposal.dailyMinutes} min/day</span> (completed milestones preserved)
            </p>
          )}
          {proposal.roadmapAdjustmentNote && (
            <p className="mt-1 text-xs text-teal-800 dark:text-teal-300">{proposal.roadmapAdjustmentNote}</p>
          )}
        </div>
      )}

      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="max-h-96 space-y-3 overflow-y-auto">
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

        {error && <p className="text-xs text-red-600">{error}</p>}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="flex gap-2 border-t border-slate-100 pt-3 dark:border-slate-800"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Tell CareerOS about your goals, schedule changes, or questions..."
            className="flex-1 rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </form>
      </div>
    </div>
  );
};
