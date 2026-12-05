import React from 'react';
import { ArrowRight, Bot, CheckCircle2, Clock, Compass, Sparkles, Target } from 'lucide-react';
import { StudentMemory } from '../shared/types';
import { calculateReadiness } from '../lib/readiness';
import { NavTab } from '../components/Sidebar';

interface Props {
  memory: StudentMemory;
  onNavigate: (tab: NavTab) => void;
}

const METRIC_CARD_CLASS =
  'group rounded-2xl border border-slate-200 bg-white p-6 transition duration-300 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-[0_18px_40px_-24px_rgba(0,0,0,0.25)] dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700';

export const OverviewPage: React.FC<Props> = ({ memory, onNavigate }) => {
  const readiness = calculateReadiness(memory);
  const completedMilestones = memory.roadmap.filter((m) => m.completed).length;
  const pendingTasks = memory.learningTasks.filter((t) => !t.completed);
  const activeProjects = memory.projects.filter((p) => p.status === 'In Progress');
  const bookmarkedOpps = memory.opportunities.filter((o) => o.bookmarked);

  const nextBestAction = !memory.profile.selectedCareer
    ? { label: 'Complete Career Discovery to set your target direction', tab: 'discover' as NavTab }
    : pendingTasks.length > 0
      ? { label: `Complete learning task: ${pendingTasks[0].title}`, tab: 'learning' as NavTab }
      : activeProjects.length === 0 && memory.projects.length > 0
        ? { label: `Start portfolio project: ${memory.projects[0].title}`, tab: 'projects' as NavTab }
        : { label: 'Ask AI Copilot for your next weekly sprint', tab: 'copilot' as NavTab };

  return (
    <div className="space-y-8">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-[28px] border border-slate-200/80 bg-white px-6 py-10 dark:border-slate-800 dark:bg-slate-900 sm:px-10 sm:py-12">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-28 h-80 w-80 rounded-full bg-indigo-500/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 -left-16 h-72 w-72 rounded-full bg-teal-500/10 blur-3xl"
        />
        <div className="relative flex flex-col gap-10 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <p className="eyebrow">{memory.profile.stage}</p>
            <h1 className="mt-3 text-4xl font-semibold tracking-tight text-slate-900 dark:text-white sm:text-5xl sm:leading-[1.05]">
              Welcome back, {memory.profile.name || 'Student'}
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-400">
              {memory.profile.selectedCareer ? (
                <>
                  Building toward{' '}
                  <span className="font-medium text-slate-900 dark:text-white">{memory.profile.selectedCareer}</span>{' '}
                  with{' '}
                  <span className="font-medium text-slate-900 dark:text-white">{memory.profile.dailyMinutes} min/day</span>{' '}
                  of focused practice.
                </>
              ) : (
                'Start with Career Discovery to personalize your roadmap, skills, and opportunities.'
              )}
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                onClick={() => onNavigate('copilot')}
                className="inline-flex items-center gap-2 rounded-full bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-700 active:scale-[0.98]"
              >
                <Bot className="h-4 w-4" aria-hidden="true" />
                Open AI Copilot
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                onClick={() => onNavigate('discover')}
                className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-900 transition hover:bg-slate-50 active:scale-[0.98] dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800"
              >
                Explore careers
              </button>
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-center lg:pr-4">
            <div className="relative h-36 w-36">
              <svg viewBox="0 0 120 120" className="h-36 w-36 -rotate-90" aria-hidden="true">
                <circle
                  cx="60"
                  cy="60"
                  r="52"
                  fill="none"
                  strokeWidth="9"
                  className="stroke-slate-100 dark:stroke-slate-800"
                />
                <circle
                  cx="60"
                  cy="60"
                  r="52"
                  fill="none"
                  strokeWidth="9"
                  strokeLinecap="round"
                  strokeDasharray="326.7"
                  strokeDashoffset={326.7 - (326.7 * readiness.total) / 100}
                  className="stroke-indigo-600"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-3xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white">
                  {readiness.total}%
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                  Readiness
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Next Best Action */}
      <section className="flex flex-col justify-between gap-5 rounded-[28px] bg-slate-900 p-6 text-white dark:bg-white dark:text-slate-900 sm:flex-row sm:items-center sm:p-7">
        <div className="flex items-start gap-4">
          <div className="rounded-2xl bg-white/10 p-2.5 dark:bg-slate-900/5">
            <Sparkles className="h-5 w-5 text-indigo-300 dark:text-indigo-600" aria-hidden="true" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/50 dark:text-slate-500">
              Next best action
            </p>
            <p className="mt-1 text-base font-medium leading-snug">{nextBestAction.label}</p>
          </div>
        </div>
        <button
          onClick={() => onNavigate(nextBestAction.tab)}
          className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full bg-white px-5 py-2.5 text-sm font-medium text-slate-900 transition hover:bg-slate-100 active:scale-[0.98] dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-700 sm:self-auto"
        >
          Go now
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </section>

      {/* Key Metrics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className={METRIC_CARD_CLASS}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
              Career Readiness
            </span>
            <Target className="h-4 w-4 text-teal-600" aria-hidden="true" />
          </div>
          <div className="mt-4 text-3xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white">
            {readiness.total}%
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Roadmap {readiness.roadmapScore}/25 · Skills {readiness.learningScore}/25 · Projects{' '}
            {readiness.projectScore}/25
          </p>
        </div>

        <div className={METRIC_CARD_CLASS}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
              Roadmap Milestones
            </span>
            <CheckCircle2 className="h-4 w-4 text-indigo-600" aria-hidden="true" />
          </div>
          <div className="mt-4 text-3xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white">
            {completedMilestones}/{memory.roadmap.length}
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">Completed milestones</p>
        </div>

        <div className={METRIC_CARD_CLASS}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
              Active Projects
            </span>
            <Compass className="h-4 w-4 text-amber-500" aria-hidden="true" />
          </div>
          <div className="mt-4 text-3xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white">
            {activeProjects.length}
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {memory.projects.length} total in workspace
          </p>
        </div>

        <div className={METRIC_CARD_CLASS}>
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
              Saved & Applied
            </span>
            <Clock className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <div className="mt-4 text-3xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white">
            {bookmarkedOpps.length} / {memory.applications.length}
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">Bookmarked / tracked apps</p>
        </div>
      </div>

      {/* Weekly Plan & Today's Tasks */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-slate-900 dark:text-white">Weekly Action Plan</h2>
            <button
              onClick={() => onNavigate('copilot')}
              className="text-[13px] font-medium text-indigo-600 transition hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
            >
              Adapt plan
            </button>
          </div>
          {memory.weeklyPlan.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
              Select a career in Discover to generate your weekly plan.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {memory.weeklyPlan.slice(0, 5).map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-9 shrink-0 text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                      {item.day}
                    </span>
                    <span className="truncate text-slate-800 dark:text-slate-200">{item.focus}</span>
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-slate-500 dark:text-slate-400">{item.minutes}m</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-slate-900 dark:text-white">Pending Learning Tasks</h2>
            <button
              onClick={() => onNavigate('learning')}
              className="text-[13px] font-medium text-indigo-600 transition hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
            >
              View all
            </button>
          </div>
          {pendingTasks.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">No pending learning tasks yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {pendingTasks.slice(0, 5).map((task) => (
                <li key={task.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <span className="truncate text-slate-800 dark:text-slate-200">{task.title}</span>
                  <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {task.skill}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
