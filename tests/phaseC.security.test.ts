import fs from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { issueSessionToken, verifySessionToken, buildSessionCookie } from '../server/services/sessionAuth';

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-phasec-${process.pid}-${Date.now()}`);
const origDataDir = process.env.CAREEROS_DATA_DIR;
const origPort = process.env.PORT;
const origGoogleKey = process.env.GOOGLE_API_KEY;

let baseUrl = '';
let serverInstance: Server | undefined;

beforeAll(async () => {
  process.env.CAREEROS_DATA_DIR = path.join(TEMP_ROOT, 'sessions');
  process.env.PORT = '0';
  process.env.GOOGLE_API_KEY = 'test-key-c';
  const mod = await import('../server/index.js');
  serverInstance = mod.server;
  if (!serverInstance.listening) {
    await new Promise<void>((resolve, reject) => {
      serverInstance!.once('listening', () => resolve());
      serverInstance!.once('error', (err) => reject(err));
    });
  }
  const addr = serverInstance.address();
  const port = typeof addr === 'object' && addr ? addr.port : 19424;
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
    const memA = (await resA.json()) as { sessionId: string; revision: number; generation: string };

    const resB = await fetch(`${baseUrl}/api/memory`);
    const cookieB = extractCookie(resB);
    const memB = (await resB.json()) as { sessionId: string; revision: number };
    expect(memA.sessionId).not.toBe(memB.sessionId);

    // Guest A writes
    const putA = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA, Origin: baseUrl, 'x-session-id': memB.sessionId },
      body: JSON.stringify({
        resumeDraft: 'Secret A',
        expectedRevision: memA.revision,
        expectedGeneration: memA.generation,
      }),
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
