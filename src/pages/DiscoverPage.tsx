import React, { useState } from 'react';
import { Check, Compass, Loader2, Sparkles } from 'lucide-react';
import { EducationStage, StudentMemory } from '../shared/types';
import { apiFetch, getErrorMessage } from '../lib/api';

const STAGES: EducationStage[] = [
  'Class 10',
  'Class 12 / Intermediate',
  'UG 1st Year',
  'UG 2nd Year',
  'UG 3rd Year',
  'UG Final Year',
  'Graduate / Early-Career',
];

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
  onGoRoadmap: () => void;
}

export const DiscoverPage: React.FC<Props> = ({ memory, onUpdate, onGoRoadmap }) => {
  const [name, setName] = useState(memory.profile.name);
  const [stage, setStage] = useState<EducationStage>(memory.profile.stage);
  const [interests, setInterests] = useState(memory.profile.interests.join(', '));
  const [strengths, setStrengths] = useState(memory.profile.strengths.join(', '));
  const [skills, setSkills] = useState(memory.profile.currentSkills.join(', '));
  const [aspirations, setAspirations] = useState(memory.profile.aspirations);
  const [dailyMinutes, setDailyMinutes] = useState(memory.profile.dailyMinutes);
  const [loading, setLoading] = useState(false);
  const [selecting, setSelecting] = useState<string | null>(null);
  const [error, setError] = useState('');

  const handleDiscover = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const split = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
      const res = await apiFetch<{ memory: StudentMemory }>(
        '/api/discover',
        {
          method: 'POST',
          body: JSON.stringify({
            name,
            stage,
            interests: split(interests),
            strengths: split(strengths),
            currentSkills: split(skills),
            aspirations,
            dailyMinutes: Number(dailyMinutes) || 60,
          }),
        },
        memory.generation
      );
      onUpdate(res.memory);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to generate recommendations'));
    } finally {
      setLoading(false);
    }
  };

  const handleSelectCareer = async (careerTitle: string) => {
    setSelecting(careerTitle);
    setError('');
    try {
      const res = await apiFetch<{ memory: StudentMemory }>(
        '/api/select-career',
        {
          method: 'POST',
          body: JSON.stringify({ careerTitle }),
        },
        memory.generation
      );
      onUpdate(res.memory);
      onGoRoadmap();
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to generate roadmap'));
    } finally {
      setSelecting(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Career Discovery</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Tell CareerOS where you are today. AI recommendations are guidance—not rigid aptitude labels.
        </p>
      </div>

      <form onSubmit={handleDiscover} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-2">
        <div>
          <label htmlFor="discover-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Your Name</label>
          <input
            id="discover-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
            placeholder="e.g. Aarav"
          />
        </div>
        <div>
          <label htmlFor="discover-stage" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Education Stage</label>
          <select
            id="discover-stage"
            value={stage}
            onChange={(e) => setStage(e.target.value as EducationStage)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            {STAGES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="discover-interests" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Interests (comma-separated)</label>
          <input
            id="discover-interests"
            value={interests}
            onChange={(e) => setInterests(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
            placeholder="AI, Web Apps, Design, Data"
          />
        </div>
        <div>
          <label htmlFor="discover-strengths" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Strengths (comma-separated)</label>
          <input
            id="discover-strengths"
            value={strengths}
            onChange={(e) => setStrengths(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
            placeholder="Problem solving, Writing, Math"
          />
        </div>
        <div>
          <label htmlFor="discover-skills" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Current Skills (comma-separated)</label>
          <input
            id="discover-skills"
            value={skills}
            onChange={(e) => setSkills(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
            placeholder="Python, HTML/CSS, React"
          />
        </div>
        <div>
          <label htmlFor="discover-daily-minutes" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Daily Learning Time (minutes)</label>
          <input
            id="discover-daily-minutes"
            type="number"
            min={15}
            max={480}
            value={dailyMinutes}
            onChange={(e) => setDailyMinutes(Number(e.target.value))}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
          />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="discover-aspirations" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Career Aspirations / Goals</label>
          <input
            id="discover-aspirations"
            value={aspirations}
            onChange={(e) => setAspirations(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
            placeholder="Build impactful AI products or land a summer software internship"
          />
        </div>
        <div className="sm:col-span-2 flex items-center justify-between">
          {error && <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="ml-auto inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {loading ? 'Analyzing Profile...' : 'Generate Career Recommendations'}
          </button>
        </div>
      </form>

      {memory.recommendations.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-3">
          {memory.recommendations.map((rec) => {
            const isSelected = memory.profile.selectedCareer === rec.title;
            return (
              <div
                key={rec.id}
                className={`flex flex-col justify-between rounded-xl border p-5 ${
                  isSelected
                    ? 'border-indigo-600 bg-indigo-50/40 dark:border-indigo-500 dark:bg-indigo-950/20'
                    : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">{rec.title}</h3>
                    <Compass className="h-5 w-5 shrink-0 text-indigo-600" />
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300">{rec.suitability}</p>
                  <div>
                    <div className="text-xs font-semibold uppercase text-slate-600 dark:text-slate-400">Essential Skills</div>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {rec.essentialSkills.map((s) => (
                        <span key={s} className="rounded bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold uppercase text-slate-600 dark:text-slate-400">First Steps</div>
                    <ul className="mt-1 list-disc pl-4 text-xs text-slate-600 dark:text-slate-400">
                      {rec.firstSteps.slice(0, 3).map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ul>
                  </div>
                </div>
                <button
                  onClick={() => handleSelectCareer(rec.title)}
                  disabled={selecting !== null}
                  className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-indigo-600 dark:hover:bg-indigo-700"
                >
                  {selecting === rec.title ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : isSelected ? (
                    <Check className="h-4 w-4" />
                  ) : null}
                  {selecting === rec.title ? 'Building Roadmap...' : isSelected ? 'Selected (Regenerate)' : 'Select Career & Build Roadmap'}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
