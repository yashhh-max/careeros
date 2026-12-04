import { z } from 'zod';
import {
  LEGACY_SESSION_GENERATION,
  SafeHttpUrlSchema,
  StudentMemory,
  StudentProfilePatchSchema,
} from '../../src/shared/types.js';
import { CareerRecommendationItemSchema } from './aiContracts.js';
import { SavedWeeklyPlanItemSchema, validateWeeklyPlanState } from './adaptivePlan.js';

export { SafeHttpUrlSchema };

export const RoadmapMilestoneSchema = z.object({
  id: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(300),
  horizon: z.enum(['Short-Term', 'Medium-Term', 'Long-Term']),
  description: z.string().max(2000),
  prerequisites: z.array(z.string().max(200)).max(20),
  skillsGained: z.array(z.string().max(120)).max(20),
  completed: z.boolean(),
});

export const LearningTaskSchema = z.object({
  id: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(300),
  skill: z.string().trim().min(1).max(120),
  estimatedMinutes: z.number().int().min(1).max(600),
  resourceTitle: z.string().max(300),
  resourceUrl: SafeHttpUrlSchema,
  completed: z.boolean(),
});

export const ProjectItemSchema = z.object({
  id: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(300),
  difficulty: z.enum(['Beginner', 'Intermediate', 'Advanced']),
  techStack: z.array(z.string().max(120)).max(20),
  objectives: z.array(z.string().max(500)).max(20),
  milestones: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(128),
        title: z.string().trim().min(1).max(300),
        done: z.boolean(),
      })
    )
    .max(20),
  estimatedHours: z.number().min(0).max(1000),
  status: z.enum(['Suggested', 'In Progress', 'Completed']),
  githubUrl: SafeHttpUrlSchema.optional(),
});

export const OpportunityItemSchema = z.object({
  id: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(300),
  category: z.enum(['Hackathon', 'Fellowship', 'Scholarship', 'Workshop', 'Competition', 'Internship']),
  organizer: z.string().max(300),
  deadline: z.string().max(200),
  eligibility: z.string().max(500),
  relevanceReason: z.string().max(1000),
  sourceUrl: SafeHttpUrlSchema,
  verifiedStatus: z.enum(['Curated Verified Source', 'User-Submitted Analysis']),
  bookmarked: z.boolean(),
});

export const JobApplicationSchema = z.object({
  id: z.string().trim().min(1).max(128),
  role: z.string().trim().min(1).max(300),
  company: z.string().max(300),
  url: SafeHttpUrlSchema.optional(),
  matchingSkills: z.array(z.string().max(120)).max(50),
  missingSkills: z.array(z.string().max(120)).max(50),
  prepSteps: z.array(z.string().max(500)).max(30),
  status: z.enum(['Saved', 'Preparing', 'Applied', 'Interview', 'Offer', 'Rejected']),
  updatedAt: z.string().max(100),
});

export const InteractionSchema = z.object({
  role: z.enum(['user', 'supervisor']),
  text: z.string().max(4000),
  timestamp: z.string().max(100),
});

export const MemoryPatchSchema = z
  .object({
    expectedRevision: z.number().int().min(0),
    expectedGeneration: z.string().optional(),
    profile: StudentProfilePatchSchema.optional(),
    recommendations: z.array(CareerRecommendationItemSchema).max(50).optional(),
    roadmap: z.array(RoadmapMilestoneSchema).max(100).optional(),
    targetSkills: z.array(z.string().max(120)).max(100).optional(),
    learningTasks: z.array(LearningTaskSchema).max(100).optional(),
    projects: z.array(ProjectItemSchema).max(100).optional(),
    opportunities: z.array(OpportunityItemSchema).max(100).optional(),
    applications: z.array(JobApplicationSchema).max(100).optional(),
    weeklyPlan: z.array(SavedWeeklyPlanItemSchema).max(30).optional(),
    resumeDraft: z.string().max(20000).optional(),
    recentInteractions: z.array(InteractionSchema).max(50).optional(),
  })
  .strict();

export type MemoryPatch = z.infer<typeof MemoryPatchSchema>;

export function hasUniqueIds(items: { id: string }[]): boolean {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
  }
  return true;
}

export function mergePreservingCompleted<T extends { id: string }>(
  currentItems: T[],
  incomingItems: T[],
  isCompleted: (item: T) => boolean
): T[] {
  const incomingIds = new Set(incomingItems.map((item) => item.id));
  const omittedCompleted = currentItems.filter((item) => isCompleted(item) && !incomingIds.has(item.id));
  return [...omittedCompleted, ...incomingItems];
}

export type MemoryPatchResult =
  | { ok: true; updated: StudentMemory }
  | { ok: false; status: 400 | 409; body: Record<string, unknown> };

export function applyMemoryPatch(current: StudentMemory, patch: MemoryPatch): MemoryPatchResult {
  const { expectedRevision, expectedGeneration, profile, ...rest } = patch;
  const normalizedExpectedGeneration = expectedGeneration ?? LEGACY_SESSION_GENERATION;
  const normalizedCurrentGeneration = current.generation ?? LEGACY_SESSION_GENERATION;
  if (expectedRevision !== current.revision || normalizedExpectedGeneration !== normalizedCurrentGeneration) {
    return {
      ok: false,
      status: 409,
      body: {
        error: 'REVISION_CONFLICT',
        message: 'Student memory was updated elsewhere. Refresh and retry.',
        currentRevision: current.revision,
      },
    };
  }

  if (rest.roadmap && !hasUniqueIds(rest.roadmap)) {
    return { ok: false, status: 400, body: { error: 'Duplicate roadmap item ids are not allowed.' } };
  }
  if (rest.learningTasks && !hasUniqueIds(rest.learningTasks)) {
    return { ok: false, status: 400, body: { error: 'Duplicate learning task ids are not allowed.' } };
  }
  if (rest.projects && !hasUniqueIds(rest.projects)) {
    return { ok: false, status: 400, body: { error: 'Duplicate project ids are not allowed.' } };
  }
  if (rest.weeklyPlan && !hasUniqueIds(rest.weeklyPlan)) {
    return { ok: false, status: 400, body: { error: 'Duplicate weeklyPlan ids are not allowed.' } };
  }

  const nextRoadmap = rest.roadmap
    ? mergePreservingCompleted(current.roadmap, rest.roadmap, (m) => m.completed)
    : current.roadmap;
  const nextTasks = rest.learningTasks
    ? mergePreservingCompleted(current.learningTasks, rest.learningTasks, (t) => t.completed)
    : current.learningTasks;
  const nextProjects = rest.projects
    ? mergePreservingCompleted(current.projects, rest.projects, (p) => p.status === 'Completed')
    : current.projects;
  const nextWeeklyPlan = rest.weeklyPlan
    ? mergePreservingCompleted(current.weeklyPlan, rest.weeklyPlan, (w) => w.completed)
    : current.weeklyPlan;

  const updated: StudentMemory = {
    ...current,
    ...rest,
    roadmap: nextRoadmap,
    learningTasks: nextTasks,
    projects: nextProjects,
    weeklyPlan: nextWeeklyPlan,
    ...(profile ? { profile: { ...current.profile, ...profile } } : {}),
    sessionId: current.sessionId,
  };

  if (rest.weeklyPlan !== undefined || profile?.dailyMinutes !== undefined) {
    const check = validateWeeklyPlanState(updated.weeklyPlan, updated.profile.dailyMinutes);
    if (!check.valid) {
      return {
        ok: false,
        status: 400,
        body: { error: check.reason || 'Schedule violates daily time budget.' },
      };
    }
  }

  return { ok: true, updated };
}
