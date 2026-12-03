import React, { useState } from 'react';
import { BookOpen, CheckCircle2, Circle, ExternalLink, Loader2, Sparkles } from 'lucide-react';
import { StudentMemory } from '../shared/types';
import { apiFetch, saveMemory } from '../lib/api';

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export const LearningPage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [quizSkill, setQuizSkill] = useState('');
  const [quiz, setQuiz] = useState<{ question: string; options: string[]; answerIndex: number; explanation: string }[]>([]);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});
  const [loadingQuiz, setLoadingQuiz] = useState(false);

  const missingSkills = memory.targetSkills.filter(
    (ts) => !memory.profile.currentSkills.some((cs) => cs.toLowerCase() === ts.toLowerCase())
  );

  const toggleTask = async (id: string) => {
    const updated = {
      ...memory,
      learningTasks: memory.learningTasks.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t)),
    };
    onUpdate(updated);
    await saveMemory({ learningTasks: updated.learningTasks });
  };

  const generateQuiz = async (skill: string) => {
    setQuizSkill(skill);
    setLoadingQuiz(true);
    setSelectedAnswers({});
    try {
      const res = await apiFetch<{ questions: typeof quiz }>('/api/learning/quiz', {
        method: 'POST',
        body: JSON.stringify({ skill }),
      });
      setQuiz(res.questions || []);
    } finally {
      setLoadingQuiz(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Learn & Upskill</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Skill-gap analysis and curated tasks aligned to your target career.
        </p>
      </div>

      {/* Skill Gap */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Skill-Gap Analysis</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {missingSkills.length === 0 ? (
            <span className="text-sm text-slate-500">Select a career in Discover to compute skill gaps.</span>
          ) : (
            missingSkills.map((s) => (
              <button
                key={s}
                onClick={() => generateQuiz(s)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300"
              >
                <Sparkles className="h-3 w-3" /> {s} (Practice Quiz)
              </button>
            ))
          )}
        </div>
      </div>

      {/* Learning Tasks */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Actionable Learning Tasks</h2>
        {memory.learningTasks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">
            <BookOpen className="mx-auto mb-2 h-6 w-6 text-slate-400" />
            No learning tasks yet.
          </div>
        ) : (
          memory.learningTasks.map((t) => (
            <div key={t.id} className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-start gap-3">
                <button onClick={() => toggleTask(t.id)} className="mt-0.5">
                  {t.completed ? <CheckCircle2 className="h-5 w-5 text-teal-600" /> : <Circle className="h-5 w-5 text-slate-400" />}
                </button>
                <div>
                  <div className={`font-medium ${t.completed ? 'line-through text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                    {t.title}
                  </div>
                  <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
                    <span className="font-mono">{t.estimatedMinutes} min</span>
                    <span>Skill: {t.skill}</span>
                    {t.resourceUrl && (
                      <a
                        href={t.resourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                      >
                        {t.resourceTitle || 'Resource'} <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* AI Quiz */}
      {(loadingQuiz || quiz.length > 0) && (
        <div className="rounded-xl border border-indigo-200 bg-white p-5 dark:border-indigo-900/50 dark:bg-slate-900">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">AI Practice Quiz: {quizSkill}</h3>
          {loadingQuiz ? (
            <div className="mt-4 flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Generating questions...
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {quiz.map((q, qi) => (
                <div key={qi} className="space-y-2 border-b border-slate-100 pb-4 last:border-0 dark:border-slate-800">
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    {qi + 1}. {q.question}
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {q.options.map((opt, oi) => {
                      const picked = selectedAnswers[qi] === oi;
                      const isCorrect = oi === q.answerIndex;
                      return (
                        <button
                          key={oi}
                          onClick={() => setSelectedAnswers((prev) => ({ ...prev, [qi]: oi }))}
                          className={`rounded-lg border px-3 py-2 text-left text-xs ${
                            picked
                              ? isCorrect
                                ? 'border-teal-600 bg-teal-50 text-teal-900 dark:bg-teal-950/40 dark:text-teal-200'
                                : 'border-red-500 bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200'
                              : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                  {selectedAnswers[qi] !== undefined && (
                    <p className="text-xs text-slate-600 dark:text-slate-400">{q.explanation}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
