import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyMemory } from '../src/shared/types';
import { calculateReadiness } from '../src/lib/readiness';
import { sanitizeModelJSON } from '../server/services/gemini';

vi.mock('../server/services/gemini.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/services/gemini.js')>();
  return {
    ...actual,
    generateStructuredJSON: vi.fn(),
  };
});

import { generateStructuredJSON } from '../server/services/gemini.js';
import {
  generateCareerRecommendations,
  generateRoadmapAndPlan,
  runSupervisor,
} from '../server/services/supervisor';

const mockGenerate = vi.mocked(generateStructuredJSON);

describe('Supervisor & Adaptive Planning Contracts', () => {
  beforeEach(() => {
    mockGenerate.mockReset();
  });

  it('generateCareerRecommendations returns recommendations from Gemini response', async () => {
    const mem = createEmptyMemory('sup-rec');
    mem.profile.stage = 'UG 3rd Year';
    mem.profile.interests = ['AI', 'Systems'];

    mockGenerate.mockResolvedValueOnce({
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
    });

    const recs = await generateCareerRecommendations(mem);
    expect(recs).toHaveLength(1);
    expect(recs[0].title).toBe('AI Systems Engineer');
    expect(mockGenerate).toHaveBeenCalledTimes(1);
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

    mockGenerate.mockResolvedValueOnce({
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
    mockGenerate.mockResolvedValueOnce({
      reply: 'Adjusted your weekly plan to 30 minutes/day.',
      routedRole: 'Weekly Planning',
      nextBestAction: 'Complete 15-min Python drill today',
      proposedChanges: {
        dailyMinutes: 30,
        roadmapAdjustmentNote: 'Reduced daily load for exam week',
      },
    });

    const res = await runSupervisor(mem, 'I only have 30 min/day during exams');
    expect(res.routedRole).toBe('Weekly Planning');
    expect(res.proposedChanges?.dailyMinutes).toBe(30);
    expect(mockGenerate).toHaveBeenCalledTimes(1);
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
});
