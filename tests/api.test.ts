import { describe, it, expect, beforeAll } from 'vitest';

let BASE_URL = '';

async function newCookieJar() {
  const res = await fetch(`${BASE_URL}/api/memory`);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0] || '';
  const mem = (await res.json()) as { sessionId: string; resumeDraft: string; revision: number };
  return { headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: BASE_URL }, mem };
}

describe('CareerOS API', () => {
  beforeAll(async () => {
    process.env.PORT = '19421';
    process.env.GOOGLE_API_KEY = 'test-key-api';
    await import('../server/index.js');
    await new Promise((r) => setTimeout(r, 150));
    BASE_URL = 'http://127.0.0.1:19421';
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
    const { headers } = await newCookieJar();
    const res = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ stage: 'InvalidStage' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Invalid profile input');
  });

  it('rejects invalid payloads on AI endpoints', async () => {
    const { headers } = await newCookieJar();
    const selectRes = await fetch(`${BASE_URL}/api/select-career`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ careerTitle: 'A' }),
    });
    expect(selectRes.status).toBe(400);

    const quizRes = await fetch(`${BASE_URL}/api/learning/quiz`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ skill: '' }),
    });
    expect(quizRes.status).toBe(400);
  });

  it('sets rate-limit headers and enforces 429 on AI endpoints after 20 requests per verified guest', async () => {
    const { headers } = await newCookieJar();
    for (let i = 0; i < 20; i++) {
      const res = await fetch(`${BASE_URL}/api/supervisor`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ message: '' }),
      });
      expect(res.status).toBe(400);
    }
    const blocked = await fetch(`${BASE_URL}/api/supervisor`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message: '' }),
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
  });
});
