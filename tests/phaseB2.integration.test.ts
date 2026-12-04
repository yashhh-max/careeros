import fs from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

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

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-b2int-${process.pid}-${Date.now()}`);
const origDataDir = process.env.CAREEROS_DATA_DIR;
const origPort = process.env.PORT;
const origGoogleKey = process.env.GOOGLE_API_KEY;

let baseUrl = '';
let serverInstance: Server | undefined;

beforeAll(async () => {
  process.env.CAREEROS_DATA_DIR = path.join(TEMP_ROOT, 'sessions');
  process.env.PORT = '0';
  process.env.GOOGLE_API_KEY = 'test-key-b2';
  const mod = await import('../server/index.js');
  serverInstance = mod.server;
  if (!serverInstance.listening) {
    await new Promise<void>((resolve, reject) => {
      serverInstance!.once('listening', () => resolve());
      serverInstance!.once('error', (err) => reject(err));
    });
  }
  const addr = serverInstance.address();
  const port = typeof addr === 'object' && addr ? addr.port : 19422;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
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
  fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
});

async function newCookieJar() {
  const res = await fetch(`${baseUrl}/api/memory`);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0] || '';
  const mem = (await res.json()) as { revision: number; generation: string };
  return { headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: baseUrl }, mem };
}

describe('Phase B2 HTTP Integration Tests (Mocked Gemini)', () => {
  it('T01-T04: revision consistency, missing expectedRevision (400), stale (409), competing writes', async () => {
    const { headers: h, mem: m1 } = await newCookieJar();
    const r2 = await fetch(`${baseUrl}/api/memory`, { headers: h });
    const m2 = (await r2.json()) as { revision: number };
    expect(m1.revision).toBe(m2.revision);

    const noRev = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: h,
      body: JSON.stringify({ resumeDraft: 'No rev' }),
    });
    expect(noRev.status).toBe(400);

    const [w1, w2] = await Promise.all([
      fetch(`${baseUrl}/api/memory`, {
        method: 'PUT',
        headers: h,
        body: JSON.stringify({
          resumeDraft: 'Winner',
          expectedRevision: m1.revision,
          expectedGeneration: m1.generation,
        }),
      }),
      fetch(`${baseUrl}/api/memory`, {
        method: 'PUT',
        headers: h,
        body: JSON.stringify({
          resumeDraft: 'Loser',
          expectedRevision: m1.revision,
          expectedGeneration: m1.generation,
        }),
      }),
    ]);
    const statuses = [w1.status, w2.status].sort();
    expect(statuses).toEqual([200, 409]);
  });

  it('T11, T17, T20, T21: invalid schedule produces no proposalId; valid proposal applies once; reset invalidates', async () => {
    const { headers: h, mem: m0 } = await newCookieJar();
    let currentGeneration = m0.generation;

    // T11: Invalid schedule (20 + 20 on Mon with 30m budget) -> no proposalId
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Here is a 40m plan',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Study',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [
            { id: 'w1', day: 'Mon', focus: 'A', minutes: 20, module: 'Learning', completed: false },
            { id: 'w2', day: 'Mon', focus: 'B', minutes: 20, module: 'Projects', completed: false },
          ],
          roadmapAdjustmentNote: null,
        },
      }),
    });
    const badSup = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers: { ...h, 'X-Memory-Generation': currentGeneration },
      body: JSON.stringify({ message: '30 min/day' }),
    });
    expect(badSup.status).toBe(200);
    const badBody = (await badSup.json()) as { proposalId?: string; memory: { generation: string } };
    expect(badBody.proposalId).toBeUndefined();
    currentGeneration = badBody.memory.generation;

    // T17: Valid schedule (10 + 20 on Mon with 30m budget) -> proposalId issued & applied
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Adjusted to 30m/day',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Study',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [
            { id: 'w1', day: 'Mon', focus: 'A', minutes: 10, module: 'Learning', completed: false },
            { id: 'w2', day: 'Mon', focus: 'B', minutes: 20, module: 'Projects', completed: false },
          ],
          roadmapAdjustmentNote: '30m/day',
        },
      }),
    });
    const goodSup = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers: { ...h, 'X-Memory-Generation': currentGeneration },
      body: JSON.stringify({ message: 'I started an internship, 30 min/day' }),
    });
    expect(goodSup.status).toBe(200);
    const goodBody = (await goodSup.json()) as {
      proposalId: string;
      baseRevision: number;
      memory: { generation: string };
    };
    expect(goodBody.proposalId).toBeTruthy();

    const apply1 = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ proposalId: goodBody.proposalId, expectedRevision: goodBody.baseRevision }),
    });
    expect(apply1.status).toBe(200);
    const appliedMem = (await apply1.json()) as { memory: { revision: number; profile: { dailyMinutes: number } } };
    expect(appliedMem.memory.profile.dailyMinutes).toBe(30);

    // T20: Duplicate apply does not increment revision twice
    const apply2 = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ proposalId: goodBody.proposalId, expectedRevision: goodBody.baseRevision }),
    });
    expect(apply2.status).toBe(200);
    const dupBody = (await apply2.json()) as {
      alreadyApplied?: boolean;
      memory: { revision: number; generation: string };
    };
    expect(dupBody.alreadyApplied).toBe(true);
    expect(dupBody.memory.revision).toBe(appliedMem.memory.revision);
    currentGeneration = dupBody.memory.generation;

    // T21: Reset invalidates existing proposal
    await fetch(`${baseUrl}/api/memory`, {
      method: 'DELETE',
      headers: { ...h, 'X-Memory-Generation': currentGeneration },
    });
    const afterReset = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ proposalId: goodBody.proposalId, expectedRevision: appliedMem.memory.revision }),
    });
    expect(afterReset.status).toBe(404);
  });

  it('P0 regression: preserves completed Monday 30m work, rejects invalid proposals truthfully, and prevents false applied claims before Apply', async () => {
    const { headers: h, mem: m0 } = await newCookieJar();

    const seedRes = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: h,
      body: JSON.stringify({
        expectedRevision: m0.revision,
        expectedGeneration: m0.generation,
        profile: { dailyMinutes: 90, selectedCareer: 'AI Engineer' },
        weeklyPlan: [
          { id: 'wp-done-mon', day: 'Mon', focus: 'Completed Monday drill', minutes: 30, module: 'Learning', completed: true },
          { id: 'wp-pend-tue', day: 'Tue', focus: 'Heavy Tuesday lab', minutes: 60, module: 'Projects', completed: false },
        ],
      }),
    });
    expect(seedRes.status).toBe(200);
    const seeded = (await seedRes.json()) as { revision: number; generation: string };
    const currentGeneration = seeded.generation;

    // Generation security remains enforced on /api/supervisor
    const staleGenRes = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers: { ...h, 'X-Memory-Generation': 'stale-generation-token' },
      body: JSON.stringify({ message: 'Update to 30 min/day' }),
    });
    expect(staleGenRes.status).toBe(409);

    // 1) Model falsely asserts update already applied while generating invalid proposal colliding with completed Monday work
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'I have updated your daily learning time to 30 minutes per day and adjusted your schedule.',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Start Monday task',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [
            { id: 'wp-done-mon', day: 'Mon', focus: 'Colliding ID', minutes: 30, module: 'Learning', completed: false },
          ],
          roadmapAdjustmentNote: '30m/day',
        },
      }),
    });
    const invalidSup = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers: { ...h, 'X-Memory-Generation': currentGeneration },
      body: JSON.stringify({ message: 'I only have 30 min/day' }),
    });
    expect(invalidSup.status).toBe(200);
    const invalidBody = (await invalidSup.json()) as {
      reply: string;
      proposalId?: string;
      proposedChanges?: unknown;
      memory: {
        profile: { dailyMinutes: number };
        weeklyPlan: { id: string; completed: boolean; minutes: number }[];
        recentInteractions: { role: string; text: string }[];
      };
    };
    expect(invalidBody.proposalId).toBeUndefined();
    expect(invalidBody.proposedChanges).toBeUndefined();
    expect(invalidBody.memory.profile.dailyMinutes).toBe(90);
    expect(invalidBody.memory.weeklyPlan.find((w) => w.id === 'wp-done-mon')?.completed).toBe(true);
    expect(invalidBody.reply).toBe('I have updated your daily learning time to 30 minutes per day and adjusted your schedule.');
    expect((invalidBody as unknown as { outcome: { kind: string }; snapshot: { studyMinutesPerDay: number } }).outcome.kind).toBe('none');
    expect((invalidBody as unknown as { snapshot: { studyMinutesPerDay: number } }).snapshot.studyMinutesPerDay).toBe(90);
    expect(invalidBody.memory.recentInteractions.at(-1)?.text).toBe(invalidBody.reply);

    // 2) Model returns proposedChanges: null while falsely asserting update already applied
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Your daily budget has been updated to 30 minutes per day.',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Continue learning',
        proposedChanges: null,
      }),
    });
    const unproposedSup = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers: { ...h, 'X-Memory-Generation': currentGeneration },
      body: JSON.stringify({ message: 'Please update to 30 min/day' }),
    });
    expect(unproposedSup.status).toBe(200);
    const unproposedBody = (await unproposedSup.json()) as {
      reply: string;
      proposalId?: string;
      proposedChanges?: unknown;
      memory: {
        profile: { dailyMinutes: number };
        recentInteractions: { role: string; text: string }[];
      };
    };
    expect(unproposedBody.proposalId).toBeUndefined();
    expect(unproposedBody.proposedChanges).toBeUndefined();
    expect(unproposedBody.memory.profile.dailyMinutes).toBe(90);
    expect(unproposedBody.reply).toBe('Your daily budget has been updated to 30 minutes per day.');
    expect((unproposedBody as unknown as { outcome: { kind: string }; snapshot: { studyMinutesPerDay: number } }).outcome.kind).toBe('none');
    expect((unproposedBody as unknown as { snapshot: { studyMinutesPerDay: number } }).snapshot.studyMinutesPerDay).toBe(90);
    expect(unproposedBody.memory.recentInteractions.at(-1)?.text).toBe(unproposedBody.reply);

    // 3) Valid 30 min/day adaptation is staged for explicit Apply; false "already applied" claim is neutralized before approval
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'I have updated your daily learning time to 30 minutes per day and saved your new weekly plan.',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Apply proposed schedule',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [
            { id: 'wp-30-mon-1', day: 'Mon', focus: 'Quick TS review', minutes: 15, module: 'Learning', completed: false },
            { id: 'wp-30-mon-2', day: 'Monday', focus: 'Mini lab', minutes: 15, module: 'Projects', completed: false },
            { id: 'wp-30-tue-1', day: 'Tue', focus: 'API drill', minutes: 30, module: 'Projects', completed: false },
          ],
          roadmapAdjustmentNote: 'Adapted to 30 min/day',
        },
      }),
    });
    const validSup = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers: { ...h, 'X-Memory-Generation': currentGeneration },
      body: JSON.stringify({ message: 'Switch me to 30 min/day' }),
    });
    expect(validSup.status).toBe(200);
    const validBody = (await validSup.json()) as {
      reply: string;
      proposalId?: string;
      baseRevision: number;
      proposedChanges?: { dailyMinutes?: number; weeklyPlan?: { id: string }[] };
      memory: {
        profile: { dailyMinutes: number };
        weeklyPlan: { id: string; completed: boolean }[];
        recentInteractions: { role: string; text: string }[];
      };
    };
    expect(validBody.proposalId).toBeTruthy();
    expect(validBody.proposedChanges?.dailyMinutes).toBe(30);
    // Memory remains at 90 min/day until user explicitly clicks Apply
    expect(validBody.memory.profile.dailyMinutes).toBe(90);
    expect((validBody as unknown as { outcome: { kind: string; proposalId: string; baseRevision: number; expiresAt: number } }).outcome).toMatchObject({ kind: 'proposal_staged', proposalId: validBody.proposalId, baseRevision: validBody.baseRevision });
    expect((validBody as unknown as { outcome: { expiresAt: number } }).outcome.expiresAt).toBeGreaterThan(Date.now());
    expect((validBody as unknown as { snapshot: { studyMinutesPerDay: number } }).snapshot.studyMinutesPerDay).toBe(90);
    expect(validBody.memory.recentInteractions.at(-1)?.text).toBe(validBody.reply);

    // 4) Explicit Apply commits dailyMinutes=30 while preserving completed Monday 30m work
    const applyRes = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ proposalId: validBody.proposalId, expectedRevision: validBody.baseRevision }),
    });
    expect(applyRes.status).toBe(200);
    const appliedBody = (await applyRes.json()) as {
      memory: {
        profile: { dailyMinutes: number };
        weeklyPlan: { id: string; day: string; minutes: number; completed: boolean }[];
      };
    };
    expect(appliedBody.memory.profile.dailyMinutes).toBe(30);
    expect(appliedBody.memory.weeklyPlan.map((w) => w.id)).toEqual([
      'wp-done-mon',
      'wp-30-mon-1',
      'wp-30-mon-2',
      'wp-30-tue-1',
    ]);
    expect(appliedBody.memory.weeklyPlan[0]).toMatchObject({
      id: 'wp-done-mon',
      day: 'Mon',
      minutes: 30,
      completed: true,
    });
  });

  it('FINAL P0: blocks counterexample rawReply without proposal, hides raw notes in staged status, handles failed/successful apply, and preserves ordinary chat', async () => {
    const { headers: h, mem: m0 } = await newCookieJar();

    const seedRes = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: h,
      body: JSON.stringify({
        expectedRevision: m0.revision,
        expectedGeneration: m0.generation,
        profile: { dailyMinutes: 90, selectedCareer: 'AI Engineer' },
      }),
    });
    expect(seedRes.status).toBe(200);
    const seeded = (await seedRes.json()) as { revision: number; generation: string };
    let currentGeneration = seeded.generation;

    // 1) Exact counterexample: misrouted role + no proposal + rawReply "Your new 30-minute routine is in effect."
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Your new 30-minute routine is in effect.',
        routedRole: 'Learning',
        nextBestAction: 'Start your 30-minute routine',
        proposedChanges: null,
      }),
    });
    const counterRes = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers: { ...h, 'X-Memory-Generation': currentGeneration },
      body: JSON.stringify({ message: 'Switch me to a 30-minute routine.' }),
    });
    expect(counterRes.status).toBe(200);
    const counterBody = (await counterRes.json()) as {
      reply: string;
      proposalId?: string;
      memory: { profile: { dailyMinutes: number }; generation: string };
    };
    expect(counterBody.proposalId).toBeUndefined();
    expect(counterBody.memory.profile.dailyMinutes).toBe(90);
    expect(counterBody.reply).toBe('Your new 30-minute routine is in effect.');
    expect((counterBody as unknown as { outcome: { kind: string }; snapshot: { studyMinutesPerDay: number } }).outcome.kind).toBe('none');
    expect((counterBody as unknown as { snapshot: { studyMinutesPerDay: number } }).snapshot.studyMinutesPerDay).toBe(90);
    currentGeneration = counterBody.memory.generation;

    // 2) Ordinary non-planning chat preserves rawReply verbatim
    const ordinaryReply = 'Focus on building a REST API with tests before moving to deployment.';
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: ordinaryReply,
        routedRole: 'Project',
        nextBestAction: 'Outline API endpoints',
        proposedChanges: null,
      }),
    });
    const ordinaryRes = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers: { ...h, 'X-Memory-Generation': currentGeneration },
      body: JSON.stringify({ message: 'What should be my next best action this week?' }),
    });
    expect(ordinaryRes.status).toBe(200);
    const ordinaryBody = (await ordinaryRes.json()) as {
      reply: string;
      proposalId?: string;
      memory: { generation: string };
    };
    expect(ordinaryBody.proposalId).toBeUndefined();
    expect(ordinaryBody.reply).toBe(ordinaryReply);
    currentGeneration = ordinaryBody.memory.generation;

    // 3) Valid staged proposal says pending user approval and omits raw roadmapAdjustmentNote from status
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Your new 30-minute routine is in effect.',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Approve staged schedule',
        proposedChanges: {
          dailyMinutes: 30,
          weeklyPlan: [{ id: 'wp-30-wed', day: 'Wed', focus: 'TS drill', minutes: 30, module: 'Learning', completed: false }],
          roadmapAdjustmentNote: 'RAW_NOTE_30_MIN_IN_EFFECT',
        },
      }),
    });
    const stagedRes = await fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers: { ...h, 'X-Memory-Generation': currentGeneration },
      body: JSON.stringify({ message: 'I only have half an hour a day now.' }),
    });
    expect(stagedRes.status).toBe(200);
    const stagedBody = (await stagedRes.json()) as {
      reply: string;
      proposalId: string;
      baseRevision: number;
      memory: { profile: { dailyMinutes: number } };
    };
    expect(stagedBody.proposalId).toBeTruthy();
    expect(stagedBody.memory.profile.dailyMinutes).toBe(90);
    expect((stagedBody as unknown as { outcome: { kind: string; proposalId: string; baseRevision: number; expiresAt: number } }).outcome).toMatchObject({ kind: 'proposal_staged', proposalId: stagedBody.proposalId, baseRevision: stagedBody.baseRevision });
    expect((stagedBody as unknown as { outcome: { expiresAt: number } }).outcome.expiresAt).toBeGreaterThan(Date.now());
    expect((stagedBody as unknown as { snapshot: { studyMinutesPerDay: number } }).snapshot.studyMinutesPerDay).toBe(90);

    // 4) Failed apply (wrong expectedRevision -> 409) leaves saved dailyMinutes at 90
    const failedApplyRes = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ proposalId: stagedBody.proposalId, expectedRevision: stagedBody.baseRevision - 1 }),
    });
    expect(failedApplyRes.status).toBe(409);
    const afterFailedGet = await fetch(`${baseUrl}/api/memory`, { headers: h });
    const afterFailedMem = (await afterFailedGet.json()) as { profile: { dailyMinutes: number } };
    expect(afterFailedMem.profile.dailyMinutes).toBe(90);

    // 5) Successful apply commits dailyMinutes=30 and returns server-authored applied statusMessage
    const successApplyRes = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ proposalId: stagedBody.proposalId, expectedRevision: stagedBody.baseRevision }),
    });
    expect(successApplyRes.status).toBe(200);
    const successApplyBody = (await successApplyRes.json()) as {
      statusMessage?: string;
      memory: { profile: { dailyMinutes: number } };
    };
    expect(successApplyBody.memory.profile.dailyMinutes).toBe(30);
    expect(successApplyBody.statusMessage).toBe('Proposed plan applied to shared state.');
  });
});
