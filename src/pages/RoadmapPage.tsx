import React, { useState } from 'react';
import { CheckCircle2, Circle, Map } from 'lucide-react';
import { StudentMemory } from '../shared/types';
import { getErrorMessage, saveMemory } from '../lib/api';

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export async function toggleRoadmapMilestone(memory: StudentMemory, id: string): Promise<StudentMemory> {
  const nextRoadmap = memory.roadmap.map((m) => (m.id === id ? { ...m, completed: !m.completed } : m));
  return saveMemory({ roadmap: nextRoadmap }, memory.revision);
}

export const RoadmapPage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [savingId, setSavingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');

  const toggleMilestone = async (id: string) => {
    if (savingId) return;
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
      setSavingId(null);
    }
  };

  const horizons: ('Short-Term' | 'Medium-Term' | 'Long-Term')[] = ['Short-Term', 'Medium-Term', 'Long-Term'];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Dynamic Career Roadmap</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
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
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center dark:border-slate-700">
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
                <h2 className="text-sm font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">{h}</h2>
                <div className="grid gap-3">
                  {items.map((m) => (
                    <div
                      key={m.id}
                      onClick={() => toggleMilestone(m.id)}
                      className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 transition hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900"
                    >
                      {m.completed ? (
                        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-teal-600" />
                      ) : (
                        <Circle className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />
                      )}
                      <div className="flex-1">
                        <div className={`font-semibold ${m.completed ? 'line-through text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                          {m.title}
                        </div>
                        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{m.description}</p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {m.skillsGained.map((s) => (
                            <span key={s} className="rounded bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">
                              {s}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
