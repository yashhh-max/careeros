import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyMemory } from '../src/shared/types';
import { calculateReadiness } from '../src/lib/readiness';
import { sanitizeModelJSON } from '../server/services/gemini';
import {
  DiscoverResponseSchema,
  JobAnalyzeResponseSchema,
  LearningQuizResponseSchema,
  MockInterviewResponseSchema,
  OpportunityAnalyzeResponseSchema,
  ResumeReviewResponseSchema,
  SelectCareerResponseSchema,
  SupervisorResponseSchema,
} from '../server/services/aiContracts';

const mockGenerateContent = vi.fn();

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn(function () {
    return {
      models: {
        generateContent: mockGenerateContent,
      },
    };
  }),
}));

import {
  generateCareerRecommendations,
  generateRoadmapAndPlan,
  runSupervisor,
} from '../server/services/supervisor';

describe('Supervisor & Adaptive Planning Contracts', () => {
  const origKey = process.env.GOOGLE_API_KEY;

  beforeEach(() => {
    process.env.GOOGLE_API_KEY = 'test-key-for-unit-tests';
    mockGenerateContent.mockReset();
  });

  afterEach(() => {
    process.env.GOOGLE_API_KEY = origKey;
  });

  it('generateCareerRecommendations returns recommendations from Gemini response', async () => {
    const mem = createEmptyMemory('sup-rec');
    mem.profile.stage = 'UG 3rd Year';
    mem.profile.interests = ['AI', 'Systems'];

    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        recommendations: [
          {
            id: 'rec-1',
            title: 'AI Systems Engineer',
            suitability: 'High match for systems and AI interests',
            matchingInterests: ['AI', 'Systems'],
            requiredQualifications: ['B.S. in CS or equivalent'],
            essentialSkills: ['Python', 'TypeScript'],
            challenges: ['Rapidly evolving tooling'],
            firstSteps: ['Build an LLM evaluation harness'],
            alternativePaths: ['MLOps Engineer'],
          },
        ],
      }),
    });

    const recs = await generateCareerRecommendations(mem);
    expect(recs).toHaveLength(1);
    expect(recs[0].title).toBe('AI Systems Engineer');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('generateRoadmapAndPlan preserves completed milestones', async () => {
    const mem = createEmptyMemory('sup-roadmap');
    mem.profile.selectedCareer = 'AI Engineer';
    mem.roadmap = [
      {
        id: 'm-done',
        title: 'Completed Foundation',
        horizon: 'Short-Term',
        description: 'Already finished',
        prerequisites: [],
        skillsGained: ['Python'],
        completed: true,
      },
      {
        id: 'm-old-pending',
        title: 'Old Pending',
        horizon: 'Medium-Term',
        description: 'Should be replaced',
        prerequisites: [],
        skillsGained: [],
        completed: false,
      },
    ];

    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        roadmap: [
          {
            id: 'm-new',
            title: 'Build RAG Pipeline',
            horizon: 'Medium-Term',
            description: 'New milestone',
            prerequisites: [],
            skillsGained: ['RAG'],
            completed: false,
          },
        ],
        targetSkills: ['Python', 'RAG'],
        learningTasks: [
          { id: 't1', title: 'Learn RAG', skill: 'RAG', estimatedMinutes: 30, resourceTitle: 'Docs', resourceUrl: 'https://python.org', completed: false },
        ],
        projects: [
          { id: 'p1', title: 'RAG Bot', difficulty: 'Intermediate', techStack: ['Python'], objectives: ['Build RAG'], milestones: [], estimatedHours: 10, status: 'Suggested' },
        ],
        weeklyPlan: [
          { id: 'w1', day: 'Mon', focus: 'RAG', minutes: 30, module: 'Learning', completed: false },
        ],
      }),
    });

    const plan = await generateRoadmapAndPlan(mem);
    expect(plan.roadmap).toHaveLength(2);
    expect(plan.roadmap[0].id).toBe('m-done');
    expect(plan.roadmap[0].completed).toBe(true);
    expect(plan.roadmap[1].id).toBe('m-new');
    expect(plan.targetSkills).toEqual(['Python', 'RAG']);
  });

  it('runSupervisor returns routed response and proposedChanges', async () => {
    const mem = createEmptyMemory('sup-run');
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Adjusted your weekly plan to 30 minutes/day.',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Complete 15-min Python drill today',
        proposedChanges: {
          dailyMinutes: 30,
          roadmapAdjustmentNote: 'Reduced daily load for exam week',
        },
      }),
    });

    const res = await runSupervisor(mem, 'I only have 30 min/day during exams');
    expect(res.routedRole).toBe('Weekly Planning');
    expect(res.proposedChanges?.dailyMinutes).toBe(30);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('preserves completed milestones when dailyMinutes is updated', () => {
    const mem = createEmptyMemory('sup-test');
    mem.profile.selectedCareer = 'Full Stack Developer';
    mem.profile.dailyMinutes = 120;
    mem.roadmap = [
      { id: 'm1', title: 'HTML/CSS', horizon: 'Short-Term', description: '', prerequisites: [], skillsGained: [], completed: true },
      { id: 'm2', title: 'Node.js APIs', horizon: 'Medium-Term', description: '', prerequisites: [], skillsGained: [], completed: false },
    ];
    mem.profile.dailyMinutes = 30;
    expect(mem.profile.selectedCareer).toBe('Full Stack Developer');
    expect(mem.roadmap.filter((m) => m.completed).length).toBe(1);
    expect(calculateReadiness(mem).roadmapScore).toBe(13);
  });

  it('sanitizes unquoted undefined tokens without corrupting string literals (BUG-001 & BUG-003)', () => {
    const rawMalformed = '{"reply":"Note: undefined behaviour is fine","routedRole":"Career Discovery","nextBestAction":"Complete onboarding","proposedChanges":{"dailyMinutes": undefined,"weeklyPlan": null}}';
    const parsed = JSON.parse(sanitizeModelJSON(rawMalformed));
    expect(parsed.reply).toBe('Note: undefined behaviour is fine');
    expect(parsed.proposedChanges.dailyMinutes).toBeNull();
    expect(parsed.proposedChanges.weeklyPlan).toBeNull();
  });

  it('enforces generated weeklyPlan constraints at model boundary while preserving valid weekday strings', async () => {
    const mem = createEmptyMemory('sup-boundary');
    mem.profile.selectedCareer = 'AI Engineer';

    // Invalid weekday rejected
    const invalidWeekdayPayload = {
      text: JSON.stringify({
        roadmap: [{ id: 'm1', title: 'M', horizon: 'Short-Term', description: 'D', prerequisites: [], skillsGained: [], completed: false }],
        targetSkills: ['Python'],
        learningTasks: [{ id: 't1', title: 'T', skill: 'Python', estimatedMinutes: 20, resourceTitle: 'Docs', resourceUrl: 'https://python.org', completed: false }],
        projects: [{ id: 'p1', title: 'P', difficulty: 'Beginner', techStack: ['Python'], objectives: ['Build'], milestones: [], estimatedHours: 5, status: 'Suggested' }],
        weeklyPlan: [{ id: 'w1', day: 'Funday', focus: 'Invalid day', minutes: 20, module: 'Learning', completed: false }],
      }),
    };
    mockGenerateContent.mockResolvedValueOnce(invalidWeekdayPayload).mockResolvedValueOnce(invalidWeekdayPayload);
    await expect(generateRoadmapAndPlan(mem)).rejects.toThrow('invalid roadmap structure');

    // Explicit completed: true rejected on generated weeklyPlan
    const invalidCompletedPayload = {
      text: JSON.stringify({
        reply: 'Updated schedule',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Start Monday drill',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [{ id: 'w1', day: 'Monday', focus: 'Drill', minutes: 20, module: 'Learning', completed: true }],
        },
      }),
    };
    mockGenerateContent.mockResolvedValueOnce(invalidCompletedPayload).mockResolvedValueOnce(invalidCompletedPayload);
    await expect(runSupervisor(mem, 'Adjust schedule')).rejects.toThrow('invalid response structure');

    // Valid weekday strings like "Monday" and "Tue" are preserved as-is
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Updated schedule',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Start Monday drill',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [
            { id: 'w1', day: 'Monday', focus: 'Drill', minutes: 15, module: 'Learning', completed: false },
            { id: 'w2', day: 'Tue', focus: 'Lab', minutes: 30, module: 'Projects' },
          ],
        },
      }),
    });
    const res = await runSupervisor(mem, 'Adjust schedule');
    expect(res.proposedChanges?.weeklyPlan?.map((w) => w.day)).toEqual(['Monday', 'Tue']);
    expect(res.proposedChanges?.weeklyPlan?.every((w) => w.completed === false)).toBe(true);
  });

  it('validates all eight AI result contracts', () => {
    expect(
      DiscoverResponseSchema.safeParse({
        recommendations: [
          {
            id: 'r1',
            title: 'ML Engineer',
            suitability: 'Strong fit',
            matchingInterests: ['AI'],
            requiredQualifications: ['B.S.'],
            essentialSkills: ['Python'],
            challenges: ['Math'],
            firstSteps: ['Build model'],
            alternativePaths: ['Data Engineer'],
          },
        ],
      }).success
    ).toBe(true);

    expect(
      SelectCareerResponseSchema.safeParse({
        roadmap: [{ id: 'm1', title: 'M', horizon: 'Short-Term', description: 'D', prerequisites: [], skillsGained: ['TS'], completed: false }],
        targetSkills: ['TS'],
        learningTasks: [{ id: 't1', title: 'T', skill: 'TS', estimatedMinutes: 20, resourceTitle: 'TS', resourceUrl: 'https://www.typescriptlang.org', completed: false }],
        projects: [{ id: 'p1', title: 'P', difficulty: 'Beginner', techStack: ['TS'], objectives: ['Build'], milestones: [], estimatedHours: 5, status: 'Suggested' }],
        weeklyPlan: [{ id: 'w1', day: 'Mon', focus: 'Study', minutes: 30, module: 'Learning', completed: false }],
      }).success
    ).toBe(true);

    expect(
      LearningQuizResponseSchema.safeParse({
        questions: [
          { question: 'Q1', options: ['A', 'B'], answerIndex: 0, explanation: 'Because A' },
          { question: 'Q2', options: ['A', 'B'], answerIndex: 1, explanation: 'Because B' },
          { question: 'Q3', options: ['A', 'B'], answerIndex: 0, explanation: 'Because A' },
        ],
      }).success
    ).toBe(true);

    expect(
      OpportunityAnalyzeResponseSchema.safeParse({
        title: 'Hackathon',
        category: 'Hackathon',
        organizer: 'Org',
        deadline: 'Check source',
        eligibility: 'Students',
        relevanceReason: 'Relevant',
      }).success
    ).toBe(true);

    expect(
      ResumeReviewResponseSchema.safeParse({
        summary: 'Good',
        strengths: ['TS'],
        improvements: ['Metrics'],
        improvedBullets: ['Built X'],
      }).success
    ).toBe(true);

    expect(
      MockInterviewResponseSchema.safeParse({
        questions: [
          { question: 'Q1', focusArea: 'TS', whatGoodLooksLike: 'Clear' },
          { question: 'Q2', focusArea: 'API', whatGoodLooksLike: 'REST' },
          { question: 'Q3', focusArea: 'DB', whatGoodLooksLike: 'Indexes' },
          { question: 'Q4', focusArea: 'Testing', whatGoodLooksLike: 'Unit tests' },
        ],
      }).success
    ).toBe(true);

    expect(
      JobAnalyzeResponseSchema.safeParse({
        matchingSkills: ['TS'],
        missingSkills: ['Go'],
        prepSteps: ['Learn Go'],
      }).success
    ).toBe(true);

    expect(
      SupervisorResponseSchema.safeParse({
        reply: 'Hello',
        routedRole: 'Career Discovery',
        nextBestAction: 'Update profile',
        proposedChanges: null,
      }).success
    ).toBe(true);
  });
});
