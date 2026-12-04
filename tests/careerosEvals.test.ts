import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { calculateReadiness } from '../src/lib/readiness';
import {
  acceptAcknowledgedMemory,
  ApiError,
  apiFetch,
  getAcknowledgedMemory,
  resetClientMemoryCoordinator,
  resetMemory as clientResetMemory,
} from '../src/lib/api';
import {
  createEmptyMemory,
  StudentMemory,
  StudentProfilePatchSchema,
  StudentProfileSchema,
  WeeklyPlanItem,
} from '../src/shared/types';
import { validateAdaptiveSchedule, validateWeeklyPlanState } from '../server/services/adaptivePlan';
import {
  LearningQuizResponseSchema,
  SelectCareerResponseSchema,
  SupervisorResponseSchema,
} from '../server/services/aiContracts';
import { generateValidatedJSON, sanitizeModelJSON } from '../server/services/gemini';
import { applyMemoryPatch, MemoryPatchSchema } from '../server/services/memoryPatch';
import { getMemory as getStoredMemory, saveMemory as saveStoredMemory } from '../server/services/memoryStore';
import {
  clearProposalStoreForTests,
  createProposal,
  getProposal,
  PROPOSAL_TTL_MS,
} from '../server/services/proposalStore';
import { issueSessionToken, verifySessionToken } from '../server/services/sessionAuth';
import {
  generateCareerRecommendations,
  generateRoadmapAndPlan,
  runSupervisor,
} from '../server/services/supervisor';

const { mockGenerateContent } = vi.hoisted(() => ({
  mockGenerateContent: vi.fn(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn(function () {
    return {
      models: {
        generateContent: mockGenerateContent,
      },
    };
  }),
}));

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-evals-${process.pid}-${Date.now()}`);
const DATA_DIR = path.join(TEMP_ROOT, 'sessions');
let BASE_URL = '';
const createdSessionIds = new Set<string>();

let httpServer: http.Server | undefined;

const origDataDir = process.env.CAREEROS_DATA_DIR;
const origPort = process.env.PORT;
const origGoogleKey = process.env.GOOGLE_API_KEY;
const origGeminiKey = process.env.GEMINI_API_KEY;

function trackSession(sid: string): string {
  createdSessionIds.add(sid);
  return sid;
}

interface EvalGuest {
  cookie: string;
  headers: Record<string, string>;
  memory: StudentMemory;
}

async function createEvalGuest(): Promise<EvalGuest> {
  const res = await fetch(`${BASE_URL}/api/memory`);
  expect(res.status).toBe(200);
  const setCookie = res.headers.get('set-cookie') || '';
  const cookie = setCookie.split(';')[0] || '';
  expect(cookie).toContain('careeros_sid=');
  expect(setCookie).toContain('HttpOnly');
  expect(setCookie).toContain('SameSite=Lax');

  const memory = (await res.json()) as StudentMemory;
  trackSession(memory.sessionId);
  return {
    cookie,
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      Origin: BASE_URL,
    },
    memory,
  };
}

function evalMutationHeaders(guest: EvalGuest): Record<string, string> {
  return guest.memory.generation
    ? {
        ...guest.headers,
        'X-Memory-Generation': guest.memory.generation,
      }
    : guest.headers;
}

function makeSelectCareerPayload(overrides: Partial<z.infer<typeof SelectCareerResponseSchema>> = {}) {
  return {
    roadmap: [
      {
        id: 'rm-gen-1',
        title: 'Foundations Milestone',
        horizon: 'Short-Term' as const,
        description: 'Build core conceptual mastery.',
        prerequisites: [],
        skillsGained: ['SQL'],
        completed: false,
      },
    ],
    targetSkills: ['SQL', 'Python'],
    learningTasks: [
      {
        id: 'lt-gen-1',
        title: 'Practice SQL Joins',
        skill: 'SQL',
        estimatedMinutes: 25,
        resourceTitle: 'PostgreSQL Tutorial',
        resourceUrl: 'https://www.postgresql.org/docs/',
        completed: false,
      },
    ],
    projects: [
      {
        id: 'pr-gen-1',
        title: 'ETL Pipeline Starter',
        difficulty: 'Beginner' as const,
        techStack: ['Python', 'SQL'],
        objectives: ['Ingest CSV and load normalized tables'],
        milestones: [{ id: 'pm-1', title: 'Schema setup', done: false }],
        estimatedHours: 8,
        status: 'Suggested' as const,
      },
    ],
    weeklyPlan: [
      {
        id: 'wp-gen-mon',
        day: 'Mon',
        focus: 'SQL practice drill',
        minutes: 30,
        module: 'Learning' as const,
        completed: false,
      },
    ],
    ...overrides,
  };
}

describe('CareerOS Deterministic Evaluation Harness', () => {
  beforeAll(async () => {
    process.env.CAREEROS_DATA_DIR = DATA_DIR;
    process.env.PORT = '0';
    process.env.GOOGLE_API_KEY = 'eval-mock-gemini-key';
    const mod = await import('../server/index.js');
    httpServer = mod.server;
    if (!httpServer.listening) {
      await new Promise<void>((resolve, reject) => {
        httpServer!.once('listening', () => resolve());
        httpServer!.once('error', (err) => reject(err));
      });
    }
    const addr = httpServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 19743;
    BASE_URL = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    }
    clearProposalStoreForTests();
    if (origDataDir === undefined) delete process.env.CAREEROS_DATA_DIR;
    else process.env.CAREEROS_DATA_DIR = origDataDir;
    fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
    if (origPort === undefined) delete process.env.PORT;
    else process.env.PORT = origPort;
    if (origGoogleKey === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = origGoogleKey;
    if (origGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origGeminiKey;
  });

  beforeEach(() => {
    process.env.GOOGLE_API_KEY = 'eval-mock-gemini-key';
    mockGenerateContent.mockReset();
    resetClientMemoryCoordinator();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetClientMemoryCoordinator();
  });

  // -------------------------------------------------------------------------
  // 1. Beginner missing goal
  // -------------------------------------------------------------------------
  describe('Scenario 1: Beginner missing goal', () => {
    it('keeps baseline readiness at 0 and supplies exploratory fallbacks to career discovery', async () => {
      const beginner = createEmptyMemory('eval-beginner-1');
      beginner.profile.stage = 'Class 10';
      beginner.profile.selectedCareer = '';
      beginner.profile.interests = [];
      beginner.profile.strengths = [];
      beginner.profile.currentSkills = [];
      beginner.profile.aspirations = '';

      expect(calculateReadiness(beginner)).toEqual({
        total: 0,
        roadmapScore: 0,
        learningScore: 0,
        projectScore: 0,
        profileScore: 0,
        applicationScore: 0,
      });

      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          recommendations: [
            {
              id: 'rec-beg-1',
              title: 'Software Builder',
              suitability: 'Good exploratory starting point for Class 10 beginners',
              matchingInterests: ['Problem Solving'],
              requiredQualifications: ['High school foundation'],
              essentialSkills: ['Logic', 'Python'],
              challenges: ['Choosing a first language'],
              firstSteps: ['Try a 20-minute interactive Python tutorial'],
              alternativePaths: ['UI/UX Design'],
            },
          ],
        }),
      });

      const recs = await generateCareerRecommendations(beginner);
      expect(recs).toHaveLength(1);
      expect(recs[0].title).toBe('Software Builder');

      const promptArg = (mockGenerateContent.mock.calls[0][0] as { contents: string }).contents;
      expect(promptArg).toContain('Stage: Class 10');
      expect(promptArg).toContain('Interests: Exploring');
      expect(promptArg).toContain('Strengths: General');
      expect(promptArg).toContain('Current Skills: None listed');
      expect(promptArg).toContain('Aspirations: Open to guidance');
    });

    it('persists recommendations via POST /api/discover without prematurely setting selectedCareer', async () => {
      const guest = await createEvalGuest();
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          recommendations: [
            {
              id: 'rec-http-1',
              title: 'Frontend Developer',
              suitability: 'Accessible visual feedback loop for beginners',
              matchingInterests: ['Exploring'],
              requiredQualifications: ['None required to start'],
              essentialSkills: ['HTML', 'CSS', 'JavaScript'],
              challenges: ['Browser layout debugging'],
              firstSteps: ['Build a personal bio page'],
              alternativePaths: ['Product Design'],
            },
          ],
        }),
      });

      const discoverRes = await fetch(`${BASE_URL}/api/discover`, {
        method: 'POST',
        headers: evalMutationHeaders(guest),
        body: JSON.stringify({ stage: 'Class 10' }),
      });
      expect(discoverRes.status).toBe(200);
      const discoverBody = (await discoverRes.json()) as { memory: StudentMemory };
      expect(discoverBody.memory.profile.stage).toBe('Class 10');
      expect(discoverBody.memory.profile.selectedCareer).toBe('');
      expect(discoverBody.memory.recommendations).toHaveLength(1);
      expect(discoverBody.memory.roadmap).toEqual([]);
      expect(discoverBody.memory.weeklyPlan).toEqual([]);
    });

    it('routes beginner guidance through runSupervisor with null proposedChanges when no schedule change is requested', async () => {
      const beginner = createEmptyMemory('eval-beginner-sup');
      beginner.profile.stage = 'Class 10';

      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          reply: 'Start by exploring 2-3 fields in Career Discovery before picking a single track.',
          routedRole: 'Career Discovery',
          nextBestAction: 'Fill out interests in Career Discovery',
          proposedChanges: null,
        }),
      });

      const sup = await runSupervisor(beginner, 'I do not know what career I want yet');
      expect(sup.routedRole).toBe('Career Discovery');
      expect(sup.proposedChanges).toBeUndefined();
      const promptArg = (mockGenerateContent.mock.calls[0][0] as { contents: string }).contents;
      expect(promptArg).toContain('"selectedCareer": ""');
    });
  });

  // -------------------------------------------------------------------------
  // 2. Limited daily time
  // -------------------------------------------------------------------------
  describe('Scenario 2: Limited daily time', () => {
    it('enforces 10-600 dailyMinutes bounds and per-day pending workload caps across weekday aliases', () => {
      expect(validateAdaptiveSchedule([], 9).valid).toBe(false);
      expect(validateAdaptiveSchedule([], 601).valid).toBe(false);
      expect(validateAdaptiveSchedule([], 10).valid).toBe(true);

      const tightValid = validateAdaptiveSchedule(
        [
          { id: 'w1', day: 'Mon', focus: 'Syntax drill', minutes: 10, module: 'Learning', completed: false },
          { id: 'w2', day: 'Monday', focus: 'Flashcards', minutes: 20, module: 'Learning', completed: false },
          { id: 'w3', day: 'Tue', focus: 'Mini component', minutes: 30, module: 'Projects', completed: false },
        ],
        30
      );
      expect(tightValid.valid).toBe(true);

      const tightOverflow = validateAdaptiveSchedule(
        [
          { id: 'w1', day: 'Mon', focus: 'Syntax drill', minutes: 15, module: 'Learning', completed: false },
          { id: 'w2', day: 'Monday', focus: 'Flashcards', minutes: 20, module: 'Learning', completed: false },
        ],
        30
      );
      expect(tightOverflow.valid).toBe(false);
      expect(tightOverflow.reason).toContain('exceeds daily budget (30m)');

      // Unsupported capability check: CareerOS validates schedules rather than auto-rescaling tasks deterministically.
      const pendingState = validateWeeklyPlanState(
        [{ id: 'w-big', day: 'Wed', focus: 'Long lab', minutes: 45, module: 'Projects', completed: false }],
        20
      );
      expect(pendingState.valid).toBe(false);
    });

    it('rejects /api/select-career with 502 when AI-generated weeklyPlan exceeds limited dailyMinutes', async () => {
      const guest = await createEvalGuest();
      const putRes = await fetch(`${BASE_URL}/api/memory`, {
        method: 'PUT',
        headers: guest.headers,
        body: JSON.stringify({
          expectedRevision: guest.memory.revision,
          expectedGeneration: guest.memory.generation,
          profile: { dailyMinutes: 20 },
        }),
      });
      expect(putRes.status).toBe(200);
      const updated = (await putRes.json()) as StudentMemory;

      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify(
          makeSelectCareerPayload({
            weeklyPlan: [
              { id: 'wp-over', day: 'Mon', focus: 'Too long for 20m budget', minutes: 45, module: 'Learning', completed: false },
            ],
          })
        ),
      });

      const selectRes = await fetch(`${BASE_URL}/api/select-career`, {
        method: 'POST',
        headers: evalMutationHeaders(guest),
        body: JSON.stringify({ careerTitle: 'Data Engineer' }),
      });
      expect(selectRes.status).toBe(502);

      const verifyRes = await fetch(`${BASE_URL}/api/memory`, { headers: guest.headers });
      const persisted = (await verifyRes.json()) as StudentMemory;
      expect(persisted.revision).toBe(updated.revision);
      expect(persisted.profile.selectedCareer).toBe('');
      expect(persisted.weeklyPlan).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // 3. Internship proposal & 12. Non-applied proposed changes
  // -------------------------------------------------------------------------
  describe('Scenarios 3 & 12: Internship proposal and non-applied proposed changes', () => {
    it('stages 30-min internship adaptation without mutating state until applied, then applies transactionally and idempotently', async () => {
      const guest = await createEvalGuest();
      const initialWeekly: WeeklyPlanItem[] = [
        { id: 'wp-done-mon', day: 'Mon', focus: 'Completed Git Setup', minutes: 60, module: 'Projects', completed: true },
        { id: 'wp-old-tue', day: 'Tue', focus: '90m Deep Dive', minutes: 90, module: 'Learning', completed: false },
      ];

      const seedRes = await fetch(`${BASE_URL}/api/memory`, {
        method: 'PUT',
        headers: guest.headers,
        body: JSON.stringify({
          expectedRevision: guest.memory.revision,
          expectedGeneration: guest.memory.generation,
          profile: { selectedCareer: 'Full Stack Developer', dailyMinutes: 90 },
          roadmap: [
            {
              id: 'rm-done-1',
              title: 'HTML & CSS Basics',
              horizon: 'Short-Term',
              description: 'Completed milestone',
              prerequisites: [],
              skillsGained: ['HTML', 'CSS'],
              completed: true,
            },
          ],
          weeklyPlan: initialWeekly,
        }),
      });
      expect(seedRes.status).toBe(200);
      const seeded = (await seedRes.json()) as StudentMemory;

      const userMessage = 'I recently started an internship, so I only have 30 minutes a day to learn.';
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          reply: 'Scaled your weekly plan to 30 minutes/day while preserving completed work.',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Finish today’s 30-min TypeScript drill',
          proposedChanges: {
            dailyMinutes: 30,
            roadmapAdjustmentNote: 'Paced for internship hours',
            weeklyPlan: [
              { id: 'wp-int-mon', day: 'Mon', focus: 'TypeScript types drill', minutes: 30, module: 'Learning', completed: false },
              { id: 'wp-int-wed', day: 'Wed', focus: 'API endpoint test', minutes: 30, module: 'Projects', completed: false },
            ],
          },
        }),
      });

      const supRes = await fetch(`${BASE_URL}/api/supervisor`, {
        method: 'POST',
        headers: evalMutationHeaders(guest),
        body: JSON.stringify({ message: userMessage }),
      });
      expect(supRes.status).toBe(200);
      const supBody = (await supRes.json()) as {
        reply: string;
        routedRole: string;
        proposalId?: string;
        baseRevision: number;
        proposedChanges?: { dailyMinutes?: number; weeklyPlan?: WeeklyPlanItem[] };
        memory: StudentMemory;
      };

      // Prompt safety boundary: user message is wrapped inside <user_message> tags
      const calledPrompt = (mockGenerateContent.mock.calls[0][0] as { contents: string }).contents;
      expect(calledPrompt).toContain(`<user_message>\n${userMessage}\n</user_message>`);

      expect(supBody.routedRole).toBe('Weekly Planning');
      expect(supBody.proposalId).toBeTruthy();
      expect(supBody.baseRevision).toBe(seeded.revision + 1);
      expect(supBody.proposedChanges?.dailyMinutes).toBe(30);

      // Scenario 12: Non-applied proposed changes MUST NOT mutate dailyMinutes or weeklyPlan yet
      expect(supBody.memory.profile.dailyMinutes).toBe(90);
      expect(supBody.memory.weeklyPlan).toEqual(initialWeekly);
      expect(supBody.memory.recentInteractions).toHaveLength(2);

      const beforeApplyGet = await fetch(`${BASE_URL}/api/memory`, { headers: guest.headers });
      const beforeApplyMem = (await beforeApplyGet.json()) as StudentMemory;
      expect(beforeApplyMem.profile.dailyMinutes).toBe(90);
      expect(beforeApplyMem.weeklyPlan).toEqual(initialWeekly);

      // Now apply proposal transactionally
      const applyRes = await fetch(`${BASE_URL}/api/supervisor/apply`, {
        method: 'POST',
        headers: guest.headers,
        body: JSON.stringify({
          proposalId: supBody.proposalId,
          expectedRevision: supBody.baseRevision,
        }),
      });
      expect(applyRes.status).toBe(200);
      const appliedBody = (await applyRes.json()) as { memory: StudentMemory };
      expect(appliedBody.memory.revision).toBe(supBody.baseRevision + 1);
      expect(appliedBody.memory.profile.dailyMinutes).toBe(30);
      expect(appliedBody.memory.weeklyPlan.map((w) => w.id)).toEqual(['wp-done-mon', 'wp-int-mon', 'wp-int-wed']);
      expect(appliedBody.memory.weeklyPlan[0].completed).toBe(true);
      expect(appliedBody.memory.roadmap.map((m) => m.id)).toEqual(['rm-done-1']);

      // Idempotent replay at baseRevision succeeds without double-mutating
      const replayRes = await fetch(`${BASE_URL}/api/supervisor/apply`, {
        method: 'POST',
        headers: guest.headers,
        body: JSON.stringify({
          proposalId: supBody.proposalId,
          expectedRevision: supBody.baseRevision,
        }),
      });
      expect(replayRes.status).toBe(200);
      const replayBody = (await replayRes.json()) as { memory: StudentMemory; alreadyApplied?: boolean };
      expect(replayBody.alreadyApplied).toBe(true);
      expect(replayBody.memory.revision).toBe(appliedBody.memory.revision);
    });
  });

  // -------------------------------------------------------------------------
  // 4. Career direction change preserving completed achievements
  // -------------------------------------------------------------------------
  describe('Scenario 4: Career direction change preserving completed achievements', () => {
    it('preserves completed milestones, tasks, projects, and weekly items while replacing pending old-career items', async () => {
      const guest = await createEvalGuest();

      const seedRes = await fetch(`${BASE_URL}/api/memory`, {
        method: 'PUT',
        headers: guest.headers,
        body: JSON.stringify({
          expectedRevision: guest.memory.revision,
          expectedGeneration: guest.memory.generation,
          profile: {
            selectedCareer: 'Frontend Developer',
            currentSkills: ['HTML', 'CSS'],
            dailyMinutes: 60,
          },
          targetSkills: ['React', 'CSS Grid'],
          roadmap: [
            {
              id: 'rm-fe-done',
              title: 'Semantic HTML & CSS',
              horizon: 'Short-Term',
              description: 'Completed frontend milestone',
              prerequisites: [],
              skillsGained: ['HTML', 'CSS'],
              completed: true,
            },
            {
              id: 'rm-fe-pend',
              title: 'Advanced React Patterns',
              horizon: 'Medium-Term',
              description: 'Pending old milestone',
              prerequisites: [],
              skillsGained: ['React'],
              completed: false,
            },
          ],
          learningTasks: [
            {
              id: 'lt-fe-done',
              title: 'Flexbox Froggy',
              skill: 'CSS',
              estimatedMinutes: 20,
              resourceTitle: 'MDN',
              resourceUrl: 'https://developer.mozilla.org/',
              completed: true,
            },
            {
              id: 'lt-fe-pend',
              title: 'Redux Toolkit',
              skill: 'React',
              estimatedMinutes: 40,
              resourceTitle: 'Redux Docs',
              resourceUrl: 'https://redux.js.org/',
              completed: false,
            },
          ],
          projects: [
            {
              id: 'pr-fe-done',
              title: 'Portfolio Site',
              difficulty: 'Beginner',
              techStack: ['HTML', 'CSS'],
              objectives: ['Responsive layout'],
              milestones: [{ id: 'pm-fe', title: 'Deploy', done: true }],
              estimatedHours: 6,
              status: 'Completed',
            },
            {
              id: 'pr-fe-inprog',
              title: 'React Kanban',
              difficulty: 'Intermediate',
              techStack: ['React'],
              objectives: ['Drag and drop'],
              milestones: [],
              estimatedHours: 12,
              status: 'In Progress',
            },
          ],
          weeklyPlan: [
            { id: 'wp-fe-done', day: 'Mon', focus: 'Completed CSS review', minutes: 30, module: 'Learning', completed: true },
            { id: 'wp-fe-pend', day: 'Tue', focus: 'Old React hook lab', minutes: 45, module: 'Projects', completed: false },
          ],
        }),
      });
      expect(seedRes.status).toBe(200);

      // AI omits completed IDs and even reuses 'rm-fe-done' as a new item id — server must deduplicate & preserve completed
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify(
          makeSelectCareerPayload({
            roadmap: [
              {
                id: 'rm-fe-done',
                title: 'Duplicate ID attempt',
                horizon: 'Short-Term',
                description: 'Should not overwrite completed milestone',
                prerequisites: [],
                skillsGained: ['SQL'],
                completed: false,
              },
              {
                id: 'rm-de-new',
                title: 'Data Modeling & SQL',
                horizon: 'Short-Term',
                description: 'New Data Engineer milestone',
                prerequisites: [],
                skillsGained: ['SQL'],
                completed: false,
              },
            ],
            targetSkills: ['SQL', 'Python', 'ETL'],
          })
        ),
      });

      const pivotRes = await fetch(`${BASE_URL}/api/select-career`, {
        method: 'POST',
        headers: evalMutationHeaders(guest),
        body: JSON.stringify({ careerTitle: 'Data Engineer' }),
      });
      expect(pivotRes.status).toBe(200);
      const pivoted = ((await pivotRes.json()) as { memory: StudentMemory }).memory;

      expect(pivoted.profile.selectedCareer).toBe('Data Engineer');
      expect(pivoted.targetSkills).toEqual(['SQL', 'Python', 'ETL']);
      expect(pivoted.roadmap.map((m) => m.id)).toEqual(['rm-fe-done', 'rm-de-new']);
      expect(pivoted.roadmap[0].completed).toBe(true);
      expect(pivoted.roadmap[0].title).toBe('Semantic HTML & CSS');
      expect(pivoted.learningTasks.map((t) => t.id)).toEqual(['lt-fe-done', 'lt-gen-1']);
      // Only Completed projects are preserved across career switch; In Progress old-career projects are replaced
      expect(pivoted.projects.map((p) => p.id)).toEqual(['pr-fe-done', 'pr-gen-1']);
      expect(pivoted.weeklyPlan.map((w) => w.id)).toEqual(['wp-fe-done', 'wp-gen-mon']);

      const readiness = calculateReadiness(pivoted);
      expect(readiness.roadmapScore).toBe(13); // 1/2 * 25 rounded
      expect(readiness.learningScore).toBe(13); // 1/2 * 25 rounded
      expect(readiness.projectScore).toBe(12); // 1 Completed project * 12
    });
  });

  // -------------------------------------------------------------------------
  // 5. Incomplete profile
  // -------------------------------------------------------------------------
  describe('Scenario 5: Incomplete profile', () => {
    it('handles partial profiles via schema defaults, profile AI fallbacks, and readiness thresholds', async () => {
      const defaults = StudentProfileSchema.parse({});
      expect(defaults).toEqual({
        name: 'Student',
        stage: 'UG 2nd Year',
        interests: [],
        strengths: [],
        currentSkills: [],
        aspirations: '',
        dailyMinutes: 90,
        learningStyle: 'Mixed',
        selectedCareer: '',
        summaryBio: '',
      });

      // Readiness resumeDraft threshold: strictly > 40 trimmed chars awards +5 profileScore
      const mem40 = createEmptyMemory('eval-inc-40');
      mem40.resumeDraft = ' '.repeat(5) + 'x'.repeat(40) + ' '.repeat(5);
      expect(calculateReadiness(mem40).profileScore).toBe(0);

      const mem41 = createEmptyMemory('eval-inc-41');
      mem41.resumeDraft = 'x'.repeat(41);
      expect(calculateReadiness(mem41).profileScore).toBe(5);

      const guest = await createEvalGuest();
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          summary: 'Early-stage profile with no resume draft yet.',
          strengths: ['Ready to start'],
          improvements: ['Add coursework or starter projects'],
          improvedBullets: ['Drafted initial CareerOS profile'],
        }),
      });

      // CareerOS does NOT gate AI routes on profile completeness; it passes explicit fallback text
      const profileAiRes = await fetch(`${BASE_URL}/api/profile/ai`, {
        method: 'POST',
        headers: evalMutationHeaders(guest),
        body: JSON.stringify({ mode: 'resume-review' }),
      });
      expect(profileAiRes.status).toBe(200);
      const calledPrompt = (mockGenerateContent.mock.calls[0][0] as { contents: string }).contents;
      expect(calledPrompt).toContain('Resume Text:\nNo resume provided yet');

      // Contract validation still rejects too-short required endpoint parameters
      const badSelect = await fetch(`${BASE_URL}/api/select-career`, {
        method: 'POST',
        headers: evalMutationHeaders(guest),
        body: JSON.stringify({ careerTitle: 'X' }),
      });
      expect(badSelect.status).toBe(400);

      const badJob = await fetch(`${BASE_URL}/api/jobs/analyze`, {
        method: 'POST',
        headers: evalMutationHeaders(guest),
        body: JSON.stringify({ role: 'SWE', company: 'Acme', jdText: 'short' }),
      });
      expect(badJob.status).toBe(400);
    });
  });

  // -------------------------------------------------------------------------
  // 6. Conflicting preferences
  // -------------------------------------------------------------------------
  describe('Scenario 6: Conflicting preferences', () => {
    it('rejects quantitative dailyMinutes vs weeklyPlan conflicts and drops conflicting supervisor proposals', async () => {
      const mem = createEmptyMemory('eval-conflict-budget');
      mem.profile.dailyMinutes = 90;
      mem.weeklyPlan = [
        { id: 'wp-1', day: 'Thu', focus: 'System Design', minutes: 60, module: 'Learning', completed: false },
      ];

      // Quantitative conflict: shrinking dailyMinutes below pending workload is rejected
      const conflictPatch = MemoryPatchSchema.parse({
        expectedRevision: 0,
        profile: { dailyMinutes: 30 },
      });
      const patchRes = applyMemoryPatch(mem, conflictPatch);
      expect(patchRes.ok).toBe(false);
      if (!patchRes.ok) {
        expect(patchRes.status).toBe(400);
        expect(String(patchRes.body.error)).toContain('exceeds daily budget (30m)');
      }

      // HTTP /api/supervisor drops proposedChanges (no proposalId) if AI weeklyPlan exceeds AI dailyMinutes
      const guest = await createEvalGuest();
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          reply: 'Here is a conflicting plan.',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Re-ask with clearer constraints',
          proposedChanges: {
            dailyMinutes: 25,
            weeklyPlan: [
              { id: 'wp-bad', day: 'Mon', focus: 'Overbooked', minutes: 40, module: 'Learning', completed: false },
            ],
          },
        }),
      });

      const supRes = await fetch(`${BASE_URL}/api/supervisor`, {
        method: 'POST',
        headers: evalMutationHeaders(guest),
        body: JSON.stringify({ message: 'Give me 25 min/day with 40 min sessions' }),
      });
      expect(supRes.status).toBe(200);
      const supBody = (await supRes.json()) as { proposalId?: string; proposedChanges?: unknown };
      expect(supBody.proposalId).toBeUndefined();
      expect(supBody.proposedChanges).toBeUndefined();
    });

    it('UNSUPPORTED semantic preference conflict detection: schema accepts contradictory qualitative preferences without auto-reconciliation', () => {
      // Explicitly verify current contract rather than faking a semantic conflict engine:
      // CareerOS validates types/enums only; it does not reject contradictory learningStyle vs aspirations or interests vs selectedCareer.
      const parsed = StudentProfilePatchSchema.safeParse({
        learningStyle: 'Hands-on Projects',
        aspirations: 'Zero coding, reading-only academic theory',
        interests: ['Graphic Design'],
        selectedCareer: 'Linux Kernel Engineer',
      });
      expect(parsed.success).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // 7. Invalid AI response
  // -------------------------------------------------------------------------
  describe('Scenario 7: Invalid AI response', () => {
    it('recovers from schema mismatch on retry #2 via corrective feedback and sanitizes undefined tokens', async () => {
      const schema = z.object({ title: z.string().min(1), note: z.string().nullable() });
      mockGenerateContent
        .mockResolvedValueOnce({ text: '```json\n{"title":"","note": undefined}\n```' })
        .mockResolvedValueOnce({ text: '```json\n{"title":"Valid","note": undefined}\n```' });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const data = await generateValidatedJSON('sys', 'user', schema);
      expect(data).toEqual({ title: 'Valid', note: null });
      expect(mockGenerateContent).toHaveBeenCalledTimes(2);
      const secondPrompt = (mockGenerateContent.mock.calls[1][0] as { contents: string }).contents;
      expect(secondPrompt).toContain('[SCHEMA CORRECTION REQUIRED]');
      expect(warnSpy).toHaveBeenCalledTimes(1);

      expect(JSON.parse(sanitizeModelJSON('{"a":"keep: undefined","b": undefined}'))).toEqual({
        a: 'keep: undefined',
        b: null,
      });
    });

    it('rejects persistent invalid AI contracts and HTTP endpoints return 502 without mutating memory', async () => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      // Direct contract rejections
      expect(
        LearningQuizResponseSchema.safeParse({
          questions: [
            { question: 'Q1', options: ['A', 'B'], answerIndex: 2, explanation: 'Out of bounds' },
            { question: 'Q2', options: ['A', 'B'], answerIndex: 0, explanation: 'Ok' },
            { question: 'Q3', options: ['A', 'B'], answerIndex: 0, explanation: 'Ok' },
          ],
        }).success
      ).toBe(false);

      expect(
        SupervisorResponseSchema.safeParse({
          reply: 'Done',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Rest',
          proposedChanges: {
            weeklyPlan: [{ id: 'w1', day: 'Mon', focus: 'Task', minutes: 20, module: 'Learning', completed: true }],
          },
        }).success
      ).toBe(false);

      // HTTP /api/select-career rejects javascript: URL across both attempts -> 502, state preserved
      const guest = await createEvalGuest();
      const badUrlPayload = {
        text: JSON.stringify(
          makeSelectCareerPayload({
            learningTasks: [
              {
                id: 'lt-xss',
                title: 'Unsafe Link',
                skill: 'Security',
                estimatedMinutes: 15,
                resourceTitle: 'Bad',
                resourceUrl: 'javascript:alert(1)',
                completed: false,
              },
            ],
          })
        ),
      };
      mockGenerateContent.mockResolvedValueOnce(badUrlPayload).mockResolvedValueOnce(badUrlPayload);

      const selectRes = await fetch(`${BASE_URL}/api/select-career`, {
        method: 'POST',
        headers: evalMutationHeaders(guest),
        body: JSON.stringify({ careerTitle: 'Security Analyst' }),
      });
      expect(selectRes.status).toBe(502);
      expect(errSpy).toHaveBeenCalled();

      const afterRes = await fetch(`${BASE_URL}/api/memory`, { headers: guest.headers });
      const afterMem = (await afterRes.json()) as StudentMemory;
      expect(afterMem.revision).toBe(guest.memory.revision);
      expect(afterMem.profile.selectedCareer).toBe('');
      expect(afterMem.learningTasks).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // 8. Provider failure
  // -------------------------------------------------------------------------
  describe('Scenario 8: Provider failure', () => {
    it('handles permanent 400, transient 503 recovery, missing key, and fake-timer timeout cleanup', async () => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      // Permanent 400 does not retry and hides raw upstream string
      mockGenerateContent.mockRejectedValueOnce(
        Object.assign(new Error('INTERNAL_KEY_LEAK_400'), { status: 400 })
      );
      await expect(
        generateValidatedJSON('sys', 'prompt', z.object({ ok: z.boolean() }))
      ).rejects.toThrow('AI generation failed: request rejected by provider.');
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);

      // Transient 503 retries once and succeeds
      mockGenerateContent.mockReset();
      mockGenerateContent
        .mockRejectedValueOnce(Object.assign(new Error('Upstream busy'), { status: 503 }))
        .mockResolvedValueOnce({ text: '{"ok": true}' });
      await expect(
        generateValidatedJSON('sys', 'prompt', z.object({ ok: z.boolean() }))
      ).resolves.toEqual({ ok: true });
      expect(mockGenerateContent).toHaveBeenCalledTimes(2);

      // Missing API key fails immediately without calling provider
      mockGenerateContent.mockReset();
      delete process.env.GOOGLE_API_KEY;
      delete process.env.GEMINI_API_KEY;
      await expect(
        generateValidatedJSON('sys', 'prompt', z.object({ ok: z.boolean() }))
      ).rejects.toThrow('AI generation failed: Gemini API key is not configured.');
      expect(mockGenerateContent).not.toHaveBeenCalled();
      process.env.GOOGLE_API_KEY = 'eval-mock-gemini-key';

      // Fake-timer timeout enforcement and cleanup
      vi.useFakeTimers();
      const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
      mockGenerateContent.mockImplementation(() => new Promise(() => {}));
      const pending = generateValidatedJSON('sys', 'prompt', z.object({ ok: z.boolean() }), 40);
      const assertion = expect(pending).rejects.toThrow('AI generation failed: request timed out.');
      await vi.advanceTimersByTimeAsync(80);
      await assertion;
      expect(clearTimeoutSpy).toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalled();
    });

    it('returns 502 on HTTP AI failure without mutating memory and classifies client ApiError codes', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const guest = await createEvalGuest();

      mockGenerateContent.mockRejectedValue(Object.assign(new Error('Provider down'), { status: 503 }));
      const jobRes = await fetch(`${BASE_URL}/api/jobs/analyze`, {
        method: 'POST',
        headers: evalMutationHeaders(guest),
        body: JSON.stringify({
          role: 'Backend Intern',
          company: 'Acme',
          jdText: 'TypeScript, Node.js, PostgreSQL, REST APIs',
        }),
      });
      expect(jobRes.status).toBe(502);

      const checkMem = await (await fetch(`${BASE_URL}/api/memory`, { headers: guest.headers })).json() as StudentMemory;
      expect(checkMem.revision).toBe(guest.memory.revision);
      expect(checkMem.applications).toEqual([]);

      // Client apiFetch error classification with mocked fetch (restored in afterEach)
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Service down' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      try {
        await apiFetch('/api/supervisor', { method: 'POST', body: JSON.stringify({ message: 'hi' }) });
        expect.unreachable('Expected ApiError');
      } catch (err) {
        expect(err).toBeInstanceOf(ApiError);
        expect((err as ApiError).code).toBe('SERVICE_UNAVAILABLE');
        expect((err as ApiError).status).toBe(502);
      }
    });
  });

  // -------------------------------------------------------------------------
  // 9. Stale proposal
  // -------------------------------------------------------------------------
  describe('Scenario 9: Stale proposal', () => {
    it('expires proposals after 15-minute TTL in proposalStore with fake timers', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-06-01T10:00:00.000Z'));
      clearProposalStoreForTests();

      const prop = createProposal('eval-ttl-sid', 2, { dailyMinutes: 30 });
      expect(getProposal(prop.proposalId)).toBeDefined();

      await vi.advanceTimersByTimeAsync(PROPOSAL_TTL_MS);
      expect(getProposal(prop.proposalId)).toBeDefined();

      await vi.advanceTimersByTimeAsync(1);
      expect(getProposal(prop.proposalId)).toBeUndefined();
    });

    it('rejects stale proposals on revision drift (409), supersession (404), reset (404), and expired TTL over HTTP', async () => {
      const guest = await createEvalGuest();

      // 1) Generate proposal #1
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          reply: 'Proposal 1',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Apply proposal 1',
          proposedChanges: {
            dailyMinutes: 35,
            weeklyPlan: [{ id: 'wp-p1', day: 'Mon', focus: 'P1', minutes: 35, module: 'Learning', completed: false }],
          },
        }),
      });
      const sup1 = (await (
        await fetch(`${BASE_URL}/api/supervisor`, {
          method: 'POST',
          headers: evalMutationHeaders(guest),
          body: JSON.stringify({ message: 'Set 35 min/day' }),
        })
      ).json()) as { proposalId: string; baseRevision: number };

      // Mutate memory externally -> proposal #1 becomes stale (409 REVISION_CONFLICT)
      const driftRes = await fetch(`${BASE_URL}/api/memory`, {
        method: 'PUT',
        headers: guest.headers,
        body: JSON.stringify({
          expectedRevision: sup1.baseRevision,
          expectedGeneration: guest.memory.generation,
          resumeDraft: 'Edited elsewhere',
        }),
      });
      expect(driftRes.status).toBe(200);
      const driftedMem = (await driftRes.json()) as StudentMemory;

      const staleApply = await fetch(`${BASE_URL}/api/supervisor/apply`, {
        method: 'POST',
        headers: guest.headers,
        body: JSON.stringify({ proposalId: sup1.proposalId, expectedRevision: sup1.baseRevision }),
      });
      expect(staleApply.status).toBe(409);
      expect(((await staleApply.json()) as { currentRevision: number }).currentRevision).toBe(driftedMem.revision);

      // 2) Proposal #2 supersedes Proposal #1
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          reply: 'Proposal 2',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Apply proposal 2',
          proposedChanges: {
            dailyMinutes: 40,
            weeklyPlan: [{ id: 'wp-p2', day: 'Tue', focus: 'P2', minutes: 40, module: 'Projects', completed: false }],
          },
        }),
      });
      const sup2 = (await (
        await fetch(`${BASE_URL}/api/supervisor`, {
          method: 'POST',
          headers: evalMutationHeaders(guest),
          body: JSON.stringify({ message: 'Actually 40 min/day' }),
        })
      ).json()) as { proposalId: string; baseRevision: number };

      const supersededRes = await fetch(`${BASE_URL}/api/supervisor/apply`, {
        method: 'POST',
        headers: guest.headers,
        body: JSON.stringify({ proposalId: sup1.proposalId, expectedRevision: sup2.baseRevision }),
      });
      expect(supersededRes.status).toBe(404);

      // 3) Advance Date.now past 15-minute TTL -> proposal #2 pruned (getProposal returns undefined -> 404)
      const nowReal = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(nowReal + PROPOSAL_TTL_MS + 1000);
      const expiredApply = await fetch(`${BASE_URL}/api/supervisor/apply`, {
        method: 'POST',
        headers: guest.headers,
        body: JSON.stringify({ proposalId: sup2.proposalId, expectedRevision: sup2.baseRevision }),
      });
      expect(expiredApply.status).toBe(404);
      vi.restoreAllMocks();

      // 4) DELETE /api/memory invalidates any active proposal
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          reply: 'Proposal 3',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Apply proposal 3',
          proposedChanges: {
            dailyMinutes: 30,
            weeklyPlan: [{ id: 'wp-p3', day: 'Wed', focus: 'P3', minutes: 30, module: 'Learning', completed: false }],
          },
        }),
      });
      const sup3 = (await (
        await fetch(`${BASE_URL}/api/supervisor`, {
          method: 'POST',
          headers: evalMutationHeaders(guest),
          body: JSON.stringify({ message: 'Set 30 min/day' }),
        })
      ).json()) as { proposalId: string; baseRevision: number };

      const delRes = await fetch(`${BASE_URL}/api/memory`, {
        method: 'DELETE',
        headers: evalMutationHeaders(guest),
      });
      expect(delRes.status).toBe(200);
      const resetMem = (await delRes.json()) as StudentMemory;

      const postResetApply = await fetch(`${BASE_URL}/api/supervisor/apply`, {
        method: 'POST',
        headers: guest.headers,
        body: JSON.stringify({ proposalId: sup3.proposalId, expectedRevision: resetMem.revision }),
      });
      expect(postResetApply.status).toBe(404);
    });

    it('client acceptAcknowledgedMemory rejects decreasing revisions, cross-session payloads, and pre-reset responses', async () => {
      const s1Rev2 = { ...createEmptyMemory('sid-client-1'), revision: 2 };
      expect(acceptAcknowledgedMemory(s1Rev2)?.revision).toBe(2);

      // Decreasing revision rejected
      const s1Rev1 = { ...createEmptyMemory('sid-client-1'), revision: 1 };
      expect(acceptAcknowledgedMemory(s1Rev1)).toBeNull();
      expect(getAcknowledgedMemory()?.revision).toBe(2);

      // Cross-session non-reset rejected
      const otherSession = { ...createEmptyMemory('sid-client-other'), revision: 99 };
      expect(acceptAcknowledgedMemory(otherSession)).toBeNull();

      // Simulate DELETE reset via mocked fetch and verify pre-reset tagged response is rejected
      const preResetInFlight = { ...createEmptyMemory('sid-client-1'), revision: 5 };
      acceptAcknowledgedMemory(preResetInFlight, { opResetOrder: 0, isReset: false });

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ ...createEmptyMemory('sid-client-1'), revision: 6 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      const resetMem = await clientResetMemory();
      expect(resetMem.revision).toBe(6);

      // Late pre-reset payload (opResetOrder 0 < completedResetOrder 1) is rejected even if revision were higher
      const latePreReset = { ...createEmptyMemory('sid-client-1'), revision: 10 };
      expect(acceptAcknowledgedMemory(latePreReset, { opResetOrder: 0, isReset: false })).toBeNull();
      expect(getAcknowledgedMemory()?.revision).toBe(6);
    });
  });

  // -------------------------------------------------------------------------
  // 10. Completed preservation
  // -------------------------------------------------------------------------
  describe('Scenario 10: Completed preservation', () => {
    it('preserves omitted completed items across PUT /api/memory and generateRoadmapAndPlan while allowing explicit uncompletion', async () => {
      const mem = createEmptyMemory('eval-preserve');
      mem.profile.dailyMinutes = 30;
      mem.roadmap = [
        { id: 'rm-done', title: 'Done RM', horizon: 'Short-Term', description: 'Done', prerequisites: [], skillsGained: [], completed: true },
      ];
      mem.learningTasks = [
        { id: 'lt-done', title: 'Done LT', skill: 'TS', estimatedMinutes: 45, resourceTitle: 'Docs', resourceUrl: 'https://www.typescriptlang.org', completed: true },
      ];
      mem.projects = [
        { id: 'pr-done', title: 'Done PR', difficulty: 'Beginner', techStack: ['TS'], objectives: ['Ship'], milestones: [], estimatedHours: 4, status: 'Completed' },
      ];
      mem.weeklyPlan = [
        { id: 'wp-done', day: 'Mon', focus: 'Historical 60m task', minutes: 60, module: 'Learning', completed: true },
      ];

      // Omitting completed items preserves them; completed 60m item does not violate 30m pending budget
      const patchResult = applyMemoryPatch(
        mem,
        MemoryPatchSchema.parse({
          expectedRevision: 0,
          roadmap: [{ id: 'rm-new', title: 'New RM', horizon: 'Medium-Term', description: 'New', prerequisites: [], skillsGained: ['Node'], completed: false }],
          learningTasks: [{ id: 'lt-new', title: 'New LT', skill: 'Node', estimatedMinutes: 20, resourceTitle: 'Node', resourceUrl: 'https://nodejs.org', completed: false }],
          projects: [{ id: 'pr-new', title: 'New PR', difficulty: 'Intermediate', techStack: ['Node'], objectives: ['API'], milestones: [], estimatedHours: 6, status: 'In Progress' }],
          weeklyPlan: [{ id: 'wp-new', day: 'Mon', focus: 'New 30m drill', minutes: 30, module: 'Learning', completed: false }],
        })
      );
      expect(patchResult.ok).toBe(true);
      if (patchResult.ok) {
        expect(patchResult.updated.roadmap.map((m) => m.id)).toEqual(['rm-done', 'rm-new']);
        expect(patchResult.updated.learningTasks.map((t) => t.id)).toEqual(['lt-done', 'lt-new']);
        expect(patchResult.updated.projects.map((p) => p.id)).toEqual(['pr-done', 'pr-new']);
        expect(patchResult.updated.weeklyPlan.map((w) => w.id)).toEqual(['wp-done', 'wp-new']);

        // Explicit uncompletion of an included item is honored
        const uncomplete = applyMemoryPatch(
          patchResult.updated,
          MemoryPatchSchema.parse({
            expectedRevision: 0,
            roadmap: patchResult.updated.roadmap.map((m) => (m.id === 'rm-done' ? { ...m, completed: false } : m)),
          })
        );
        expect(uncomplete.ok).toBe(true);
        if (uncomplete.ok) {
          expect(uncomplete.updated.roadmap.find((m) => m.id === 'rm-done')?.completed).toBe(false);
        }
      }

      // Direct unit check on generateRoadmapAndPlan
      mockGenerateContent.mockResolvedValueOnce({ text: JSON.stringify(makeSelectCareerPayload()) });
      const generated = await generateRoadmapAndPlan(mem);
      expect(generated.roadmap.map((m) => m.id)).toEqual(['rm-done', 'rm-gen-1']);
      expect(generated.learningTasks.map((t) => t.id)).toEqual(['lt-done', 'lt-gen-1']);
      expect(generated.projects.map((p) => p.id)).toEqual(['pr-done', 'pr-gen-1']);
      expect(generated.weeklyPlan.map((w) => w.id)).toEqual(['wp-done', 'wp-gen-mon']);
    });
  });

  // -------------------------------------------------------------------------
  // 11. Guest isolation
  // -------------------------------------------------------------------------
  describe('Scenario 11: Guest isolation', () => {
    it('isolates guest sessions, cookies, proposals, origin checks, and safe storage IDs', async () => {
      const guestA = await createEvalGuest();
      const guestB = await createEvalGuest();
      expect(guestA.memory.sessionId).not.toBe(guestB.memory.sessionId);

      // Guest A writes private profile & resume
      const putA = await fetch(`${BASE_URL}/api/memory`, {
        method: 'PUT',
        headers: guestA.headers,
        body: JSON.stringify({
          expectedRevision: guestA.memory.revision,
          expectedGeneration: guestA.memory.generation,
          profile: { name: 'Guest A Secret' },
          resumeDraft: 'Guest A confidential resume draft',
        }),
      });
      expect(putA.status).toBe(200);

      // Guest B sees zero Guest A data
      const getB = await fetch(`${BASE_URL}/api/memory`, { headers: guestB.headers });
      const memB = (await getB.json()) as StudentMemory;
      expect(memB.profile.name).toBe('Student');
      expect(memB.resumeDraft).toBe('');

      // Guest A stages a proposal; Guest B cannot apply Guest A's proposalId
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          reply: 'Guest A proposal',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Apply',
          proposedChanges: {
            dailyMinutes: 45,
            weeklyPlan: [{ id: 'wp-a', day: 'Fri', focus: 'Focus A', minutes: 45, module: 'Learning', completed: false }],
          },
        }),
      });
      const supA = (await (
        await fetch(`${BASE_URL}/api/supervisor`, {
          method: 'POST',
          headers: evalMutationHeaders(guestA),
          body: JSON.stringify({ message: '45 min/day' }),
        })
      ).json()) as { proposalId: string; baseRevision: number };

      const crossApply = await fetch(`${BASE_URL}/api/supervisor/apply`, {
        method: 'POST',
        headers: guestB.headers,
        body: JSON.stringify({ proposalId: supA.proposalId, expectedRevision: memB.revision }),
      });
      expect(crossApply.status).toBe(404);

      // Guest A can still apply their own proposal unaffected
      const ownApply = await fetch(`${BASE_URL}/api/supervisor/apply`, {
        method: 'POST',
        headers: guestA.headers,
        body: JSON.stringify({ proposalId: supA.proposalId, expectedRevision: supA.baseRevision }),
      });
      expect(ownApply.status).toBe(200);

      // Tampered cookie is rejected with 401 on protected endpoints and replaced with fresh guest on GET /api/memory
      const tamperedHeaders = {
        'Content-Type': 'application/json',
        Cookie: `${guestA.cookie}tampered`,
        Origin: BASE_URL,
      };
      const unauthPut = await fetch(`${BASE_URL}/api/memory`, {
        method: 'PUT',
        headers: tamperedHeaders,
        body: JSON.stringify({ expectedRevision: 0, resumeDraft: 'hijack' }),
      });
      expect(unauthPut.status).toBe(401);

      const replacementRes = await fetch(`${BASE_URL}/api/memory`, { headers: { Cookie: tamperedHeaders.Cookie } });
      expect(replacementRes.status).toBe(200);
      const replacementMem = (await replacementRes.json()) as StudentMemory;
      trackSession(replacementMem.sessionId);
      expect(replacementMem.sessionId).not.toBe(guestA.memory.sessionId);
      expect(replacementMem.resumeDraft).toBe('');

      // Untrusted Origin & cross-site sec-fetch-site blocked with 403
      const badOrigin = await fetch(`${BASE_URL}/api/memory`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: guestA.cookie, Origin: 'https://evil.example' },
        body: JSON.stringify({ expectedRevision: 0, resumeDraft: 'csrf' }),
      });
      expect(badOrigin.status).toBe(403);

      const crossSite = await fetch(`${BASE_URL}/api/memory`, {
        method: 'PUT',
        headers: { ...guestA.headers, 'sec-fetch-site': 'cross-site' },
        body: JSON.stringify({ expectedRevision: 0, resumeDraft: 'csrf' }),
      });
      expect(crossSite.status).toBe(403);

      // Direct sessionAuth & memoryStore isolation checks
      const issued = issueSessionToken();
      expect(verifySessionToken(issued.token)).toBe(issued.sid);
      expect(verifySessionToken(`${issued.token}x`)).toBeNull();

      const storeSid = trackSession(`eval-store-iso-${Date.now()}`);
      const stored = getStoredMemory(storeSid);
      saveStoredMemory({ ...stored, resumeDraft: 'Isolated store' });
      expect(() => getStoredMemory('../escape')).toThrow('Invalid session ID.');
    });
  });
});
