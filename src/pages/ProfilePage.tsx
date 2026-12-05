import React, { useState } from 'react';
import { Loader2, Sparkles, UserCheck } from 'lucide-react';
import { StudentMemory } from '../shared/types';
import { apiFetch, getErrorMessage, saveMemory } from '../lib/api';

export interface ResumeReviewResult {
  summary: string;
  strengths: string[];
  improvements: string[];
  improvedBullets: string[];
}

export interface MockInterviewQuestion {
  question: string;
  focusArea: string;
  whatGoodLooksLike: string;
}

export interface MockInterviewResult {
  questions: MockInterviewQuestion[];
}

export async function saveResumeDraft(memory: StudentMemory, resumeText: string): Promise<StudentMemory> {
  return saveMemory({ resumeDraft: resumeText }, memory.revision, memory.generation);
}

export async function requestResumeReview(
  resumeText: string,
  expectedGeneration?: string
): Promise<ResumeReviewResult> {
  return apiFetch<ResumeReviewResult>(
    '/api/profile/ai',
    {
      method: 'POST',
      body: JSON.stringify({ mode: 'resume-review', resumeText }),
    },
    expectedGeneration
  );
}

export async function requestMockInterview(
  resumeText: string,
  expectedGeneration?: string
): Promise<MockInterviewResult> {
  return apiFetch<MockInterviewResult>(
    '/api/profile/ai',
    {
      method: 'POST',
      body: JSON.stringify({ mode: 'mock-interview', resumeText }),
    },
    expectedGeneration
  );
}

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export const ProfilePage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [resumeText, setResumeText] = useState(memory.resumeDraft);
  const [review, setReview] = useState<ResumeReviewResult | null>(null);
  const [questions, setQuestions] = useState<MockInterviewQuestion[]>([]);
  const [loading, setLoading] = useState<'review' | 'interview' | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');

  const handleSaveDraft = async () => {
    if (savingDraft) return;
    setSavingDraft(true);
    setError('');
    setStatusMessage('Saving draft...');
    try {
      const saved = await saveResumeDraft(memory, resumeText);
      onUpdate(saved);
      setStatusMessage('Resume draft saved.');
    } catch (err) {
      setStatusMessage('');
      setError(getErrorMessage(err, 'Failed to save resume draft.'));
    } finally {
      setSavingDraft(false);
    }
  };

  const runAI = async (mode: 'resume-review' | 'mock-interview') => {
    if (loading !== null) return;
    const expectedGeneration = memory.generation;
    setLoading(mode === 'resume-review' ? 'review' : 'interview');
    setError('');
    setStatusMessage(mode === 'resume-review' ? 'Reviewing resume...' : 'Generating mock interview...');
    try {
      if (mode === 'resume-review') {
        const res = await requestResumeReview(resumeText, expectedGeneration);
        setReview(res);
        setStatusMessage('Resume feedback ready.');
      } else {
        const res = await requestMockInterview(resumeText, expectedGeneration);
        setQuestions(res.questions || []);
        setStatusMessage('Mock interview questions ready.');
      }
    } catch (err) {
      setStatusMessage('');
      setError(getErrorMessage(err, 'Failed to run profile AI.'));
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold leading-tight tracking-tight text-slate-900 dark:text-white sm:text-3xl">Professional Identity</h1>
        <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
          Grounded resume review and mock interview prep based strictly on your actual skills and projects.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <label htmlFor="profile-resume-draft" className="block text-sm font-semibold text-slate-900 dark:text-white">
          Resume / Profile Draft
        </label>
        <textarea
          id="profile-resume-draft"
          value={resumeText}
          onChange={(e) => setResumeText(e.target.value)}
          rows={6}
          placeholder="Paste your resume text, project bullets, or LinkedIn summary here..."
          className="mt-2 w-full field"
        />
        {statusMessage && (
          <p role="status" aria-live="polite" className="mt-2 text-xs font-medium text-teal-700 dark:text-teal-300">
            {statusMessage}
          </p>
        )}
        {error && (
          <p role="alert" aria-live="assertive" className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleSaveDraft}
            disabled={savingDraft}
            className="rounded-full bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 dark:bg-slate-700"
          >
            {savingDraft ? 'Saving...' : 'Save Draft'}
          </button>
          <button
            type="button"
            onClick={() => runAI('resume-review')}
            disabled={loading !== null}
            className="inline-flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {loading === 'review' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            Review Resume
          </button>
          <button
            type="button"
            onClick={() => runAI('mock-interview')}
            disabled={loading !== null}
            className="inline-flex items-center gap-2 rounded-full border border-indigo-600 px-4 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-60 dark:text-indigo-400 dark:hover:bg-indigo-950/30"
          >
            {loading === 'interview' ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
            Generate Mock Interview
          </button>
        </div>
      </div>

      {review && (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">Resume Feedback</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">{review.summary}</p>
          <div>
            <h3 className="text-xs font-semibold text-teal-700 dark:text-teal-300">Strengths</h3>
            <ul className="mt-1 list-disc pl-4 text-sm text-slate-600 dark:text-slate-400">
              {review.strengths.map((s, i) => <li key={i}>{s}</li>)}
            </ul>
          </div>
          <div>
            <h3 className="text-xs font-semibold text-amber-700 dark:text-amber-300">Improvements</h3>
            <ul className="mt-1 list-disc pl-4 text-sm text-slate-600 dark:text-slate-400">
              {review.improvements.map((s, i) => <li key={i}>{s}</li>)}
            </ul>
          </div>
        </div>
      )}

      {questions.length > 0 && (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">Mock Interview Questions</h2>
          {questions.map((q, i) => (
            <div key={i} className="rounded-lg border border-slate-100 p-3 dark:border-slate-800">
              <div className="text-xs font-semibold text-indigo-700">{q.focusArea}</div>
              <div className="mt-1 text-sm font-medium text-slate-900 dark:text-white">{q.question}</div>
              <div className="mt-1 text-xs text-slate-500">What good looks like: {q.whatGoodLooksLike}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
