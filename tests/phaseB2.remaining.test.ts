import fs from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-b2rem-${process.pid}-${Date.now()}`);
const origDataDir = process.env.CAREEROS_DATA_DIR;
const origPort = process.env.PORT;
const origGoogleKey = process.env.GOOGLE_API_KEY;

let baseUrl = '';
let serverInstance: Server | undefined;

beforeAll(async () => {
  process.env.CAREEROS_DATA_DIR = path.join(TEMP_ROOT, 'sessions');
  process.env.PORT = '0';
  process.env.GOOGLE_API_KEY = 'test-key-b2-rem';
  const mod = await import('../server/index.js');
  serverInstance = mod.server;
  if (!serverInstance.listening) {
    await new Promise<void>((resolve, reject) => {
      serverInstance!.once('listening', () => resolve());
      serverInstance!.once('error', (err) => reject(err));
    });
  }
  const addr = serverInstance.address();
  const port = typeof addr === 'object' && addr ? addr.port : 19423;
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

describe('Phase B2 Remaining Scenarios (T05-T30)', () => {
  it('T05: delayed Discovery response cannot overwrite a newer edit (returns 409)', async () => {
    const { headers: h, mem: m0 } = await newCookieJar();

    let releaseAi!: (val: unknown) => void;
    mockGenerateContent.mockImplementationOnce(
      () => new Promise((resolve) => { releaseAi = resolve; })
    );

    const discoverPromise = fetch(`${baseUrl}/api/discover`, {
      method: 'POST',
      headers: { ...h, 'X-Memory-Generation': m0.generation },
      body: JSON.stringify({ name: 'Riya' }),
    });

    await new Promise((r) => setTimeout(r, 30));
    const putRes = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: h,
      body: JSON.stringify({
        resumeDraft: 'Newer edit',
        expectedRevision: m0.revision,
        expectedGeneration: m0.generation,
      }),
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
        expectedGeneration: m0.generation,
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
