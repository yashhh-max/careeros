import fs from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-api-${process.pid}-${Date.now()}`);
const origDataDir = process.env.CAREEROS_DATA_DIR;
const origPort = process.env.PORT;
const origGoogleKey = process.env.GOOGLE_API_KEY;

let BASE_URL = '';
let serverInstance: Server | undefined;

async function newCookieJar() {
  const res = await fetch(`${BASE_URL}/api/memory`);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0] || '';
  const mem = (await res.json()) as {
    sessionId: string;
    resumeDraft: string;
    revision: number;
    generation: string;
  };
  return { headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: BASE_URL }, mem };
}

describe('CareerOS API', () => {
  beforeAll(async () => {
    process.env.CAREEROS_DATA_DIR = path.join(TEMP_ROOT, 'sessions');
    process.env.PORT = '0';
    process.env.GOOGLE_API_KEY = 'test-key-api';
    const mod = await import('../server/index.js');
    serverInstance = mod.server;
    if (!serverInstance.listening) {
      await new Promise<void>((resolve, reject) => {
        serverInstance!.once('listening', () => resolve());
        serverInstance!.once('error', (err) => reject(err));
      });
    }
    const addr = serverInstance.address();
    const port = typeof addr === 'object' && addr ? addr.port : 19421;
    BASE_URL = `http://127.0.0.1:${port}`;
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

  it('GET /api/health returns ok status', async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; timestamp: string };
    expect(body.status).toBe('ok');
    expect(typeof body.timestamp).toBe('string');
  });

  it('supports memory persistence, session isolation, and reset via /api/memory', async () => {
    const { headers: headersA, mem: memA1 } = await newCookieJar();
    const { headers: headersB } = await newCookieJar();

    expect(memA1.resumeDraft).toBe('');

    const missingRev = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({ resumeDraft: 'Built CareerOS' }),
    });
    expect(missingRev.status).toBe(400);

    const putA = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({
        resumeDraft: 'Built CareerOS',
        expectedRevision: memA1.revision,
        expectedGeneration: memA1.generation,
      }),
    });
    expect(putA.status).toBe(200);
    const updatedA = (await putA.json()) as { resumeDraft: string; revision: number; generation: string };
    expect(updatedA.resumeDraft).toBe('Built CareerOS');
    expect(updatedA.revision).toBe(memA1.revision + 1);

    const stalePut = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({
        resumeDraft: 'Stale',
        expectedRevision: memA1.revision,
        expectedGeneration: memA1.generation,
      }),
    });
    expect(stalePut.status).toBe(409);

    const getB = await fetch(`${BASE_URL}/api/memory`, { headers: headersB });
    expect(getB.status).toBe(200);
    const memB = (await getB.json()) as { resumeDraft: string };
    expect(memB.resumeDraft).toBe('');

    const delA = await fetch(`${BASE_URL}/api/memory`, {
      method: 'DELETE',
      headers: { ...headersA, 'X-Memory-Generation': updatedA.generation },
    });
    expect(delA.status).toBe(200);
    const resetA = (await delA.json()) as { resumeDraft: string };
    expect(resetA.resumeDraft).toBe('');
  });

  it('rejects PUT /api/memory with 409 and no mutation on same revision with stale generation, then succeeds after refreshing generation', async () => {
    const { headers, mem: initialMem } = await newCookieJar();
    const sessionFile = path.join(process.env.CAREEROS_DATA_DIR!, `${initialMem.sessionId}.json`);
    fs.writeFileSync(sessionFile, '{corrupt json', 'utf-8');

    const recoverRes = await fetch(`${BASE_URL}/api/memory/recover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirmRecover: true }),
    });
    expect(recoverRes.status).toBe(200);
    const recovered = (await recoverRes.json()) as {
      memory: { revision: number; generation: string; resumeDraft: string };
      quarantined: boolean;
    };
    expect(recovered.quarantined).toBe(true);
    expect(recovered.memory.revision).toBe(initialMem.revision);
    expect(recovered.memory.generation).not.toBe(initialMem.generation);

    const staleGenPut = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        resumeDraft: 'Should not overwrite recovered session',
        expectedRevision: recovered.memory.revision,
        expectedGeneration: initialMem.generation,
      }),
    });
    expect(staleGenPut.status).toBe(409);
    const conflictBody = (await staleGenPut.json()) as { error: string; currentRevision: number };
    expect(conflictBody.error).toBe('REVISION_CONFLICT');
    expect(conflictBody.currentRevision).toBe(recovered.memory.revision);

    const afterConflictGet = await fetch(`${BASE_URL}/api/memory`, { headers });
    expect(afterConflictGet.status).toBe(200);
    const refreshedMem = (await afterConflictGet.json()) as {
      resumeDraft: string;
      revision: number;
      generation: string;
    };
    expect(refreshedMem.resumeDraft).toBe('');
    expect(refreshedMem.revision).toBe(recovered.memory.revision);
    expect(refreshedMem.generation).toBe(recovered.memory.generation);

    const freshGenPut = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        resumeDraft: 'Saved with refreshed generation',
        expectedRevision: refreshedMem.revision,
        expectedGeneration: refreshedMem.generation,
      }),
    });
    expect(freshGenPut.status).toBe(200);
    const savedMem = (await freshGenPut.json()) as {
      resumeDraft: string;
      revision: number;
      generation: string;
    };
    expect(savedMem.resumeDraft).toBe('Saved with refreshed generation');
    expect(savedMem.revision).toBe(refreshedMem.revision + 1);
    expect(savedMem.generation).toBe(refreshedMem.generation);
  });

  it('maintains legacy compatibility for sessions without stored generation when expectedGeneration is omitted or "legacy"', async () => {
    const { headers, mem } = await newCookieJar();
    const sessionFile = path.join(process.env.CAREEROS_DATA_DIR!, `${mem.sessionId}.json`);
    const stored = JSON.parse(fs.readFileSync(sessionFile, 'utf-8')) as Record<string, unknown>;
    delete stored.generation;
    fs.writeFileSync(sessionFile, JSON.stringify(stored, null, 2), 'utf-8');

    const legacyGet = await fetch(`${BASE_URL}/api/memory`, { headers });
    expect(legacyGet.status).toBe(200);
    const legacyMem = (await legacyGet.json()) as { revision: number; generation: string; resumeDraft: string };
    expect(legacyMem.revision).toBe(mem.revision);
    expect(legacyMem.generation).toBe('legacy');

    const wrongGenPut = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        resumeDraft: 'Rejected wrong generation',
        expectedRevision: legacyMem.revision,
        expectedGeneration: mem.generation,
      }),
    });
    expect(wrongGenPut.status).toBe(409);

    const afterReject = await fetch(`${BASE_URL}/api/memory`, { headers });
    expect(((await afterReject.json()) as { resumeDraft: string }).resumeDraft).toBe('');

    const omittedGenPut = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        resumeDraft: 'Legacy omitted generation',
        expectedRevision: legacyMem.revision,
      }),
    });
    expect(omittedGenPut.status).toBe(200);
    const updated1 = (await omittedGenPut.json()) as {
      resumeDraft: string;
      revision: number;
      generation: string;
    };
    expect(updated1.resumeDraft).toBe('Legacy omitted generation');
    expect(updated1.revision).toBe(legacyMem.revision + 1);
    expect(updated1.generation).toBe('legacy');

    const explicitLegacyPut = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        resumeDraft: 'Legacy explicit generation',
        expectedRevision: updated1.revision,
        expectedGeneration: 'legacy',
      }),
    });
    expect(explicitLegacyPut.status).toBe(200);
    const updated2 = (await explicitLegacyPut.json()) as {
      resumeDraft: string;
      revision: number;
      generation: string;
    };
    expect(updated2.resumeDraft).toBe('Legacy explicit generation');
    expect(updated2.revision).toBe(updated1.revision + 1);
    expect(updated2.generation).toBe('legacy');
  });

  it('POST /api/discover rejects invalid profile input with 400', async () => {
    const { headers, mem } = await newCookieJar();
    const res = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': mem.generation },
      body: JSON.stringify({ stage: 'InvalidStage' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Invalid profile input');
  });

  it('rejects invalid payloads on AI endpoints', async () => {
    const { headers, mem } = await newCookieJar();
    const selectRes = await fetch(`${BASE_URL}/api/select-career`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': mem.generation },
      body: JSON.stringify({ careerTitle: 'A' }),
    });
    expect(selectRes.status).toBe(400);

    const quizRes = await fetch(`${BASE_URL}/api/learning/quiz`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': mem.generation },
      body: JSON.stringify({ skill: '' }),
    });
    expect(quizRes.status).toBe(400);
  });

  it('sets rate-limit headers and enforces 429 on AI endpoints after 20 requests per verified guest', async () => {
    const { headers, mem } = await newCookieJar();
    for (let i = 0; i < 20; i++) {
      const res = await fetch(`${BASE_URL}/api/supervisor`, {
        method: 'POST',
        headers: { ...headers, 'X-Memory-Generation': mem.generation },
        body: JSON.stringify({ message: '' }),
      });
      expect(res.status).toBe(400);
    }
    const blocked = await fetch(`${BASE_URL}/api/supervisor`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': mem.generation },
      body: JSON.stringify({ message: '' }),
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
  });
});
