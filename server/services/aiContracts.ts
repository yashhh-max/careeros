import { z } from 'zod';

const SafeHttpUrl = z
  .string()
  .trim()
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const u = new URL(val);
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch {
        return false;
      }
    },
    { message: 'URL must use http or https protocol' }
  );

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
        resourceUrl: SafeHttpUrl,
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
  weeklyPlan: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        day: z.string().trim().min(1),
        focus: z.string().trim().min(1),
        minutes: z.number().int().min(1).max(600),
        module: z.enum(['Learning', 'Projects', 'Roadmap', 'Applications']),
        completed: z.literal(false).default(false),
      })
    )
    .min(1)
    .max(7),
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

export const SupervisorResponseSchema = z.object({
  reply: z.string().min(1),
  routedRole: z.string().min(1),
  nextBestAction: z.string().min(1),
  proposedChanges: z
    .object({
      dailyMinutes: z.number().int().min(10).max(600).nullable().optional(),
      weeklyPlan: z
        .array(
          z.object({
            id: z.string().trim().min(1),
            day: z.string().trim().min(1),
            focus: z.string().trim().min(1),
            minutes: z.number().int().min(1).max(600),
            module: z.enum(['Learning', 'Projects', 'Roadmap', 'Applications']),
            completed: z.literal(false).default(false),
          })
        )
        .max(7)
        .nullable()
        .optional(),
      roadmapAdjustmentNote: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});
