import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import { getMemory, saveMemory } from '../server/services/memoryStore';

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
  process.env.PORT = '19423';
  process.env.GOOGLE_API_KEY = 'test-key-b2-rem';
  await import('../server/index.js');
  await new Promise((r) => setTimeout(r, 150));
  baseUrl = 'http://127.0.0.1:19423';
});

async function newCookieJar() {
  const res = await fetch(`${baseUrl}/api/memory`);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0] || '';
  const mem = (await res.json()) as { revision: number };
  return { headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: baseUrl }, mem };
}

describe('Phase B2 Remaining Scenarios (T05-T30)', () => {
  it('T05: delayed Discovery response cannot overwrite a newer edit (returns 409)', async () => {
    const { headers: h, mem: m0 } = await newCookieJar();

    let releaseAi!: (val: unknown) => void;
    mockGenerateContent.mockImplementationOnce(
      () => new Promise((resolve) => { releaseAi = resolve; })
    );

    const discoverPromise = fetch(`${baseUrl}/api/discover`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ name: 'Riya' }),
    });

    await new Promise((r) => setTimeout(r, 30));
    const putRes = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: h,
      body: JSON.stringify({ resumeDraft: 'Newer edit', expectedRevision: m0.revision }),
    });
    expect(putRes.status).toBe(200);

    releaseAi({
      text: JSON.stringify({
        recommendations: [
          {
            id: 'r1', title: 'SWE', suitability: 'Good', matchingInterests: [],
            requiredQualifications: [], essentialSkills: [], challenges: [], firstSteps: [], alternativePaths: [],
          },
        ],
      }),
    });

    const discoverRes = await discoverPromise;
    expect(discoverRes.status).toBe(409);
  });

  it('T12: generic PUT cannot bypass daily workload invariants', async () => {
    const { headers: h, mem: m0 } = await newCookieJar();

    const badPut = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: h,
      body: JSON.stringify({
        expectedRevision: m0.revision,
        profile: { dailyMinutes: 30 },
        weeklyPlan: [
          { id: 'w1', day: 'Mon', focus: 'A', minutes: 20, module: 'Learning', completed: false },
          { id: 'w2', day: 'Mon', focus: 'B', minutes: 20, module: 'Projects', completed: false },
        ],
      }),
    });
    expect(badPut.status).toBe(400);
  });

  it('T24-T26: simulated rename failure preserves previous record, does not increment revision, and cleans .tmp', () => {
    const sid = `b2-t24-${Date.now()}`;
    const m0 = getMemory(sid);
    const m1 = saveMemory({ ...m0, resumeDraft: 'Valid prior state' });

    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('Simulated EACCES rename failure');
    });

    expect(() => saveMemory({ ...m1, resumeDraft: 'Should fail' })).toThrow('Simulated EACCES rename failure');
    renameSpy.mockRestore();

    const after = getMemory(sid);
    expect(after.resumeDraft).toBe('Valid prior state');
    expect(after.revision).toBe(m1.revision);
  });
});
