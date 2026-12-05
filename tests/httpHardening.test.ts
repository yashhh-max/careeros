import fs from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-hardening-${process.pid}-${Date.now()}`);
const ORIGINAL_DATA_DIR = process.env.CAREEROS_DATA_DIR;
const ORIGINAL_PORT = process.env.PORT;
const ORIGINAL_GOOGLE_KEY = process.env.GOOGLE_API_KEY;

let BASE_URL = '';
let serverInstance: Server | undefined;

describe('HTTP hardening', () => {
  beforeAll(async () => {
    process.env.CAREEROS_DATA_DIR = path.join(TEMP_ROOT, 'sessions');
    process.env.PORT = '0';
    process.env.GOOGLE_API_KEY = 'test-key-hardening';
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
    BASE_URL = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (serverInstance) {
      await new Promise<void>((resolve, reject) => {
        serverInstance!.close((err) => (err ? reject(err) : resolve()));
      });
      serverInstance = undefined;
    }
    if (ORIGINAL_DATA_DIR === undefined) delete process.env.CAREEROS_DATA_DIR;
    else process.env.CAREEROS_DATA_DIR = ORIGINAL_DATA_DIR;
    if (ORIGINAL_PORT === undefined) delete process.env.PORT;
    else process.env.PORT = ORIGINAL_PORT;
    if (ORIGINAL_GOOGLE_KEY === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = ORIGINAL_GOOGLE_KEY;
    fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
  });

  it('serves a Content-Security-Policy without inline-script allowances', async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    expect(res.status).toBe(200);
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
  });

  it('sets nosniff, no-referrer, and noindex headers on API responses', async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('referrer-policy')).toBeTruthy();
  });

  it('returns JSON 404 for an unknown API route instead of the SPA shell', async () => {
    const res = await fetch(`${BASE_URL}/api/does-not-exist`, {
      headers: { Accept: 'text/html' },
    });
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('API route not found.');
  });

  it('returns JSON 404 for an unknown API POST route', async () => {
    const res = await fetch(`${BASE_URL}/api/does-not-exist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ probe: true }),
    });
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
  });
});
