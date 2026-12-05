import type { StudentMemory } from '../../src/shared/types.js';
import { validateAdaptiveSchedule } from './adaptivePlan.js';
import type { generateRoadmapAndPlan } from './supervisor.js';

/**
 * Merges a freshly generated career plan into existing memory while preserving
 * every completed item. Returns `ok: false` when the new pending schedule would
 * exceed the daily budget.
 */
export function mergeSelectCareerPlan(
  latest: StudentMemory,
  careerTitle: string,
  plan: Awaited<ReturnType<typeof generateRoadmapAndPlan>>
): { ok: true; updated: StudentMemory } | { ok: false } {
  const completedWeekly = latest.weeklyPlan.filter((w) => w.completed);
  const completedWeeklyIds = new Set(completedWeekly.map((w) => w.id));
  const newPendingWeekly = plan.weeklyPlan.filter((w) => !w.completed);
  const scheduleCheck = validateAdaptiveSchedule(
    newPendingWeekly,
    latest.profile.dailyMinutes,
    completedWeeklyIds
  );
  if (!scheduleCheck.valid) {
    return { ok: false };
  }

  const completedRoadmap = latest.roadmap.filter((m) => m.completed);
  const completedRoadmapIds = new Set(completedRoadmap.map((m) => m.id));
  const completedTasks = latest.learningTasks.filter((t) => t.completed);
  const completedTaskIds = new Set(completedTasks.map((t) => t.id));
  const completedProjects = latest.projects.filter((p) => p.status === 'Completed');
  const completedProjectIds = new Set(completedProjects.map((p) => p.id));

  return {
    ok: true,
    updated: {
      ...latest,
      profile: { ...latest.profile, selectedCareer: careerTitle },
      roadmap: [
        ...completedRoadmap,
        ...plan.roadmap.filter((m) => !m.completed && !completedRoadmapIds.has(m.id)),
      ],
      targetSkills: plan.targetSkills,
      learningTasks: [
        ...completedTasks,
        ...plan.learningTasks.filter((t) => !t.completed && !completedTaskIds.has(t.id)),
      ],
      projects: [
        ...completedProjects,
        ...plan.projects.filter((p) => p.status !== 'Completed' && !completedProjectIds.has(p.id)),
      ],
      weeklyPlan: [...completedWeekly, ...newPendingWeekly],
    },
  };
}
