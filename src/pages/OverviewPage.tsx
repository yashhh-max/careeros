import React from 'react';
import { ArrowRight } from 'lucide-react';
import { StudentMemory } from '../shared/types';
import { calculateReadiness } from '../lib/readiness';
import { NavTab } from '../components/Sidebar';

interface Props {
  memory: StudentMemory;
  onNavigate: (tab: NavTab) => void;
}

const PANEL_CLASS =
  'rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';

export const OverviewPage: React.FC<Props> = ({ memory, onNavigate }) => {
  const readiness = calculateReadiness(memory);
  const completedMilestones = memory.roadmap.filter((m) => m.completed).length;
  const pendingTasks = memory.learningTasks.filter((t) => !t.completed);
  const activeProjects = memory.projects.filter((p) => p.status === 'In Progress');
  const bookmarkedOpps = memory.opportunities.filter((o) => o.bookmarked);

  const nextBestAction = !memory.profile.selectedCareer
    ? {
        label: 'Discover the career direction that fits you',
        detail: 'Tell us about your interests, strengths, and available time. CareerOS will turn them into a practical starting plan.',
        action: 'Discover careers',
        tab: 'discover' as NavTab,
      }
    : pendingTasks.length > 0
      ? {
          label: pendingTasks[0].title,
          detail: `Continue your ${memory.profile.selectedCareer} plan with the next learning task.`,
          action: 'Continue learning',
          tab: 'learning' as NavTab,
        }
      : activeProjects.length === 0 && memory.projects.length > 0
        ? {
            label: `Start ${memory.projects[0].title}`,
            detail: 'Move one portfolio project into progress and turn your learning into evidence.',
            action: 'Open projects',
            tab: 'projects' as NavTab,
          }
        : {
            label: 'Plan your next weekly sprint',
            detail: `Ask Copilot to shape the next week around your ${memory.profile.dailyMinutes}-minute daily budget.`,
            action: 'Open Copilot',
            tab: 'copilot' as NavTab,
          };

  const readinessParts = [
    { label: 'Profile', value: readiness.profileScore, max: 15 },
    { label: 'Roadmap', value: readiness.roadmapScore, max: 25 },
    { label: 'Learning', value: readiness.learningScore, max: 25 },
    { label: 'Projects', value: readiness.projectScore, max: 25 },
    { label: 'Applications', value: readiness.applicationScore, max: 10 },
  ];

  const metrics = [
    { label: 'Milestones completed', value: completedMilestones, total: memory.roadmap.length },
    { label: 'Active projects', value: activeProjects.length, total: memory.projects.length },
    { label: 'Saved opportunities', value: bookmarkedOpps.length, total: memory.opportunities.length },
    { label: 'Applications tracked', value: memory.applications.length, total: null },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold leading-tight tracking-tight text-slate-900 dark:text-white sm:text-3xl">
            Overview
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            {memory.profile.selectedCareer
              ? `Your ${memory.profile.selectedCareer} plan, built around ${memory.profile.dailyMinutes} focused minutes a day.`
              : 'Your career plan, learning, and next steps in one place.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('profile')}
          className="self-start text-sm font-medium text-indigo-700 transition hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:text-indigo-400 dark:hover:text-indigo-300 dark:focus-visible:ring-offset-slate-950 sm:self-auto"
        >
          View profile
        </button>
      </header>

      <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(320px,1fr)]">
        <section className={`${PANEL_CLASS} flex flex-col p-6 sm:p-7`} aria-labelledby="next-step-heading">
          <div>
            <h2 id="next-step-heading" className="text-base font-semibold text-slate-900 dark:text-white">
              Next step
            </h2>
            <p className="mt-5 max-w-xl text-2xl font-semibold leading-tight tracking-tight text-slate-900 dark:text-white">
              {nextBestAction.label}
            </p>
            <p className="mt-3 max-w-lg text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              {nextBestAction.detail}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate(nextBestAction.tab)}
            className="mt-7 inline-flex w-fit items-center gap-2 rounded-full bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-700 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
          >
            {nextBestAction.action}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </section>

        <section className={`${PANEL_CLASS} p-6 sm:p-7`} aria-labelledby="readiness-heading">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="readiness-heading" className="text-base font-semibold text-slate-900 dark:text-white">
              Career readiness
            </h2>
            <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">100 points</span>
          </div>
          <div className="mt-4 space-y-3">
            {readinessParts.map((part) => (
              <div key={part.label} className="grid grid-cols-[88px_1fr_44px] items-center gap-3">
                <span className="text-xs text-slate-600 dark:text-slate-400">{part.label}</span>
                <svg viewBox="0 0 100 4" preserveAspectRatio="none" className="h-1.5 w-full" aria-hidden="true">
                  <rect width="100" height="4" rx="2" className="fill-slate-100 dark:fill-slate-800" />
                  <rect
                    width={(part.value / part.max) * 100}
                    height="4"
                    rx="2"
                    className="fill-indigo-600 dark:fill-indigo-400"
                  />
                </svg>
                <span className="text-right text-xs tabular-nums text-slate-600 dark:text-slate-400">
                  {part.value}<span className="text-slate-400 dark:text-slate-500">/{part.max}</span>
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <dl className={`${PANEL_CLASS} grid divide-y divide-slate-100 overflow-hidden sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-slate-800`}>
        {metrics.map((metric) => (
          <div key={metric.label} className="flex items-center justify-between gap-4 p-5 sm:block">
            <dt className="text-[13px] text-slate-600 dark:text-slate-400">{metric.label}</dt>
            <dd className="text-xl tabular-nums text-slate-900 dark:text-white sm:mt-2 sm:text-2xl">
              {metric.value}
              {metric.total !== null && metric.total > 0 && (
                <span className="ml-1 text-sm text-slate-500 dark:text-slate-400">of {metric.total}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className={`${PANEL_CLASS} p-6`} aria-labelledby="weekly-plan-heading">
          <div className="flex items-center justify-between gap-4">
            <h2 id="weekly-plan-heading" className="text-base font-semibold text-slate-900 dark:text-white">
              This week
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('copilot')}
              className="text-[13px] font-medium text-indigo-700 transition hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-indigo-400 dark:hover:text-indigo-300"
            >
              Adapt plan
            </button>
          </div>
          {memory.weeklyPlan.length === 0 ? (
            <p className="mt-5 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
              Your weekly sessions will appear after you choose a career.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {memory.weeklyPlan.slice(0, 4).map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-9 shrink-0 text-xs font-medium text-slate-500 dark:text-slate-400">
                      {item.day}
                    </span>
                    <span className="truncate text-slate-800 dark:text-slate-200">{item.focus}</span>
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                    {item.minutes} min
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={`${PANEL_CLASS} p-6`} aria-labelledby="learning-tasks-heading">
          <div className="flex items-center justify-between gap-4">
            <h2 id="learning-tasks-heading" className="text-base font-semibold text-slate-900 dark:text-white">
              Up next in learning
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('learning')}
              className="text-[13px] font-medium text-indigo-700 transition hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-indigo-400 dark:hover:text-indigo-300"
            >
              View all
            </button>
          </div>
          {pendingTasks.length === 0 ? (
            <p className="mt-5 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
              Learning tasks matched to your skill gaps will appear here.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {pendingTasks.slice(0, 4).map((task) => (
                <li key={task.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <span className="truncate text-slate-800 dark:text-slate-200">{task.title}</span>
                  <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {task.skill}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};
