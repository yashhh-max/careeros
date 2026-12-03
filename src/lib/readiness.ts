import { StudentMemory } from '../shared/types';

export interface ReadinessBreakdown {
  total: number;
  roadmapScore: number;
  learningScore: number;
  projectScore: number;
  profileScore: number;
  applicationScore: number;
}

export function calculateReadiness(memory: StudentMemory): ReadinessBreakdown {
  const roadmapDone = memory.roadmap.filter((m) => m.completed).length;
  const roadmapScore = memory.roadmap.length ? Math.round((roadmapDone / memory.roadmap.length) * 25) : 0;

  const tasksDone = memory.learningTasks.filter((t) => t.completed).length;
  const learningScore = memory.learningTasks.length ? Math.round((tasksDone / memory.learningTasks.length) * 25) : 0;

  const projectsDone = memory.projects.filter((p) => p.status === 'Completed').length;
  const projectsInProg = memory.projects.filter((p) => p.status === 'In Progress').length;
  const projectScore = Math.min(25, projectsDone * 12 + projectsInProg * 5);

  const profileScore =
    (memory.profile.selectedCareer ? 5 : 0) +
    (memory.profile.currentSkills.length > 0 ? 5 : 0) +
    (memory.resumeDraft.trim().length > 40 ? 5 : 0);

  const applicationScore = Math.min(10, memory.applications.length * 5);

  return {
    total: Math.min(100, roadmapScore + learningScore + projectScore + profileScore + applicationScore),
    roadmapScore,
    learningScore,
    projectScore,
    profileScore,
    applicationScore,
  };
}
