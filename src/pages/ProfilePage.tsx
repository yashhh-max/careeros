import React, { useState } from 'react';
import { Loader2, Sparkles, UserCheck } from 'lucide-react';
import { StudentMemory } from '../shared/types';
import { apiFetch, saveMemory } from '../lib/api';

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export const ProfilePage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [resumeText, setResumeText] = useState(memory.resumeDraft);
  const [review, setReview] = useState<{ summary: string; strengths: string[]; improvements: string[]; improvedBullets: string[] } | null>(null);
  const [questions, setQuestions] = useState<{ question: string; focusArea: string; whatGoodLooksLike: string }[]>([]);
  const [loading, setLoading] = useState<'review' | 'interview' | null>(null);

  const handleSaveDraft = async () => {
    const updated = { ...memory, resumeDraft: resumeText };
    onUpdate(updated);
    await saveMemory({ resumeDraft: resumeText });
  };

  const runAI = async (mode: 'resume-review' | 'mock-interview') => {
    setLoading(mode === 'resume-review' ? 'review' : 'interview');
    try {
      const res = await apiFetch<any>('/api/profile/ai', {
        method: 'POST',
        body: JSON.stringify({ mode, resumeText }),
      });
      if (mode === 'resume-review') setReview(res);
      else setQuestions(res.questions || []);
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Professional Identity</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Grounded resume review and mock interview prep based strictly on your actual skills and projects.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <label className="block text-sm font-semibold text-slate-900 dark:text-white">Resume / Profile Draft</label>
        <textarea
          value={resumeText}
          onChange={(e) => setResumeText(e.target.value)}
          rows={6}
          placeholder="Paste your resume text, project bullets, or LinkedIn summary here..."
          className="mt-2 w-full rounded-lg border border-slate-300 bg-transparent p-3 text-sm dark:border-slate-700"
        />
        <div className="mt-3 flex flex-wrap gap-3">
          <button
            onClick={handleSaveDraft}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white dark:bg-slate-700"
          >
            Save Draft
          </button>
          <button
            onClick={() => runAI('resume-review')}
            disabled={loading !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {loading === 'review' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            Review Resume
          </button>
          <button
            onClick={() => runAI('mock-interview')}
            disabled={loading !== null}
            className="inline-flex items-center gap-2 rounded-lg border border-indigo-600 px-4 py-2 text-sm font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950/30"
          >
            {loading === 'interview' ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
            Generate Mock Interview
          </button>
        </div>
      </div>

      {review && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Resume Feedback</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">{review.summary}</p>
          <div>
            <h3 className="text-xs font-semibold uppercase text-teal-600">Strengths</h3>
            <ul className="mt-1 list-disc pl-4 text-sm text-slate-600 dark:text-slate-400">
              {review.strengths.map((s, i) => <li key={i}>{s}</li>)}
            </ul>
          </div>
          <div>
            <h3 className="text-xs font-semibold uppercase text-amber-600">Improvements</h3>
            <ul className="mt-1 list-disc pl-4 text-sm text-slate-600 dark:text-slate-400">
              {review.improvements.map((s, i) => <li key={i}>{s}</li>)}
            </ul>
          </div>
        </div>
      )}

      {questions.length > 0 && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Mock Interview Questions</h2>
          {questions.map((q, i) => (
            <div key={i} className="rounded-lg border border-slate-100 p-3 dark:border-slate-800">
              <div className="text-xs font-semibold text-indigo-600">{q.focusArea}</div>
              <div className="mt-1 text-sm font-medium text-slate-900 dark:text-white">{q.question}</div>
              <div className="mt-1 text-xs text-slate-500">What good looks like: {q.whatGoodLooksLike}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
