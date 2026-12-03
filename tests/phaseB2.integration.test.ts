import { describe, it, expect, beforeAll, vi } from 'vitest';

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

let baseUrl: string;

beforeAll(async () => {
  process.env.PORT = '19422';
  process.env.GOOGLE_API_KEY = 'test-key-b2';
  await import('../server/index.js');
  await new Promise((r) => setTimeout(r, 150));
  baseUrl = 'http://127.0.0.1:19422';
});

async function newCookieJar() {
  const res = await fetch(`${baseUrl}/api/memory`);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0] || '';
  const mem = (await res.json()) as { revision: number };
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
        body: JSON.stringify({ resumeDraft: 'Winner', expectedRevision: m1.revision }),
      }),
      fetch(`${baseUrl}/api/memory`, {
        method: 'PUT',
        headers: h,
        body: JSON.stringify({ resumeDraft: 'Loser', expectedRevision: m1.revision }),
      }),
    ]);
    const statuses = [w1.status, w2.status].sort();
    expect(statuses).toEqual([200, 409]);
  });

  it('T11, T17, T20, T21: invalid schedule produces no proposalId; valid proposal applies once; reset invalidates', async () => {
    const { headers: h } = await newCookieJar();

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
      headers: h,
      body: JSON.stringify({ message: '30 min/day' }),
    });
    expect(badSup.status).toBe(200);
    const badBody = (await badSup.json()) as { proposalId?: string };
    expect(badBody.proposalId).toBeUndefined();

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
      headers: h,
      body: JSON.stringify({ message: 'I started an internship, 30 min/day' }),
    });
    expect(goodSup.status).toBe(200);
    const goodBody = (await goodSup.json()) as { proposalId: string; baseRevision: number };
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
    const dupBody = (await apply2.json()) as { alreadyApplied?: boolean; memory: { revision: number } };
    expect(dupBody.alreadyApplied).toBe(true);
    expect(dupBody.memory.revision).toBe(appliedMem.memory.revision);

    // T21: Reset invalidates existing proposal
    await fetch(`${baseUrl}/api/memory`, { method: 'DELETE', headers: h });
    const afterReset = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ proposalId: goodBody.proposalId, expectedRevision: appliedMem.memory.revision }),
    });
    expect(afterReset.status).toBe(404);
  });
});
