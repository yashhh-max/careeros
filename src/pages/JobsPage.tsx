import React, { useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { ApplicationStatus, StudentMemory } from '../shared/types';
import { apiFetch, getErrorMessage, saveMemory } from '../lib/api';

export async function analyzeJobDescription(
  role: string,
  company: string,
  jdText: string,
  expectedGeneration?: string
): Promise<StudentMemory> {
  const res = await apiFetch<{ memory: StudentMemory }>(
    '/api/jobs/analyze',
    {
      method: 'POST',
      body: JSON.stringify({ role, company: company || 'Target Company', jdText }),
    },
    expectedGeneration
  );
  return res.memory;
}

export async function updateJobApplicationStatus(
  memory: StudentMemory,
  id: string,
  status: ApplicationStatus
): Promise<StudentMemory> {
  const nextApps = memory.applications.map((a) =>
    a.id === id ? { ...a, status, updatedAt: new Date().toISOString() } : a
  );
  return saveMemory({ applications: nextApps }, memory.revision, memory.generation);
}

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
  const [savingId, setSavingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');

  const analyzeJD = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!role.trim() || !jdText.trim() || loading) return;
    setLoading(true);
    setError('');
    setStatusMessage('Analyzing job description...');
    try {
      const updated = await analyzeJobDescription(role, company, jdText, memory.generation);
      onUpdate(updated);
      setRole('');
      setCompany('');
      setJdText('');
      setStatusMessage('Job description analyzed and tracked.');
    } catch (err) {
      setStatusMessage('');
      setError(getErrorMessage(err, 'Failed to analyze job description.'));
    } finally {
      setLoading(false);
    }
  };

  const updateStatus = async (id: string, status: ApplicationStatus) => {
    if (savingId) return;
    setSavingId(id);
    setError('');
    setStatusMessage('Updating application status...');
    try {
      const saved = await updateJobApplicationStatus(memory, id, status);
      onUpdate(saved);
      setStatusMessage('Application status updated.');
    } catch (err) {
      setStatusMessage('');
      setError(getErrorMessage(err, 'Failed to update application status.'));
    } finally {
      setSavingId(null);
    }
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
        <div>
          <label htmlFor="jobs-role" className="sr-only">Target Role</label>
          <input
            id="jobs-role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            placeholder="Target Role (e.g. Frontend Intern)"
            className="w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
          />
        </div>
        <div>
          <label htmlFor="jobs-company" className="sr-only">Company Name</label>
          <input
            id="jobs-company"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="Company Name"
            className="w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
          />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="jobs-jd" className="sr-only">Job description</label>
          <textarea
            id="jobs-jd"
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            rows={3}
            placeholder="Paste job description here..."
            className="w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
          />
        </div>
        {statusMessage && (
          <p role="status" aria-live="polite" className="sm:col-span-2 text-xs font-medium text-teal-700 dark:text-teal-300">
            {statusMessage}
          </p>
        )}
        {error && (
          <p role="alert" aria-live="assertive" className="sm:col-span-2 text-xs font-medium text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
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
                  {app.role} · <span className="text-slate-500 dark:text-slate-400">{app.company}</span>
                </h3>
              </div>
              <select
                aria-label={`Application status for ${app.role} at ${app.company}`}
                disabled={savingId === app.id}
                value={app.status}
                onChange={(e) => updateStatus(app.id, e.target.value as ApplicationStatus)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900"
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <div className="text-xs font-semibold text-teal-700 dark:text-teal-300">Matching Skills</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {app.matchingSkills.map((s) => (
                    <span key={s} className="rounded bg-teal-50 px-2 py-0.5 text-xs text-teal-800 dark:bg-teal-950/40 dark:text-teal-300">{s}</span>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-amber-800 dark:text-amber-300">Missing Skills</div>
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
