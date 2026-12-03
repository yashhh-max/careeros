import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const TEST_PORT = 19421;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const DATA_DIR = path.resolve(process.cwd(), '.data', 'sessions');
const RUN_ID = `test-api-${Date.now()}`;
const createdSessions = new Set<string>();

function sessionHeader(suffix: string): Record<string, string> {
  const sid = `${RUN_ID}-${suffix}`;
  createdSessions.add(sid);
  return { 'x-session-id': sid };
}

beforeAll(async () => {
  process.env.PORT = String(TEST_PORT);
  await import('../server/index');
});

afterAll(() => {
  for (const sid of createdSessions) {
    const filePath = path.join(DATA_DIR, `${sid}.json`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }
});

describe('CareerOS API', () => {
  it('GET /api/health returns ok status', async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; timestamp: string; gemini: unknown };
    expect(body.status).toBe('ok');
    expect(typeof body.timestamp).toBe('string');
  });

  it('supports memory persistence, session isolation, and reset via /api/memory', async () => {
    const headersA = { ...sessionHeader('a'), 'Content-Type': 'application/json' };
    const headersB = sessionHeader('b');

    const getA1 = await fetch(`${BASE_URL}/api/memory`, { headers: headersA });
    expect(getA1.status).toBe(200);
    const memA1 = (await getA1.json()) as { sessionId: string; resumeDraft: string; revision: number };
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
      body: JSON.stringify({ resumeDraft: 'Built CareerOS', expectedRevision: memA1.revision }),
    });
    expect(putA.status).toBe(200);
    const updatedA = (await putA.json()) as { resumeDraft: string; revision: number };
    expect(updatedA.resumeDraft).toBe('Built CareerOS');
    expect(updatedA.revision).toBe(memA1.revision + 1);

    const stalePut = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({ resumeDraft: 'Stale', expectedRevision: memA1.revision }),
    });
    expect(stalePut.status).toBe(409);

    const getB = await fetch(`${BASE_URL}/api/memory`, { headers: headersB });
    expect(getB.status).toBe(200);
    const memB = (await getB.json()) as { resumeDraft: string };
    expect(memB.resumeDraft).toBe('');

    const delA = await fetch(`${BASE_URL}/api/memory`, { method: 'DELETE', headers: headersA });
    expect(delA.status).toBe(200);
    const resetA = (await delA.json()) as { resumeDraft: string };
    expect(resetA.resumeDraft).toBe('');
  });

  it('POST /api/discover rejects invalid profile input with 400', async () => {
    const res = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...sessionHeader('invalid-discover'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: 'InvalidStage' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Invalid profile input');
  });

  it('rejects invalid payloads on AI endpoints', async () => {
    const headers = { ...sessionHeader('invalid-ai'), 'Content-Type': 'application/json' };

    const selectRes = await fetch(`${BASE_URL}/api/select-career`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ careerTitle: 'A' }),
    });
    expect(selectRes.status).toBe(502);

    const quizRes = await fetch(`${BASE_URL}/api/learning/quiz`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ skill: '' }),
    });
    expect(quizRes.status).toBe(502);

    const oppRes = await fetch(`${BASE_URL}/api/opportunities/analyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'hi' }),
    });
    expect(oppRes.status).toBe(502);

    const profileRes = await fetch(`${BASE_URL}/api/profile/ai`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'invalid-mode' }),
    });
    expect(profileRes.status).toBe(502);

    const jobRes = await fetch(`${BASE_URL}/api/jobs/analyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ role: 'SWE', company: 'Acme', jdText: 'short' }),
    });
    expect(jobRes.status).toBe(502);

    const supRes = await fetch(`${BASE_URL}/api/supervisor`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message: '' }),
    });
    expect(supRes.status).toBe(400);
  });

  it('sets rate-limit headers and enforces 429 on AI endpoints after 20 requests', async () => {
    const rlHeaders = { ...sessionHeader('rate-limit'), 'Content-Type': 'application/json' };

    const healthRes = await fetch(`${BASE_URL}/api/health`, { headers: rlHeaders });
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-ratelimit-limit')).toBe('120');
    expect(Number(healthRes.headers.get('x-ratelimit-remaining'))).toBeGreaterThanOrEqual(0);

    for (let i = 0; i < 20; i++) {
      const res = await fetch(`${BASE_URL}/api/supervisor`, {
        method: 'POST',
        headers: rlHeaders,
        body: JSON.stringify({ message: '' }),
      });
      expect(res.status).toBe(400);
    }

    const blockedRes = await fetch(`${BASE_URL}/api/supervisor`, {
      method: 'POST',
      headers: rlHeaders,
      body: JSON.stringify({ message: '' }),
    });
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.headers.get('x-ratelimit-limit')).toBe('20');
    expect(blockedRes.headers.get('x-ratelimit-remaining')).toBe('0');
    expect(Number(blockedRes.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    const body = (await blockedRes.json()) as { error: string; retryAfterSeconds: number };
    expect(body.error).toContain('Too many AI requests');
    expect(body.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });
});
