import React from 'react';
import { ArrowRight, Bot, CheckCircle2, Clock, Compass, Sparkles, Target } from 'lucide-react';
import { StudentMemory } from '../shared/types';
import { calculateReadiness } from '../lib/readiness';
import { NavTab } from '../components/Sidebar';

interface Props {
  memory: StudentMemory;
  onNavigate: (tab: NavTab) => void;
}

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
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            {memory.profile.stage}
          </p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
            Welcome back, {memory.profile.name || 'Student'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {memory.profile.selectedCareer ? (
              <>
                Target Career: <span className="font-semibold text-slate-900 dark:text-white">{memory.profile.selectedCareer}</span> ·{' '}
                <span className="font-mono">{memory.profile.dailyMinutes} min/day</span>
              </>
            ) : (
              'Start with Career Discovery to personalize your roadmap, skills, and opportunities.'
            )}
          </p>
        </div>
        <button
          onClick={() => onNavigate('copilot')}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
        >
          <Bot className="h-4 w-4" />
          Open AI Copilot
        </button>
      </div>

      {/* Next Best Action */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/30 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <Sparkles className="h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-400" />
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
              Next Best Action
            </div>
            <div className="text-sm font-medium text-slate-900 dark:text-white">{nextBestAction.label}</div>
          </div>
        </div>
        <button
          onClick={() => onNavigate(nextBestAction.tab)}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-700 hover:underline dark:text-indigo-300"
        >
          Go now <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {/* Key Metrics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Career Readiness</span>
            <Target className="h-4 w-4 text-teal-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900 dark:text-white">{readiness.total}%</div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Roadmap {readiness.roadmapScore}/25 · Skills {readiness.learningScore}/25 · Projects {readiness.projectScore}/25
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Roadmap Milestones</span>
            <CheckCircle2 className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900 dark:text-white">
            {completedMilestones}/{memory.roadmap.length}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Completed milestones</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Active Projects</span>
            <Compass className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900 dark:text-white">{activeProjects.length}</div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{memory.projects.length} total in workspace</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Saved Opportunities & Apps</span>
            <Clock className="h-4 w-4 text-slate-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900 dark:text-white">
            {bookmarkedOpps.length} / {memory.applications.length}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Bookmarked / Tracked apps</p>
        </div>
      </div>

      {/* Weekly Plan & Today's Tasks */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Weekly Action Plan</h2>
            <button onClick={() => onNavigate('copilot')} className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
              Adapt Plan
            </button>
          </div>
          {memory.weeklyPlan.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">Select a career in Discover to generate your weekly plan.</p>
          ) : (
            <ul className="mt-4 space-y-2.5">
              {memory.weeklyPlan.slice(0, 5).map((item) => (
                <li key={item.id} className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-sm dark:border-slate-800">
                  <div>
                    <span className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400">{item.day}</span>{' '}
                    <span className="text-slate-800 dark:text-slate-200">{item.focus}</span>
                  </div>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{item.minutes}m</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Pending Learning Tasks</h2>
            <button onClick={() => onNavigate('learning')} className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
              View All
            </button>
          </div>
          {pendingTasks.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">No pending learning tasks yet.</p>
          ) : (
            <ul className="mt-4 space-y-2.5">
              {pendingTasks.slice(0, 5).map((task) => (
                <li key={task.id} className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-sm dark:border-slate-800">
                  <span className="text-slate-800 dark:text-slate-200">{task.title}</span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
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
