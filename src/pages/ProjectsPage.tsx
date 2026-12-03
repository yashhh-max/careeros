import React, { useState } from 'react';
import { Code2, ExternalLink } from 'lucide-react';
import { ProjectItem, StudentMemory } from '../shared/types';
import { saveMemory } from '../lib/api';

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export const ProjectsPage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [repoInputs, setRepoInputs] = useState<Record<string, string>>({});

  const updateStatus = async (id: string, status: ProjectItem['status']) => {
    const updated = {
      ...memory,
      projects: memory.projects.map((p) => (p.id === id ? { ...p, status } : p)),
    };
    onUpdate(updated);
    await saveMemory({ projects: updated.projects });
  };

  const saveGithub = async (id: string) => {
    const url = (repoInputs[id] || '').trim();
    if (!url) return;
    const updated = {
      ...memory,
      projects: memory.projects.map((p) => (p.id === id ? { ...p, githubUrl: url } : p)),
    };
    onUpdate(updated);
    await saveMemory({ projects: updated.projects });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Build & Showcase</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Skill-matched portfolio projects. Completing projects updates your Career Readiness score.
        </p>
      </div>

      {memory.projects.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500 dark:border-slate-700">
          <Code2 className="mx-auto mb-2 h-7 w-7 text-slate-400" />
          Select a career in Discover to generate personalized project ideas.
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {memory.projects.map((p) => (
            <div key={p.id} className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">{p.title}</h3>
                  <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-xs font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                    {p.difficulty} · {p.estimatedHours}h
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {p.techStack.map((t) => (
                    <span key={t} className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs dark:bg-slate-800">
                      {t}
                    </span>
                  ))}
                </div>
                <ul className="list-disc pl-4 text-xs text-slate-600 dark:text-slate-400">
                  {p.objectives.map((o, i) => (
                    <li key={i}>{o}</li>
                  ))}
                </ul>
              </div>

              <div className="mt-4 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  {(['Suggested', 'In Progress', 'Completed'] as const).map((st) => (
                    <button
                      key={st}
                      onClick={() => updateStatus(p.id, st)}
                      className={`rounded-lg px-3 py-1 text-xs font-medium ${
                        p.status === st
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    value={repoInputs[p.id] ?? p.githubUrl ?? ''}
                    onChange={(e) => setRepoInputs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    placeholder="https://github.com/username/repo"
                    className="flex-1 rounded-lg border border-slate-300 bg-transparent px-3 py-1.5 text-xs dark:border-slate-700"
                  />
                  <button
                    onClick={() => saveGithub(p.id)}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-slate-700"
                  >
                    Link Repo
                  </button>
                  {p.githubUrl && (
                    <a href={p.githubUrl} target="_blank" rel="noreferrer" className="text-indigo-600">
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
