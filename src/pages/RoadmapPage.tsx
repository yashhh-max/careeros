import React, { useRef, useState } from 'react';
import { CheckCircle2, Circle, Map } from 'lucide-react';
import { StudentMemory } from '../shared/types';
import { getErrorMessage, saveMemory } from '../lib/api';

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export async function toggleRoadmapMilestone(memory: StudentMemory, id: string): Promise<StudentMemory> {
  const nextRoadmap = memory.roadmap.map((m) => (m.id === id ? { ...m, completed: !m.completed } : m));
  return saveMemory({ roadmap: nextRoadmap }, memory.revision, memory.generation);
}

export const RoadmapPage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [savingId, setSavingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');
  const savingRef = useRef(false);

  const toggleMilestone = async (id: string) => {
    if (savingRef.current || savingId !== null) return;
    savingRef.current = true;
    setSavingId(id);
    setError('');
    setStatusMessage('Saving milestone...');
    try {
      const saved = await toggleRoadmapMilestone(memory, id);
      onUpdate(saved);
      setStatusMessage('Milestone progress saved.');
    } catch (err) {
      setStatusMessage('');
      setError(getErrorMessage(err, 'Failed to save milestone progress.'));
    } finally {
      savingRef.current = false;
      setSavingId(null);
    }
  };

  const horizons: ('Short-Term' | 'Medium-Term' | 'Long-Term')[] = ['Short-Term', 'Medium-Term', 'Long-Term'];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white sm:text-4xl">Dynamic Career Roadmap</h1>
        <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
          {memory.profile.selectedCareer
            ? `Active path: ${memory.profile.selectedCareer}. Completed milestones are preserved across plan updates.`
            : 'Select a career in Discover to generate your personalized roadmap.'}
        </p>
      </div>

      {statusMessage && (
        <p role="status" aria-live="polite" className="text-xs font-medium text-teal-700 dark:text-teal-300">
          {statusMessage}
        </p>
      )}
      {error && (
        <p role="alert" aria-live="assertive" className="text-xs font-medium text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {memory.roadmap.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 p-10 text-center dark:border-slate-700">
          <Map className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-2 text-sm text-slate-500">No roadmap milestones yet.</p>
        </div>
      ) : (
        <div className="space-y-6">
          {horizons.map((h) => {
            const items = memory.roadmap.filter((m) => m.horizon === h);
            if (items.length === 0) return null;
            return (
              <div key={h} className="space-y-3">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">{h}</h2>
                <div className="grid gap-3">
                  {items.map((m) => {
                    const isSavingAny = savingId !== null;
                    const isSavingItem = savingId === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleMilestone(m.id)}
                        aria-pressed={m.completed}
                        aria-disabled={isSavingAny || undefined}
                        aria-busy={isSavingItem || undefined}
                        className={`flex w-full items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:border-slate-800 dark:bg-slate-900 dark:focus-visible:ring-offset-slate-950 ${
                          isSavingAny ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-indigo-300'
                        }`}
                      >
                        {m.completed ? (
                          <CheckCircle2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-teal-600" />
                        ) : (
                          <Circle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />
                        )}
                        <span className="flex-1">
                          <span className={`block font-semibold ${m.completed ? 'line-through text-slate-600 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                            {m.title}
                          </span>
                          <span className="mt-1 block text-sm text-slate-600 dark:text-slate-400">{m.description}</span>
                          <span className="mt-2 flex flex-wrap gap-1.5">
                            {m.skillsGained.map((s) => (
                              <span key={s} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">
                                {s}
                              </span>
                            ))}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
