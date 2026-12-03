import React, { useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { ApplicationStatus, StudentMemory } from '../shared/types';
import { apiFetch, saveMemory } from '../lib/api';

const STATUSES: ApplicationStatus[] = ['Saved', 'Preparing', 'Applied', 'Interview', 'Offer', 'Rejected'];

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export const JobsPage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [role, setRole] = useState('');
  const [company, setCompany] = useState('');
  const [jdText, setJdText] = useState('');
  const [loading, setLoading] = useState(false);

  const analyzeJD = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!role.trim() || !jdText.trim()) return;
    setLoading(true);
    try {
      const res = await apiFetch<{ memory: StudentMemory }>('/api/jobs/analyze', {
        method: 'POST',
        body: JSON.stringify({ role, company: company || 'Target Company', jdText }),
      });
      onUpdate(res.memory);
      setRole('');
      setCompany('');
      setJdText('');
    } finally {
      setLoading(false);
    }
  };

  const updateStatus = async (id: string, status: ApplicationStatus) => {
    const updated = {
      ...memory,
      applications: memory.applications.map((a) =>
        a.id === id ? { ...a, status, updatedAt: new Date().toISOString() } : a
      ),
    };
    onUpdate(updated);
    await saveMemory({ applications: updated.applications });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Internships & Jobs</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Analyze any job description against your skills and track applications.
        </p>
      </div>

      <form onSubmit={analyzeJD} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-2">
        <input
          value={role}
          onChange={(e) => setRole(e.target.value)}
          placeholder="Target Role (e.g. Frontend Intern)"
          className="rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
        />
        <input
          value={company}
          onChange={(e) => setCompany(e.target.value)}
          placeholder="Company Name"
          className="rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
        />
        <textarea
          value={jdText}
          onChange={(e) => setJdText(e.target.value)}
          rows={3}
          placeholder="Paste job description here..."
          className="sm:col-span-2 rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
        />
        <div className="sm:col-span-2 flex justify-end">
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            Analyze JD & Track
          </button>
        </div>
      </form>

      <div className="space-y-3">
        {memory.applications.map((app) => (
          <div key={app.id} className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {app.role} · <span className="text-slate-500">{app.company}</span>
                </h3>
              </div>
              <select
                value={app.status}
                onChange={(e) => updateStatus(app.id, e.target.value as ApplicationStatus)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium dark:border-slate-700 dark:bg-slate-900"
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <div className="text-xs font-semibold text-teal-600">Matching Skills</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {app.matchingSkills.map((s) => (
                    <span key={s} className="rounded bg-teal-50 px-2 py-0.5 text-xs text-teal-800 dark:bg-teal-950/40 dark:text-teal-300">{s}</span>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-amber-600">Missing Skills</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {app.missingSkills.map((s) => (
                    <span key={s} className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">{s}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
