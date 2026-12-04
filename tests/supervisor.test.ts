import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

  it('passes completed and pending weeklyPlan context and non-application rules to runSupervisor', async () => {
    const mem = createEmptyMemory('sup-weekly-ctx');
    mem.profile.dailyMinutes = 90;
    mem.weeklyPlan = [
      { id: 'wp-mon-done', day: 'Mon', focus: 'TS Basics', minutes: 30, module: 'Learning', completed: true },
      { id: 'wp-tue-pend', day: 'Tue', focus: 'API Project', minutes: 60, module: 'Projects', completed: false },
    ];

    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Prepared a proposed 30 min/day schedule awaiting your Apply.',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Review and apply the proposed schedule',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [
            { id: 'wp-tue-30', day: 'Tue', focus: 'API Drill', minutes: 30, module: 'Projects', completed: false },
          ],
          roadmapAdjustmentNote: 'Adapted to 30 min/day',
        },
      }),
    });

    await runSupervisor(mem, 'I only have 30 min/day now');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const call = mockGenerateContent.mock.calls[0][0] as {
      contents: string;
      config?: { systemInstruction?: string };
    };
    expect(call.contents).toContain('wp-mon-done');
    expect(call.contents).toContain('wp-tue-pend');
    expect(call.config?.systemInstruction).toContain('NEVER claim or imply');
    expect(call.config?.systemInstruction).toContain('completedWeeklyWork');
  });

  it('reports authoritative turn outcomes independently from model commentary', async () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'careeros-turn-'));
    const oldDir = process.env.CAREEROS_DATA_DIR;
    const oldPort = process.env.PORT;
    process.env.CAREEROS_DATA_DIR = temp;
    process.env.PORT = '0';
    const { server } = await import('../server/index.js');
    try {
      if (!server.listening) await new Promise<void>((resolve) => server.once('listening', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No server address');
      const base = `http://127.0.0.1:${address.port}`;
      const initialRes = await fetch(`${base}/api/memory`);
      const cookie = initialRes.headers.get('set-cookie')?.split(';')[0];
      const memory = await initialRes.json() as { generation: string; profile: { dailyMinutes: number } };
      expect(cookie).toBeTruthy();
      const headers = { Cookie: cookie!, Origin: base, 'Content-Type': 'application/json', 'X-Memory-Generation': memory.generation };
      const savedMinutes = memory.profile.dailyMinutes;
      const cases = [
        ['I started an internship and can study for thirty minutes each day.', 'Your new 30-minute routine is in effect.'],
        ['I started an internship, so I only have 30 minutes a day to learn.', 'All set! Your new cadence is active starting immediately.'],
        ['Can we do half an hour daily from now on?', 'All set! Your new cadence is active starting immediately.'],
        ['Please rebalance my week to fit 30m/day.', 'All set! Your new cadence is active starting immediately.'],
        ['Lower my daily study load to 30 mins.', 'All set! Your new cadence is active starting immediately.'],
        ['Put a 30-minute routine into effect.', 'All set! Your new cadence is active starting immediately.'],
        ['Update my roadmap to fit 30 minutes daily.', 'All set! Your new cadence is active starting immediately.'],
        ['hi', 'Hi! Tell me about your interests and stage to get started.'],
        ['What should be my next best action this week?', 'Finish your REST API module and document the endpoints in your README.'],
        ['Can I build a portfolio project this week?', 'Yes, start with a small TypeScript API project and ship an MVP.'],
        ['Can I apply for jobs this week?', 'Tailor your resume bullets first and apply to 3 matching backend roles.'],
        ['I do not know what career I want yet', 'Start by exploring 2-3 fields in Career Discovery before picking a single track.'],
      ];
      for (const [message, text] of cases) {
        mockGenerateContent.mockResolvedValueOnce({ text: JSON.stringify({ reply: text, routedRole: 'General', nextBestAction: 'Review', proposedChanges: null }) });
        const res = await fetch(`${base}/api/supervisor`, { method: 'POST', headers, body: JSON.stringify({ message }) });
        expect(res.status).toBe(200);
        const body = await res.json() as { outcome: { kind: string }; snapshot: { studyMinutesPerDay: number }; commentary: { text: string }; proposalId?: string };
        expect(body.outcome.kind).toBe('none');
        expect(body.proposalId).toBeUndefined();
        expect(body.snapshot.studyMinutesPerDay).toBe(savedMinutes);
        expect(body.commentary.text).toBe(text);
      }
      mockGenerateContent.mockResolvedValueOnce({ text: JSON.stringify({ reply: 'Your routine is in effect.', routedRole: 'General', nextBestAction: 'Review', proposedChanges: null, detected: { studyMinutesPerDay: 30 } }) });
      const detectedRes = await fetch(`${base}/api/supervisor`, { method: 'POST', headers, body: JSON.stringify({ message: 'Thirty minutes each day.' }) });
      const detected = await detectedRes.json() as { outcome: { kind: string }; snapshot: { studyMinutesPerDay: number }; commentary: { text: string } };
      expect(detected.outcome.kind).toBe('none');
      expect(detected.snapshot.studyMinutesPerDay).toBe(savedMinutes);
      expect(detected.commentary.text).toContain('No change was applied');
      expect(detected.commentary.text).not.toContain('in effect');
      const { getProposal } = await import('../server/services/proposalStore.js');
      mockGenerateContent.mockResolvedValueOnce({ text: JSON.stringify({
        commentary: 'I prepared a schedule for you to review.',
        proposal: { dailyMinutes: 30, weeklyPlan: [{ id: 'fresh-1', day: 'Tue', focus: 'Practice', minutes: 30, module: 'Learning', completed: false }] },
        detected: { studyMinutesPerDay: 30 },
      }) });
      const stagedRes = await fetch(`${base}/api/supervisor`, { method: 'POST', headers, body: JSON.stringify({ message: 'Adapt to thirty minutes.' }) });
      expect(stagedRes.status).toBe(200);
      const staged = await stagedRes.json() as { outcome: { kind: string; proposalId: string; baseRevision: number; expiresAt: number }; snapshot: { studyMinutesPerDay: number; revision: number }; memory: { revision: number } };
      expect(staged.outcome.kind).toBe('proposal_staged');
      expect(staged.outcome.baseRevision).toBe(staged.memory.revision);
      expect(staged.snapshot.studyMinutesPerDay).toBe(savedMinutes);
      expect(staged.outcome.expiresAt).toBeGreaterThan(Date.now());
      expect(getProposal(staged.outcome.proposalId)).toBeDefined();
      const failed = await fetch(`${base}/api/supervisor/apply`, { method: 'POST', headers, body: JSON.stringify({ proposalId: staged.outcome.proposalId, expectedRevision: staged.outcome.baseRevision - 1 }) });
      expect(failed.status).toBe(409);
      const failedBody = await failed.json() as { outcome: { kind: string; reason: string }; snapshot: { studyMinutesPerDay: number } };
      expect(failedBody.outcome).toEqual({ kind: 'apply_failed', reason: 'stale' });
      expect(failedBody.snapshot.studyMinutesPerDay).toBe(savedMinutes);
      const applied = await fetch(`${base}/api/supervisor/apply`, { method: 'POST', headers, body: JSON.stringify({ proposalId: staged.outcome.proposalId, expectedRevision: staged.outcome.baseRevision }) });
      expect(applied.status).toBe(200);
      const appliedBody = await applied.json() as { outcome: { kind: string }; snapshot: { studyMinutesPerDay: number } };
      expect(appliedBody.outcome.kind).toBe('applied');
      expect(appliedBody.snapshot.studyMinutesPerDay).toBe(30);
      mockGenerateContent.mockResolvedValueOnce({ text: JSON.stringify({ commentary: 'Keep going with your saved plan.', proposal: null, detected: { studyMinutesPerDay: 30 } }) });
      const sameBudget = await fetch(`${base}/api/supervisor`, { method: 'POST', headers, body: JSON.stringify({ message: 'Thirty minutes each day.' }) });
      expect(sameBudget.status).toBe(200);
      const sameBody = await sameBudget.json() as { outcome: { kind: string }; snapshot: { studyMinutesPerDay: number }; commentary: { text: string } };
      expect(sameBody.outcome.kind).toBe('none');
      expect(sameBody.snapshot.studyMinutesPerDay).toBe(30);
      expect(sameBody.commentary.text).toBe('Keep going with your saved plan.');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      if (oldDir === undefined) delete process.env.CAREEROS_DATA_DIR; else process.env.CAREEROS_DATA_DIR = oldDir;
      if (oldPort === undefined) delete process.env.PORT; else process.env.PORT = oldPort;
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });
});
