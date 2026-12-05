import React, { useState } from 'react';
import { Code2, ExternalLink } from 'lucide-react';
import { ProjectItem, StudentMemory } from '../shared/types';
import { isSafeHttpUrl } from '../shared/url';
import { getErrorMessage, saveMemory } from '../lib/api';

export async function updateProjectStatus(
  memory: StudentMemory,
  id: string,
  status: ProjectItem['status']
): Promise<StudentMemory> {
  const nextProjects = memory.projects.map((p) => (p.id === id ? { ...p, status } : p));
  return saveMemory({ projects: nextProjects }, memory.revision, memory.generation);
}

export async function saveProjectGithubUrl(
  memory: StudentMemory,
  id: string,
  rawUrl: string
): Promise<StudentMemory | null> {
  const url = rawUrl.trim();
  if (!url) return null;
  const nextProjects = memory.projects.map((p) => (p.id === id ? { ...p, githubUrl: url } : p));
  return saveMemory({ projects: nextProjects }, memory.revision, memory.generation);
}

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export const ProjectsPage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [repoInputs, setRepoInputs] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');

  const updateStatus = async (id: string, status: ProjectItem['status']) => {
    if (savingId) return;
    setSavingId(id);
    setError('');
    setStatusMessage('Updating project status...');
    try {
      const saved = await updateProjectStatus(memory, id, status);
      onUpdate(saved);
      setStatusMessage('Project status updated.');
    } catch (err) {
      setStatusMessage('');
      setError(getErrorMessage(err, 'Failed to update project status.'));
    } finally {
      setSavingId(null);
    }
  };

  const saveGithub = async (id: string) => {
    const rawUrl = repoInputs[id] || '';
    if (!rawUrl.trim() || savingId) return;
    setSavingId(id);
    setError('');
    setStatusMessage('Saving repository link...');
    try {
      const saved = await saveProjectGithubUrl(memory, id, rawUrl);
      if (saved) {
        onUpdate(saved);
        setStatusMessage('Repository link saved.');
      }
    } catch (err) {
      setStatusMessage('');
      setError(getErrorMessage(err, 'Failed to save repository link.'));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white sm:text-4xl">Build & Showcase</h1>
        <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
          Skill-matched portfolio projects. Completing projects updates your Career Readiness score.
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

      {memory.projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500 dark:border-slate-700">
          <Code2 className="mx-auto mb-2 h-7 w-7 text-slate-400" />
          Select a career in Discover to generate personalized project ideas.
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {memory.projects.map((p) => (
            <div key={p.id} className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-white">{p.title}</h3>
                  <span className="rounded-full bg-indigo-50 px-2 py-0.5 font-mono text-xs font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                    {p.difficulty} · {p.estimatedHours}h
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {p.techStack.map((t) => (
                    <span key={t} className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-xs dark:bg-slate-800">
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
                      type="button"
                      disabled={savingId === p.id}
                      onClick={() => updateStatus(p.id, st)}
                      className={`rounded-full px-3 py-1 text-xs font-medium disabled:opacity-60 ${
                        p.status === st
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    aria-label={`GitHub repository URL for ${p.title}`}
                    value={repoInputs[p.id] ?? p.githubUrl ?? ''}
                    onChange={(e) => setRepoInputs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    placeholder="https://github.com/username/repo"
                    className="field min-w-0 flex-1"
                  />
                  <button
                    type="button"
                    disabled={savingId === p.id}
                    onClick={() => saveGithub(p.id)}
                    className="rounded-full bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60 dark:bg-slate-700"
                  >
                    Link Repo
                  </button>
                  {p.githubUrl && isSafeHttpUrl(p.githubUrl) && (
                    <a
                      href={p.githubUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open GitHub repository for ${p.title}`}
                      className="text-indigo-600"
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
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
