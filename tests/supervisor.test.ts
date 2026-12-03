import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyMemory } from '../src/shared/types';

vi.mock('../server/services/gemini.js', () => ({
  generateStructuredJSON: vi.fn(),
}));

import { generateStructuredJSON } from '../server/services/gemini.js';
import {
  generateCareerRecommendations,
  generateRoadmapAndPlan,
  runSupervisor,
} from '../server/services/supervisor';

const mockGenerate = vi.mocked(generateStructuredJSON);

describe('Supervisor Service', () => {
  beforeEach(() => {
    mockGenerate.mockReset();
  });

  it('generateCareerRecommendations returns recommendations from Gemini response', async () => {
    const mem = createEmptyMemory('sup-rec');
    mem.profile.stage = 'Undergraduate';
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
      learningTasks: [],
      projects: [],
      weeklyPlan: [],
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
});
