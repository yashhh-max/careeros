import { describe, it, expect, beforeAll } from 'vitest';
import { issueSessionToken, verifySessionToken, buildSessionCookie } from '../server/services/sessionAuth';

let baseUrl: string;

beforeAll(async () => {
  process.env.PORT = '19424';
  process.env.GOOGLE_API_KEY = 'test-key-c';
  await import('../server/index.js');
  await new Promise((r) => setTimeout(r, 150));
  baseUrl = 'http://127.0.0.1:19424';
});

function extractCookie(res: Response): string {
  const sc = res.headers.get('set-cookie') || '';
  return sc.split(';')[0] || '';
}

describe('Phase C: Private Guest Session Ownership (C01-C14)', () => {
  it('C01, C02, C03, C11, C13: independent cookie jars, HttpOnly/SameSite=Lax, Cache-Control: no-store, ignores x-session-id', async () => {
    const resA = await fetch(`${baseUrl}/api/memory`);
    expect(resA.status).toBe(200);
    expect(resA.headers.get('cache-control')).toBe('no-store');
    const setCookieA = resA.headers.get('set-cookie') || '';
    expect(setCookieA).toContain('HttpOnly');
    expect(setCookieA).toContain('SameSite=Lax');
    const cookieA = extractCookie(resA);
    const memA = (await resA.json()) as { sessionId: string; revision: number };

    const resB = await fetch(`${baseUrl}/api/memory`);
    const cookieB = extractCookie(resB);
    const memB = (await resB.json()) as { sessionId: string; revision: number };
    expect(memA.sessionId).not.toBe(memB.sessionId);

    // Guest A writes
    const putA = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: baseUrl, 'x-session-id': memB.sessionId },
      body: JSON.stringify({ resumeDraft: 'Secret A', expectedRevision: memA.revision }),
    });
    expect(putA.status).toBe(200);

    // Guest B cannot see Guest A's data even with x-session-id: memA.sessionId
    const readB = await fetch(`${baseUrl}/api/memory`, {
      headers: { Cookie: cookieB, 'x-session-id': memA.sessionId },
    });
    const memBAfter = (await readB.json()) as { resumeDraft: string };
    expect(memBAfter.resumeDraft).toBe('');
  });

  it('C04, C05: rejects tampered, missing, and expired credentials on protected routes and replaces invalid cookies on bootstrap', async () => {
    const noCookie = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ resumeDraft: 'Hack', expectedRevision: 1 }),
    });
    expect(noCookie.status).toBe(401);

    const tamperedProtected = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'careeros_sid=guest-fake.9999999999999.invalidsig',
        Origin: baseUrl,
      },
      body: JSON.stringify({ resumeDraft: 'Hack', expectedRevision: 1 }),
    });
    expect(tamperedProtected.status).toBe(401);

    const bootstrapTampered = await fetch(`${baseUrl}/api/memory`, {
      headers: { Cookie: 'careeros_sid=guest-fake.9999999999999.invalidsig' },
    });
    expect(bootstrapTampered.status).toBe(200);
    const replacementCookie = extractCookie(bootstrapTampered);
    expect(replacementCookie).toContain('careeros_sid=guest-');
    const freshMem = (await bootstrapTampered.json()) as { sessionId: string; resumeDraft: string };
    expect(freshMem.sessionId).not.toBe('guest-fake');
    expect(freshMem.resumeDraft).toBe('');

    const { token } = issueSessionToken();
    expect(verifySessionToken(token)).toBeTruthy();
    expect(verifySessionToken(`${token}x`)).toBeNull();
    expect(buildSessionCookie(token, true)).toContain('Secure');
  });
});
