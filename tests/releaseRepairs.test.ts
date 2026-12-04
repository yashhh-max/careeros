import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSigningKey, parseCookies, verifySessionToken } from '../server/services/sessionAuth';
import {
  clearProposalStoreForTests,
  createProposal,
  getProposal,
  getProposalStoreStats,
  getReplayRecord,
  invalidateSessionProposals,
  markProposalApplied,
  MAX_ACTIVE_PROPOSALS,
  MAX_REPLAY_RECORDS,
} from '../server/services/proposalStore';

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

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-rel-${process.pid}-${Date.now()}`);
const DATA_DIR = path.join(TEMP_ROOT, 'sessions');
const origDataDir = process.env.CAREEROS_DATA_DIR;
const origPort = process.env.PORT;
const origGoogleKey = process.env.GOOGLE_API_KEY;
const origSigningKey = process.env.SESSION_SIGNING_KEY;
const origAiGlobalMax = process.env.AI_GLOBAL_MAX_PER_MIN;
const createdSessionIds = new Set<string>();
const TEST_SIGNING_KEY = crypto.randomBytes(32).toString('hex');
let baseUrl = '';
let serverInstance: Server | undefined;

function extractCookie(res: Response): string {
  const sc = res.headers.get('set-cookie') || '';
  return sc.split(';')[0] || '';
}

async function newCookieJar() {
  const res = await fetch(`${baseUrl}/api/memory`);
  expect(res.status).toBe(200);
  const cookie = extractCookie(res);
  const mem = (await res.json()) as { sessionId: string; revision: number; generation: string };
  createdSessionIds.add(mem.sessionId);
  return {
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      Origin: baseUrl,
      'X-Memory-Generation': mem.generation,
    },
    cookie,
    mem,
  };
}

function signCustomToken(sid: string, exp: number, key = TEST_SIGNING_KEY): string {
  const payload = `${sid}.${exp}`;
  const sig = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

describe('Release Repairs Regression Suite', () => {
  beforeAll(async () => {
    process.env.CAREEROS_DATA_DIR = DATA_DIR;
    process.env.PORT = '0';
    process.env.GOOGLE_API_KEY = 'test-key-release-repairs';
    process.env.SESSION_SIGNING_KEY = TEST_SIGNING_KEY;
    process.env.AI_GLOBAL_MAX_PER_MIN = '45';
    const mod = await import('../server/index.js');
    serverInstance = mod.server;
    if (!serverInstance.listening) {
      await new Promise<void>((resolve, reject) => {
        serverInstance!.once('listening', () => resolve());
        serverInstance!.once('error', (err) => reject(err));
      });
    }
    const addr = serverInstance.address();
    const port = typeof addr === 'object' && addr ? addr.port : 19425;
    baseUrl = `http://127.0.0.1:${port}`;

    for (let i = 0; i < 40; i++) {
      try {
        const health = await fetch(`${baseUrl}/api/health`);
        if (health.status === 200) return;
      } catch {
        // Server still binding
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('Isolated test server failed to become healthy within 1s');
  });

  beforeEach(() => {
    process.env.GOOGLE_API_KEY = 'test-key-release-repairs';
    mockGenerateContent.mockReset();
    delete process.env.APP_ORIGIN;
  });

  afterAll(async () => {
    delete process.env.APP_ORIGIN;
    if (serverInstance) {
      await new Promise<void>((resolve, reject) => {
        serverInstance!.close((err) => (err ? reject(err) : resolve()));
      });
      serverInstance = undefined;
    }
    if (origDataDir === undefined) delete process.env.CAREEROS_DATA_DIR;
    else process.env.CAREEROS_DATA_DIR = origDataDir;
    if (origPort === undefined) delete process.env.PORT;
    else process.env.PORT = origPort;
    if (origGoogleKey === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = origGoogleKey;
    if (origSigningKey === undefined) delete process.env.SESSION_SIGNING_KEY;
    else process.env.SESSION_SIGNING_KEY = origSigningKey;
    if (origAiGlobalMax === undefined) delete process.env.AI_GLOBAL_MAX_PER_MIN;
    else process.env.AI_GLOBAL_MAX_PER_MIN = origAiGlobalMax;
    fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
  });

  it('starts isolated test server with 32-byte signing key and global AI bound', async () => {
    expect(serverInstance?.listening).toBe(true);
    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);
  });

  it('1) successful 30-minute apply (both schedule & budget-only) preserves existing completed history and persists on subsequent read', async () => {
    const { headers, mem: m0 } = await newCookieJar();

    // Seed existing completed roadmap, learning task, project, and weekly item + pending item
    const seededRes = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        expectedRevision: m0.revision,
        expectedGeneration: m0.generation,
        profile: { selectedCareer: 'AI Engineer', dailyMinutes: 90 },
        roadmap: [
          {
            id: 'rm-done',
            title: 'Python Basics',
            horizon: 'Short-Term',
            description: 'Done',
            prerequisites: [],
            skillsGained: ['Python'],
            completed: true,
          },
        ],
        learningTasks: [
          {
            id: 'lt-done',
            title: 'FastAPI Docs',
            skill: 'FastAPI',
            estimatedMinutes: 45,
            resourceTitle: 'FastAPI',
            resourceUrl: 'https://fastapi.tiangolo.com/',
            completed: true,
          },
        ],
        projects: [
          {
            id: 'proj-done',
            title: 'CLI Tracker',
            difficulty: 'Beginner',
            techStack: ['Python'],
            objectives: ['Ship CLI'],
            milestones: [{ id: 'pm-1', title: 'Done', done: true }],
            estimatedHours: 8,
            status: 'Completed',
          },
        ],
        weeklyPlan: [
          { id: 'wp-done-mon', day: 'Mon', focus: 'Old 60m completed work', minutes: 60, module: 'Learning', completed: true },
          { id: 'wp-pending-mon', day: 'Mon', focus: 'Quick drill', minutes: 25, module: 'Projects', completed: false },
        ],
      }),
    });
    expect(seededRes.status).toBe(200);
    const seeded = (await seededRes.json()) as { revision: number };

    // Budget-only proposal (weeklyPlan: null) must check only pending work against completed IDs
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Adjusted daily budget to 30m while keeping existing completed work.',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Continue your 25m Monday drill',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: null,
          roadmapAdjustmentNote: 'Budget reduced to 30 min/day',
        },
      }),
    });

    const budgetSup = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message: 'I only have 30 minutes per day now' }),
    });
    expect(budgetSup.status).toBe(200);
    const budgetBody = (await budgetSup.json()) as { proposalId?: string; baseRevision: number };
    expect(budgetBody.proposalId).toBeTruthy();

    const budgetApply = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ proposalId: budgetBody.proposalId, expectedRevision: budgetBody.baseRevision }),
    });
    expect(budgetApply.status).toBe(200);
    const afterBudgetApply = (await budgetApply.json()) as { memory: { revision: number; profile: { dailyMinutes: number }; weeklyPlan: any[] } };
    expect(afterBudgetApply.memory.revision).toBe(seeded.revision + 2);
    expect(afterBudgetApply.memory.profile.dailyMinutes).toBe(30);
    expect(afterBudgetApply.memory.weeklyPlan.some((w) => w.id === 'wp-done-mon' && w.completed)).toBe(true);
    expect(afterBudgetApply.memory.weeklyPlan.some((w) => w.id === 'wp-pending-mon' && !w.completed)).toBe(true);

    // Full 30-minute schedule replacement proposal with 10m + 20m on Mon
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Built a 30 min/day Mon-Tue schedule.',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Do 10m TS drill',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [
            { id: 'wp-30-a', day: 'Mon', focus: 'TS drill', minutes: 10, module: 'Learning', completed: false },
            { id: 'wp-30-b', day: 'Monday', focus: 'API lab', minutes: 20, module: 'Projects', completed: false },
            { id: 'wp-30-c', day: 'Tue', focus: 'Roadmap review', minutes: 30, module: 'Roadmap', completed: false },
          ],
          roadmapAdjustmentNote: '30m sprint',
        },
      }),
    });

    const fullSup = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message: 'Give me a 30m schedule' }),
    });
    expect(fullSup.status).toBe(200);
    const fullBody = (await fullSup.json()) as { proposalId: string; baseRevision: number };
    expect(fullBody.proposalId).toBeTruthy();

    const fullApply = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ proposalId: fullBody.proposalId, expectedRevision: fullBody.baseRevision }),
    });
    expect(fullApply.status).toBe(200);

    // Subsequent GET /api/memory confirms persistence of 30m plan + all completed work
    const readBack = await fetch(`${baseUrl}/api/memory`, { headers });
    expect(readBack.status).toBe(200);
    const persisted = (await readBack.json()) as {
      profile: { dailyMinutes: number };
      roadmap: { id: string; completed: boolean }[];
      learningTasks: { id: string; completed: boolean }[];
      projects: { id: string; status: string }[];
      weeklyPlan: { id: string; completed: boolean; minutes: number }[];
    };
    expect(persisted.profile.dailyMinutes).toBe(30);
    expect(persisted.roadmap.find((m) => m.id === 'rm-done')?.completed).toBe(true);
    expect(persisted.learningTasks.find((t) => t.id === 'lt-done')?.completed).toBe(true);
    expect(persisted.projects.find((p) => p.id === 'proj-done')?.status).toBe('Completed');
    expect(persisted.weeklyPlan.find((w) => w.id === 'wp-done-mon')?.completed).toBe(true);
    expect(persisted.weeklyPlan.map((w) => w.id)).toEqual(['wp-done-mon', 'wp-30-a', 'wp-30-b', 'wp-30-c']);
  });

  it('2) rejects unsafe schedules at supervisor, PUT, select-career, and profile budget boundaries while preserving completed work', async () => {
    const { headers, mem: m0 } = await newCookieJar();

    // Seed completed items + 45m pending weekly item
    const seedRes = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        expectedRevision: m0.revision,
        expectedGeneration: m0.generation,
        profile: { dailyMinutes: 60 },
        roadmap: [
          { id: 'rm-1', title: 'Done M', horizon: 'Short-Term', description: '', prerequisites: [], skillsGained: [], completed: true },
        ],
        learningTasks: [
          { id: 'lt-1', title: 'Done T', skill: 'JS', estimatedMinutes: 20, resourceTitle: 'MDN', resourceUrl: 'https://developer.mozilla.org', completed: true },
        ],
        projects: [
          { id: 'pr-1', title: 'Done P', difficulty: 'Beginner', techStack: ['JS'], objectives: ['Build'], milestones: [], estimatedHours: 5, status: 'Completed' },
        ],
        weeklyPlan: [
          { id: 'wp-done', day: 'Mon', focus: 'Completed item', minutes: 60, module: 'Learning', completed: true },
          { id: 'wp-pend', day: 'Tue', focus: 'Pending item', minutes: 45, module: 'Projects', completed: false },
        ],
      }),
    });
    expect(seedRes.status).toBe(200);
    const seeded = (await seedRes.json()) as { revision: number; generation: string };

    // PUT lowering budget below pending item fails with 400
    const badBudgetPut = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        expectedRevision: seeded.revision,
        expectedGeneration: seeded.generation,
        profile: { dailyMinutes: 30 },
      }),
    });
    expect(badBudgetPut.status).toBe(400);

    // PUT with invalid weekly item shape (fractional minutes, invalid day, duplicate ID) fails with 400
    const badShapePut = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        expectedRevision: seeded.revision,
        expectedGeneration: seeded.generation,
        weeklyPlan: [{ id: 'x1', day: 'Funday', focus: 'Bad', minutes: 10, module: 'Learning', completed: false }],
      }),
    });
    expect(badShapePut.status).toBe(400);

    const dupIdPut = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        expectedRevision: seeded.revision,
        expectedGeneration: seeded.generation,
        weeklyPlan: [
          { id: 'dup', day: 'Mon', focus: 'A', minutes: 10, module: 'Learning', completed: false },
          { id: 'dup', day: 'Tue', focus: 'B', minutes: 10, module: 'Learning', completed: false },
        ],
      }),
    });
    expect(dupIdPut.status).toBe(400);

    // POST /api/discover lowering dailyMinutes below pending weekly work fails with 400 and zero Gemini calls
    const badDiscover = await fetch(`${baseUrl}/api/discover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ dailyMinutes: 30 }),
    });
    expect(badDiscover.status).toBe(400);
    expect(mockGenerateContent).not.toHaveBeenCalled();

    // POST /api/select-career rejects unsafe Gemini weeklyPlan (> dailyMinutes) without overwriting memory
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        roadmap: [{ id: 'rm-new', title: 'New M', horizon: 'Short-Term', description: 'D', prerequisites: [], skillsGained: ['TS'], completed: false }],
        targetSkills: ['TS'],
        learningTasks: [{ id: 'lt-new', title: 'New T', skill: 'TS', estimatedMinutes: 20, resourceTitle: 'TS', resourceUrl: 'https://www.typescriptlang.org', completed: false }],
        projects: [{ id: 'pr-new', title: 'New P', difficulty: 'Beginner', techStack: ['TS'], objectives: ['App'], milestones: [], estimatedHours: 6, status: 'Suggested' }],
        weeklyPlan: [
          { id: 'w-a', day: 'Mon', focus: 'A', minutes: 40, module: 'Learning', completed: false },
          { id: 'w-b', day: 'Mon', focus: 'B', minutes: 40, module: 'Projects', completed: false },
        ],
      }),
    });
    const badSelect = await fetch(`${baseUrl}/api/select-career`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ careerTitle: 'Full Stack Engineer' }),
    });
    expect(badSelect.status).toBe(502);

    // Valid select-career preserves completed roadmap, learningTasks, projects, and weeklyPlan
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        roadmap: [{ id: 'rm-new', title: 'New M', horizon: 'Short-Term', description: 'D', prerequisites: [], skillsGained: ['TS'], completed: false }],
        targetSkills: ['TS'],
        learningTasks: [{ id: 'lt-new', title: 'New T', skill: 'TS', estimatedMinutes: 20, resourceTitle: 'TS', resourceUrl: 'https://www.typescriptlang.org', completed: false }],
        projects: [{ id: 'pr-new', title: 'New P', difficulty: 'Beginner', techStack: ['TS'], objectives: ['App'], milestones: [], estimatedHours: 6, status: 'Suggested' }],
        weeklyPlan: [{ id: 'w-ok', day: 'Wed', focus: 'TS setup', minutes: 30, module: 'Learning', completed: false }],
      }),
    });
    const goodSelect = await fetch(`${baseUrl}/api/select-career`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ careerTitle: 'Full Stack Engineer' }),
    });
    expect(goodSelect.status).toBe(200);
    const selectBody = (await goodSelect.json()) as {
      memory: {
        revision: number;
        generation: string;
        roadmap: { id: string; completed: boolean }[];
        learningTasks: { id: string; completed: boolean }[];
        projects: { id: string; status: string }[];
        weeklyPlan: { id: string; completed: boolean }[];
      };
    };
    expect(selectBody.memory.roadmap.map((r) => r.id)).toEqual(['rm-1', 'rm-new']);
    expect(selectBody.memory.learningTasks.map((t) => t.id)).toEqual(['lt-1', 'lt-new']);
    expect(selectBody.memory.projects.map((p) => p.id)).toEqual(['pr-1', 'pr-new']);
    expect(selectBody.memory.weeklyPlan.map((w) => w.id)).toEqual(['wp-done', 'w-ok']);

    // Manual toggle of completed milestone (true -> false) still works
    const manualUncomplete = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        expectedRevision: selectBody.memory.revision,
        expectedGeneration: selectBody.memory.generation,
        roadmap: selectBody.memory.roadmap.map((m) => (m.id === 'rm-1' ? { ...m, completed: false } : m)),
      }),
    });
    expect(manualUncomplete.status).toBe(200);
    const uncompleted = (await manualUncomplete.json()) as { roadmap: { id: string; completed: boolean }[] };
    expect(uncompleted.roadmap.find((m) => m.id === 'rm-1')?.completed).toBe(false);
  });

  it('3) duplicate apply, supersession, reset clearing, and bounded/pruned proposalStore maps', async () => {
    const { headers } = await newCookieJar();

    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Plan 1',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Focus',
        proposedChanges: {
          dailyMinutes: 45,
          weeklyPlan: [{ id: 'p1-w1', day: 'Mon', focus: 'Task 1', minutes: 45, module: 'Learning', completed: false }],
        },
      }),
    });
    const sup1 = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message: '45m plan' }),
    });
    expect(sup1.status).toBe(200);
    const b1 = (await sup1.json()) as { proposalId: string; baseRevision: number };
    expect(b1.proposalId).toBeTruthy();

    const apply1 = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ proposalId: b1.proposalId, expectedRevision: b1.baseRevision }),
    });
    expect(apply1.status).toBe(200);
    const applied1 = (await apply1.json()) as { memory: { revision: number } };
    expect(getProposal(b1.proposalId)).toBeUndefined();
    expect(getReplayRecord(b1.proposalId)).toMatchObject({
      proposalId: b1.proposalId,
      baseRevision: b1.baseRevision,
      appliedRevision: applied1.memory.revision,
    });

    // Duplicate apply returns alreadyApplied without incrementing revision
    const dupApply = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ proposalId: b1.proposalId, expectedRevision: b1.baseRevision }),
    });
    expect(dupApply.status).toBe(200);
    const dupBody = (await dupApply.json()) as { alreadyApplied?: boolean; memory: { revision: number } };
    expect(dupBody.alreadyApplied).toBe(true);
    expect(dupBody.memory.revision).toBe(applied1.memory.revision);

    // Supersede with a new proposal: old replay/active proposal is cleared
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Plan 2',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Focus',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [{ id: 'p2-w1', day: 'Tue', focus: 'Task 2', minutes: 30, module: 'Projects', completed: false }],
        },
      }),
    });
    const sup2 = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message: '30m plan' }),
    });
    expect(sup2.status).toBe(200);
    const b2 = (await sup2.json()) as { proposalId: string; baseRevision: number };
    expect(b2.proposalId).toBeTruthy();
    expect(b2.proposalId).not.toBe(b1.proposalId);
    expect(getProposal(b2.proposalId)).toBeDefined();
    expect(getProposal(b1.proposalId)).toBeUndefined();
    expect(getReplayRecord(b1.proposalId)).toBeUndefined();

    const oldAfterSupersede = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ proposalId: b1.proposalId, expectedRevision: b1.baseRevision }),
    });
    const oldAfterSupersedeBody = (await oldAfterSupersede.json()) as { error?: string };
    expect(oldAfterSupersede.status).toBe(404);
    expect(oldAfterSupersedeBody).toEqual({ error: 'Proposal not found for this session.' });

    // Unit-level proposalStore bounding & pruning checks
    clearProposalStoreForTests();
    const expired = createProposal('s-exp', 1, { dailyMinutes: 30 }, -10);
    expect(getProposal(expired.proposalId)).toBeUndefined();

    for (let i = 0; i < MAX_ACTIVE_PROPOSALS + 25; i++) {
      const p = createProposal(`s-active-${i}`, 1, { dailyMinutes: 30 });
      if (i < MAX_REPLAY_RECORDS + 25) {
        markProposalApplied(p.proposalId, 2);
      }
    }
    const stats = getProposalStoreStats();
    expect(stats.activeProposals).toBeLessThanOrEqual(MAX_ACTIVE_PROPOSALS);
    expect(stats.replayRecords).toBeLessThanOrEqual(MAX_REPLAY_RECORDS);

    const pKeep = createProposal('s-clear-test', 1, { dailyMinutes: 30 });
    markProposalApplied(pKeep.proposalId, 2);
    expect(getReplayRecord(pKeep.proposalId)).toBeDefined();
    invalidateSessionProposals('s-clear-test');
    expect(getReplayRecord(pKeep.proposalId)).toBeUndefined();
    clearProposalStoreForTests();
  });

  it('4) reset during in-flight Supervisor (deterministic deferred mock) rejects stale supervisor with 409 and persists zero pre-reset chat or proposal', async () => {
    const { headers, mem: m0 } = await newCookieJar();

    let resolveGemini!: (val: unknown) => void;
    mockGenerateContent.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveGemini = resolve;
        })
    );

    const supervisorPromise = fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message: 'Pre-reset message that must not survive' }),
    });

    // Ensure Gemini call is in-flight
    await new Promise((r) => setTimeout(r, 30));
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);

    // Reset happens while Supervisor is awaiting Gemini
    const resetRes = await fetch(`${baseUrl}/api/memory`, {
      method: 'DELETE',
      headers,
    });
    expect(resetRes.status).toBe(200);
    const resetMem = (await resetRes.json()) as { revision: number; recentInteractions: unknown[] };
    expect(resetMem.revision).toBe(m0.revision + 1);
    expect(resetMem.recentInteractions).toEqual([]);

    // Now resolve the deferred Gemini mock
    resolveGemini({
      text: JSON.stringify({
        reply: 'Delayed pre-reset reply',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Old action',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [{ id: 'stale-w1', day: 'Mon', focus: 'Stale task', minutes: 30, module: 'Learning', completed: false }],
        },
      }),
    });

    const supRes = await supervisorPromise;
    expect(supRes.status).toBe(409);
    const supErr = (await supRes.json()) as { error: string };
    expect(supErr.error).toBe('REVISION_CONFLICT');

    // Subsequent read shows clean reset state with zero pre-reset chat or weeklyPlan
    const afterRead = await fetch(`${baseUrl}/api/memory`, { headers });
    expect(afterRead.status).toBe(200);
    const finalMem = (await afterRead.json()) as {
      revision: number;
      recentInteractions: unknown[];
      weeklyPlan: unknown[];
    };
    expect(finalMem.revision).toBe(resetMem.revision);
    expect(finalMem.recentInteractions).toEqual([]);
    expect(finalMem.weeklyPlan).toEqual([]);
  });

  it('5) unauthenticated and invalid-origin quiz requests make zero Gemini calls; trusted APP_ORIGIN succeeds', async () => {
    const { headers, cookie } = await newCookieJar();

    // Unauthenticated (no cookie)
    const noAuth = await fetch(`${baseUrl}/api/learning/quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ skill: 'TypeScript' }),
    });
    expect(noAuth.status).toBe(401);

    // Tampered cookie
    const badCookie = await fetch(`${baseUrl}/api/learning/quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: 'careeros_sid=guest-abc.9999999999999.bad', Origin: baseUrl },
      body: JSON.stringify({ skill: 'TypeScript' }),
    });
    expect(badCookie.status).toBe(401);

    // Missing Origin and Referer on authenticated request
    const missingOrigin = await fetch(`${baseUrl}/api/learning/quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ skill: 'TypeScript' }),
    });
    expect(missingOrigin.status).toBe(403);

    // Invalid Origin
    process.env.APP_ORIGIN = 'https://app.careeros.example';
    const evilOrigin = await fetch(`${baseUrl}/api/learning/quiz`, {
      method: 'POST',
      headers: { ...headers, Origin: 'https://evil.example' },
      body: JSON.stringify({ skill: 'TypeScript' }),
    });
    expect(evilOrigin.status).toBe(403);

    const nullOrigin = await fetch(`${baseUrl}/api/learning/quiz`, {
      method: 'POST',
      headers: { ...headers, Origin: 'null' },
      body: JSON.stringify({ skill: 'TypeScript' }),
    });
    expect(nullOrigin.status).toBe(403);

    const prefixSpoofOrigin = await fetch(`${baseUrl}/api/learning/quiz`, {
      method: 'POST',
      headers: { ...headers, Origin: 'https://app.careeros.example.evil.com' },
      body: JSON.stringify({ skill: 'TypeScript' }),
    });
    expect(prefixSpoofOrigin.status).toBe(403);

    const preflightEvil = await fetch(`${baseUrl}/api/learning/quiz`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    });
    expect(preflightEvil.status).toBe(403);
    expect(preflightEvil.headers.get('access-control-allow-origin')).toBeNull();

    // Zero Gemini calls happened across all invalid auth/origin attempts
    expect(mockGenerateContent).not.toHaveBeenCalled();

    // Exact APP_ORIGIN succeeds
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        questions: [
          { question: 'Q1', options: ['A', 'B'], answerIndex: 0, explanation: 'E1' },
          { question: 'Q2', options: ['A', 'B'], answerIndex: 1, explanation: 'E2' },
          { question: 'Q3', options: ['A', 'B'], answerIndex: 0, explanation: 'E3' },
        ],
      }),
    });
    const okQuiz = await fetch(`${baseUrl}/api/learning/quiz`, {
      method: 'POST',
      headers: { ...headers, Origin: 'https://app.careeros.example' },
      body: JSON.stringify({ skill: 'TypeScript' }),
    });
    expect(okQuiz.status).toBe(200);
    expect(okQuiz.headers.get('access-control-allow-origin')).toBe('https://app.careeros.example');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('5b) legacy service origin requires exact APP_ORIGIN match even with Sec-Fetch-Site: same-origin and rejects official origin when configured for legacy', async () => {
    const { headers } = await newCookieJar();
    const legacyOrigin = 'https://careeros-c72u.onrender.com';
    const officialOrigin = 'https://careeros-1-ebek.onrender.com';
    const prevAppOrigin = process.env.APP_ORIGIN;

    try {
      // Only official origin configured: exact same-origin request to legacy origin must 403 with 0 model calls
      process.env.APP_ORIGIN = officialOrigin;
      const legacyRejected = await fetch(`${baseUrl}/api/learning/quiz`, {
        method: 'POST',
        headers: {
          ...headers,
          Origin: legacyOrigin,
          'Sec-Fetch-Site': 'same-origin',
        },
        body: JSON.stringify({ skill: 'TypeScript' }),
      });
      expect(legacyRejected.status).toBe(403);
      expect(await legacyRejected.json()).toEqual({ error: 'Untrusted request origin.' });
      expect(mockGenerateContent).toHaveBeenCalledTimes(0);

      // Legacy exact origin configured: same-origin legacy request must succeed (200) with 1 model call
      process.env.APP_ORIGIN = legacyOrigin;
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          questions: [
            { question: 'Q1', options: ['A', 'B'], answerIndex: 0, explanation: 'E1' },
            { question: 'Q2', options: ['A', 'B'], answerIndex: 1, explanation: 'E2' },
            { question: 'Q3', options: ['A', 'B'], answerIndex: 0, explanation: 'E3' },
          ],
        }),
      });
      const legacyAccepted = await fetch(`${baseUrl}/api/learning/quiz`, {
        method: 'POST',
        headers: {
          ...headers,
          Origin: legacyOrigin,
          'Sec-Fetch-Site': 'same-origin',
        },
        body: JSON.stringify({ skill: 'TypeScript' }),
      });
      expect(legacyAccepted.status).toBe(200);
      expect(legacyAccepted.headers.get('access-control-allow-origin')).toBe(legacyOrigin);
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);

      // From legacy configuration: official origin must be rejected (403) with no additional model call
      const officialRejected = await fetch(`${baseUrl}/api/learning/quiz`, {
        method: 'POST',
        headers: {
          ...headers,
          Origin: officialOrigin,
          'Sec-Fetch-Site': 'same-origin',
        },
        body: JSON.stringify({ skill: 'TypeScript' }),
      });
      expect(officialRejected.status).toBe(403);
      expect(await officialRejected.json()).toEqual({ error: 'Untrusted request origin.' });
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    } finally {
      if (prevAppOrigin !== undefined) process.env.APP_ORIGIN = prevAppOrigin;
      else delete process.env.APP_ORIGIN;
    }
  });

  it('6) malformed and expired cookies are rejected on protected routes, replaced on bootstrap without data import, and startup config validates 32-byte key', async () => {
    // Malformed percent-encoded cookie must not throw 500
    expect(parseCookies('careeros_sid=%E0%A4%A; extra=%ZZ')).toEqual({
      careeros_sid: '%E0%A4%A',
      extra: '%ZZ',
    });

    const malformedProtected = await fetch(`${baseUrl}/api/learning/quiz`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: 'careeros_sid=%E0%A4%A', Origin: baseUrl },
      body: JSON.stringify({ skill: 'React' }),
    });
    expect(malformedProtected.status).toBe(401);

    const malformedBootstrap = await fetch(`${baseUrl}/api/memory`, {
      headers: { Cookie: 'careeros_sid=%E0%A4%A' },
    });
    expect(malformedBootstrap.status).toBe(200);
    const malformedFresh = (await malformedBootstrap.json()) as { sessionId: string; resumeDraft: string };
    createdSessionIds.add(malformedFresh.sessionId);
    expect(malformedFresh.sessionId.startsWith('guest-')).toBe(true);
    expect(malformedFresh.resumeDraft).toBe('');

    // Seed an existing guest, then present an expired HMAC-signed cookie for that guest ID
    const { headers: validHeaders, mem: seededMem } = await newCookieJar();
    await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: validHeaders,
      body: JSON.stringify({
        expectedRevision: seededMem.revision,
        expectedGeneration: seededMem.generation,
        resumeDraft: 'Private old draft',
      }),
    });

    const expiredToken = signCustomToken(seededMem.sessionId, Date.now() - 10_000);
    expect(verifySessionToken(expiredToken)).toBeNull();

    const expiredProtected = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: `careeros_sid=${expiredToken}`, Origin: baseUrl },
      body: JSON.stringify({ expectedRevision: 1, resumeDraft: 'Overwrite' }),
    });
    expect(expiredProtected.status).toBe(401);

    const expiredBootstrap = await fetch(`${baseUrl}/api/memory`, {
      headers: { Cookie: `careeros_sid=${expiredToken}` },
    });
    expect(expiredBootstrap.status).toBe(200);
    const replacedMem = (await expiredBootstrap.json()) as { sessionId: string; resumeDraft: string };
    createdSessionIds.add(replacedMem.sessionId);
    expect(replacedMem.sessionId).not.toBe(seededMem.sessionId);
    expect(replacedMem.resumeDraft).toBe('');

    // Startup production SESSION_SIGNING_KEY validation
    const prevEnv = process.env.NODE_ENV;
    const prevKey = process.env.SESSION_SIGNING_KEY;
    try {
      process.env.NODE_ENV = 'production';

      delete process.env.SESSION_SIGNING_KEY;
      expect(() => getSigningKey()).toThrow();

      process.env.SESSION_SIGNING_KEY = 'short-key';
      expect(() => getSigningKey()).toThrow();

      // 32 hex chars = only 16 random bytes -> rejected
      process.env.SESSION_SIGNING_KEY = crypto.randomBytes(16).toString('hex');
      expect(() => getSigningKey()).toThrow();

      // Low-entropy repeated char -> rejected
      process.env.SESSION_SIGNING_KEY = 'a'.repeat(64);
      expect(() => getSigningKey()).toThrow();

      // 32 random bytes hex & base64url -> accepted
      const validHex = crypto.randomBytes(32).toString('hex');
      process.env.SESSION_SIGNING_KEY = validHex;
      expect(getSigningKey()).toBe(validHex);

      const validB64 = crypto.randomBytes(32).toString('base64url');
      process.env.SESSION_SIGNING_KEY = validB64;
      expect(getSigningKey()).toBe(validB64);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevKey !== undefined) process.env.SESSION_SIGNING_KEY = prevKey;
      else delete process.env.SESSION_SIGNING_KEY;
    }
  });

  it('7) rate limits ignore x-session-id, enforce verified-guest AI quota + global bound + bootstrap bound, and keep /api/health cheap', async () => {
    const { headers: guestAHeaders } = await newCookieJar();
    const { headers: guestBHeaders } = await newCookieJar();

    // Guest A rotates spoofed x-session-id headers -> still blocked after 20 requests!
    for (let i = 0; i < 20; i++) {
      const res = await fetch(`${baseUrl}/api/supervisor`, {
        method: 'POST',
        headers: { ...guestAHeaders, 'x-session-id': `spoof-${i}` },
        body: JSON.stringify({ message: '' }),
      });
      expect(res.status).toBe(400);
    }
    const guestABlocked = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers: { ...guestAHeaders, 'x-session-id': 'spoof-fresh-bypass' },
      body: JSON.stringify({ message: '' }),
    });
    expect(guestABlocked.status).toBe(429);

    // Guest B on the same IP still has independent verified-guest AI quota
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        questions: [
          { question: 'Q1', options: ['A', 'B'], answerIndex: 0, explanation: 'E1' },
          { question: 'Q2', options: ['A', 'B'], answerIndex: 1, explanation: 'E2' },
          { question: 'Q3', options: ['A', 'B'], answerIndex: 0, explanation: 'E3' },
        ],
      }),
    });
    const guestBOk = await fetch(`${baseUrl}/api/learning/quiz`, {
      method: 'POST',
      headers: guestBHeaders,
      body: JSON.stringify({ skill: 'Node.js' }),
    });
    expect(guestBOk.status).toBe(200);

    // Exhaust remaining global AI bound (45) from Guest B
    let hitGlobal429 = false;
    for (let i = 0; i < 25; i++) {
      const res = await fetch(`${baseUrl}/api/supervisor`, {
        method: 'POST',
        headers: guestBHeaders,
        body: JSON.stringify({ message: '' }),
      });
      if (res.status === 429) {
        hitGlobal429 = true;
        break;
      }
    }
    expect(hitGlobal429).toBe(true);

    // Bootstrap admission limiter caps cookie-less session creation
    let hitBootstrap429 = false;
    for (let i = 0; i < 35; i++) {
      const res = await fetch(`${baseUrl}/api/memory`);
      if (res.status === 200) {
        const m = (await res.json()) as { sessionId: string };
        createdSessionIds.add(m.sessionId);
      } else if (res.status === 429) {
        hitBootstrap429 = true;
        break;
      }
    }
    expect(hitBootstrap429).toBe(true);

    // /api/health remains cheap and returns 200 with zero Gemini calls even when limiters are saturated
    const geminiCallsBeforeHealth = mockGenerateContent.mock.calls.length;
    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);
    expect(mockGenerateContent.mock.calls.length).toBe(geminiCallsBeforeHealth);
  });
});
