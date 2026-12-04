import { z } from 'zod';
import { SafeHttpUrlSchema } from '../../src/shared/types.js';
import { GeneratedWeeklyPlanItemSchema } from './adaptivePlan.js';

export const CareerRecommendationItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  suitability: z.string().min(1),
  matchingInterests: z.array(z.string()).max(15),
  requiredQualifications: z.array(z.string()).max(15),
  essentialSkills: z.array(z.string()).max(20),
  challenges: z.array(z.string()).max(15),
  firstSteps: z.array(z.string()).max(15),
  alternativePaths: z.array(z.string()).max(15),
});

export const DiscoverResponseSchema = z.object({
  recommendations: z.array(CareerRecommendationItemSchema).min(1).max(6),
});

export const SelectCareerResponseSchema = z.object({
  roadmap: z
    .array(
      z.object({
        id: z.string().min(1),
        title: z.string().min(1),
        horizon: z.enum(['Short-Term', 'Medium-Term', 'Long-Term']),
        description: z.string().min(1),
        prerequisites: z.array(z.string()).max(15),
        skillsGained: z.array(z.string()).max(15),
        completed: z.literal(false).default(false),
      })
    )
    .min(1)
    .max(15),
  targetSkills: z.array(z.string().min(1)).min(1).max(20),
  learningTasks: z
    .array(
      z.object({
        id: z.string().min(1),
        title: z.string().min(1),
        skill: z.string().min(1),
        estimatedMinutes: z.number().int().min(5).max(600),
        resourceTitle: z.string().min(1),
        resourceUrl: SafeHttpUrlSchema,
        completed: z.literal(false).default(false),
      })
    )
    .min(1)
    .max(15),
  projects: z
    .array(
      z.object({
        id: z.string().min(1),
        title: z.string().min(1),
        difficulty: z.enum(['Beginner', 'Intermediate', 'Advanced']),
        techStack: z.array(z.string()).min(1).max(15),
        objectives: z.array(z.string()).min(1).max(15),
        milestones: z
          .array(
            z.object({
              id: z.string().min(1),
              title: z.string().min(1),
              done: z.literal(false).default(false),
            })
          )
          .max(15),
        estimatedHours: z.number().min(1).max(500),
        status: z.literal('Suggested').default('Suggested'),
      })
    )
    .min(1)
    .max(10),
  weeklyPlan: z.array(GeneratedWeeklyPlanItemSchema).min(1).max(7),
});

export const LearningQuizResponseSchema = z.object({
  questions: z
    .array(
      z
        .object({
          question: z.string().min(1),
          options: z.array(z.string().min(1)).min(2).max(6),
          answerIndex: z.number().int().min(0),
          explanation: z.string().min(1),
        })
        .refine((q) => q.answerIndex < q.options.length, {
          message: 'answerIndex must be within options bounds',
        })
    )
    .length(3),
});

export const OpportunityAnalyzeResponseSchema = z.object({
  title: z.string().min(1),
  category: z.enum(['Hackathon', 'Fellowship', 'Scholarship', 'Workshop', 'Competition', 'Internship']),
  organizer: z.string().min(1),
  deadline: z.string().min(1),
  eligibility: z.string().min(1),
  relevanceReason: z.string().min(1),
});

export const ResumeReviewResponseSchema = z.object({
  summary: z.string().min(1),
  strengths: z.array(z.string().min(1)).max(15),
  improvements: z.array(z.string().min(1)).max(15),
  improvedBullets: z.array(z.string().min(1)).max(15),
});

export const MockInterviewResponseSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(1),
        focusArea: z.string().min(1),
        whatGoodLooksLike: z.string().min(1),
      })
    )
    .length(4),
});

export const JobAnalyzeResponseSchema = z.object({
  matchingSkills: z.array(z.string()).max(30),
  missingSkills: z.array(z.string()).max(30),
  prepSteps: z.array(z.string().min(1)).min(1).max(15),
});

const SupervisorProposalSchema = z.object({
  dailyMinutes: z.number().int().min(10).max(600).nullable().optional(),
  weeklyPlan: z.array(GeneratedWeeklyPlanItemSchema).max(7).nullable().optional(),
  roadmapAdjustmentNote: z.string().nullable().optional(),
});
const SupervisorDetectedSchema = z.object({
  studyMinutesPerDay: z.number().int().min(10).max(600).nullable().optional(),
}).nullable().optional();

// Keep the legacy provider shape readable while the model migrates to the
// advisory-commentary contract; neither shape contains a server outcome.
export const SupervisorResponseSchema = z.preprocess((input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !('commentary' in input)) return input;
  const value = input as Record<string, unknown>;
  return {
    reply: value.commentary,
    proposedChanges: 'proposal' in value ? value.proposal : '__missing_proposal__',
    detected: value.detected,
    routedRole: value.routedRole ?? 'CareerOS',
    nextBestAction: value.nextBestAction ?? 'Review your next career step.',
  };
}, z.object({
    reply: z.string().min(1).max(4000),
    routedRole: z.string().min(1).max(100),
    nextBestAction: z.string().min(1).max(500),
    detected: SupervisorDetectedSchema,
    proposedChanges: SupervisorProposalSchema.nullable().optional(),
  }));

export const ALLOWLISTED_SCHEMA_FIELDS = [
  'root',
  // DiscoverResponseSchema
  'recommendations',
  'recommendations[].id',
  'recommendations[].title',
  'recommendations[].suitability',
  'recommendations[].matchingInterests',
  'recommendations[].matchingInterests[]',
  'recommendations[].requiredQualifications',
  'recommendations[].requiredQualifications[]',
  'recommendations[].essentialSkills',
  'recommendations[].essentialSkills[]',
  'recommendations[].challenges',
  'recommendations[].challenges[]',
  'recommendations[].firstSteps',
  'recommendations[].firstSteps[]',
  'recommendations[].alternativePaths',
  'recommendations[].alternativePaths[]',
  // SelectCareerResponseSchema
  'roadmap',
  'roadmap[].id',
  'roadmap[].title',
  'roadmap[].horizon',
  'roadmap[].description',
  'roadmap[].prerequisites',
  'roadmap[].prerequisites[]',
  'roadmap[].skillsGained',
  'roadmap[].skillsGained[]',
  'roadmap[].completed',
  'targetSkills',
  'targetSkills[]',
  'learningTasks',
  'learningTasks[].id',
  'learningTasks[].title',
  'learningTasks[].skill',
  'learningTasks[].estimatedMinutes',
  'learningTasks[].resourceTitle',
  'learningTasks[].resourceUrl',
  'learningTasks[].completed',
  'projects',
  'projects[].id',
  'projects[].title',
  'projects[].difficulty',
  'projects[].techStack',
  'projects[].techStack[]',
  'projects[].objectives',
  'projects[].objectives[]',
  'projects[].milestones',
  'projects[].milestones[].id',
  'projects[].milestones[].title',
  'projects[].milestones[].done',
  'projects[].estimatedHours',
  'projects[].status',
  'weeklyPlan',
  'weeklyPlan[].id',
  'weeklyPlan[].day',
  'weeklyPlan[].focus',
  'weeklyPlan[].minutes',
  'weeklyPlan[].module',
  'weeklyPlan[].completed',
  // LearningQuizResponseSchema & MockInterviewResponseSchema
  'questions',
  'questions[].question',
  'questions[].options',
  'questions[].options[]',
  'questions[].answerIndex',
  'questions[].explanation',
  'questions[].focusArea',
  'questions[].whatGoodLooksLike',
  // OpportunityAnalyzeResponseSchema
  'title',
  'category',
  'organizer',
  'deadline',
  'eligibility',
  'relevanceReason',
  // ResumeReviewResponseSchema
  'summary',
  'strengths',
  'strengths[]',
  'improvements',
  'improvements[]',
  'improvedBullets',
  'improvedBullets[]',
  // JobAnalyzeResponseSchema
  'matchingSkills',
  'matchingSkills[]',
  'missingSkills',
  'missingSkills[]',
  'prepSteps',
  'prepSteps[]',
  // SupervisorResponseSchema
  'reply',
  'routedRole',
  'nextBestAction',
  'proposedChanges',
  'proposedChanges.dailyMinutes',
  'proposedChanges.weeklyPlan',
  'proposedChanges.weeklyPlan[].id',
  'proposedChanges.weeklyPlan[].day',
  'proposedChanges.weeklyPlan[].focus',
  'proposedChanges.weeklyPlan[].minutes',
  'proposedChanges.weeklyPlan[].module',
  'proposedChanges.weeklyPlan[].completed',
  'proposedChanges.roadmapAdjustmentNote',
] as const;

const ALLOWLISTED_SCHEMA_FIELD_SET = new Set<string>(ALLOWLISTED_SCHEMA_FIELDS);

const SAFE_EXPECTED_TYPES = new Set<string>([
  'string',
  'number',
  'integer',
  'boolean',
  'array',
  'object',
  'null',
]);

export const SAFE_ZOD_ISSUE_CODES = new Set<string>([
  'invalid_type',
  'too_big',
  'too_small',
  'invalid_format',
  'not_multiple_of',
  'unrecognized_keys',
  'invalid_union',
  'invalid_key',
  'invalid_element',
  'invalid_value',
  'custom',
  'invalid_literal',
  'invalid_enum_value',
  'invalid_string',
  'invalid_arguments',
  'invalid_return_type',
  'invalid_date',
  'invalid_intersection_types',
  'not_finite',
  'unknown_issue',
]);

export interface SanitizedSchemaIssue {
  field: string;
  code: string;
  expected?: string;
  min?: number;
  max?: number;
}

export function normalizeSchemaFieldPath(path: readonly PropertyKey[] | undefined): string {
  if (!Array.isArray(path) || path.length === 0) return 'root';
  const parts: string[] = [];
  for (const seg of path) {
    if (typeof seg === 'symbol') return 'unknown_field';
    if (typeof seg === 'number' || (typeof seg === 'string' && /^\d+$/.test(seg))) {
      if (parts.length === 0) return 'unknown_field';
      parts[parts.length - 1] = `${parts[parts.length - 1]}[]`;
    } else {
      parts.push(String(seg));
    }
  }
  const normalized = parts.join('.');
  return ALLOWLISTED_SCHEMA_FIELD_SET.has(normalized) ? normalized : 'unknown_field';
}

export function sanitizeSchemaIssues(
  issues: readonly {
    code?: unknown;
    path?: readonly PropertyKey[];
    expected?: unknown;
    minimum?: unknown;
    maximum?: unknown;
  }[] | undefined,
  maxIssues = 10
): SanitizedSchemaIssue[] {
  if (!Array.isArray(issues) || issues.length === 0) return [];
  const sanitized: SanitizedSchemaIssue[] = [];
  for (const issue of issues) {
    if (sanitized.length >= maxIssues) break;
    const rawCode = typeof issue?.code === 'string' ? issue.code : '';
    const code = SAFE_ZOD_ISSUE_CODES.has(rawCode) ? rawCode : 'unknown_issue';
    const field = normalizeSchemaFieldPath(issue?.path);
    const entry: SanitizedSchemaIssue = { field, code };
    if (typeof issue?.expected === 'string' && SAFE_EXPECTED_TYPES.has(issue.expected)) {
      entry.expected = issue.expected;
    }
    if (typeof issue?.minimum === 'number' && Number.isFinite(issue.minimum)) {
      entry.min = issue.minimum;
    }
    if (typeof issue?.maximum === 'number' && Number.isFinite(issue.maximum)) {
      entry.max = issue.maximum;
    }
    sanitized.push(entry);
  }
  return sanitized;
}
