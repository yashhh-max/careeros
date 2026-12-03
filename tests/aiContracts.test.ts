import { describe, it, expect } from 'vitest';
import {
  DiscoverResponseSchema,
  SelectCareerResponseSchema,
  LearningQuizResponseSchema,
  OpportunityAnalyzeResponseSchema,
  ResumeReviewResponseSchema,
  MockInterviewResponseSchema,
  JobAnalyzeResponseSchema,
  SupervisorResponseSchema,
} from '../server/services/aiContracts';

describe('AI Response Contracts (All 8 Modes)', () => {
  it('validates DiscoverResponseSchema and rejects empty recommendations', () => {
    expect(DiscoverResponseSchema.safeParse({ recommendations: [] }).success).toBe(false);
    expect(
      DiscoverResponseSchema.safeParse({
        recommendations: [
          {
            id: 'r1',
            title: 'AI Engineer',
            suitability: 'Good fit',
            matchingInterests: ['AI'],
            requiredQualifications: ['BTech'],
            essentialSkills: ['Python'],
            challenges: ['Math'],
            firstSteps: ['Build a project'],
            alternativePaths: ['Data Engineer'],
          },
        ],
      }).success
    ).toBe(true);
  });

  it('rejects unsafe javascript: URLs in SelectCareerResponseSchema', () => {
    const res = SelectCareerResponseSchema.safeParse({
      roadmap: [
        { id: 'm1', title: 'M1', horizon: 'Short-Term', description: 'Desc', prerequisites: [], skillsGained: ['JS'], completed: false },
      ],
      targetSkills: ['JS'],
      learningTasks: [
        { id: 't1', title: 'T1', skill: 'JS', estimatedMinutes: 30, resourceTitle: 'Bad', resourceUrl: 'javascript:alert(1)', completed: false },
      ],
      projects: [
        { id: 'p1', title: 'P1', difficulty: 'Beginner', techStack: ['JS'], objectives: ['Build'], milestones: [], estimatedHours: 10, status: 'Suggested' },
      ],
      weeklyPlan: [
        { id: 'w1', day: 'Mon', focus: 'JS', minutes: 30, module: 'Learning', completed: false },
      ],
    });
    expect(res.success).toBe(false);
  });

  it('enforces exactly 3 questions and valid answerIndex in LearningQuizResponseSchema', () => {
    const q = { question: 'Q?', options: ['A', 'B'], answerIndex: 0, explanation: 'Exp' };
    expect(LearningQuizResponseSchema.safeParse({ questions: [q, q] }).success).toBe(false);
    expect(
      LearningQuizResponseSchema.safeParse({
        questions: [q, q, { ...q, answerIndex: 5 }],
      }).success
    ).toBe(false);
    expect(LearningQuizResponseSchema.safeParse({ questions: [q, q, q] }).success).toBe(true);
  });

  it('validates OpportunityAnalyzeResponseSchema, ResumeReviewResponseSchema, MockInterviewResponseSchema, JobAnalyzeResponseSchema', () => {
    expect(
      OpportunityAnalyzeResponseSchema.safeParse({
        title: 'GSoC',
        category: 'Fellowship',
        organizer: 'Google',
        deadline: 'March',
        eligibility: 'Students',
        relevanceReason: 'Great fit',
      }).success
    ).toBe(true);

    expect(
      ResumeReviewResponseSchema.safeParse({
        summary: 'Solid',
        strengths: ['React'],
        improvements: ['Add metrics'],
        improvedBullets: ['Built X'],
      }).success
    ).toBe(true);

    const iq = { question: 'Why?', focusArea: 'React', whatGoodLooksLike: 'Clear answer' };
    expect(MockInterviewResponseSchema.safeParse({ questions: [iq, iq, iq] }).success).toBe(false);
    expect(MockInterviewResponseSchema.safeParse({ questions: [iq, iq, iq, iq] }).success).toBe(true);

    expect(
      JobAnalyzeResponseSchema.safeParse({
        matchingSkills: ['React'],
        missingSkills: ['Docker'],
        prepSteps: ['Learn Docker'],
      }).success
    ).toBe(true);
  });

  it('validates SupervisorResponseSchema and rejects AI-completed weeklyPlan items', () => {
    expect(
      SupervisorResponseSchema.safeParse({
        reply: 'Hey!',
        routedRole: 'Career Discovery',
        nextBestAction: 'Complete onboarding',
        proposedChanges: null,
      }).success
    ).toBe(true);

    expect(
      SupervisorResponseSchema.safeParse({
        reply: 'Plan',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Study',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [{ id: 'w1', day: 'Mon', focus: 'JS', minutes: 30, module: 'Learning', completed: true }],
        },
      }).success
    ).toBe(false);
  });
});
