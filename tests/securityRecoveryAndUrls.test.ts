import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getQuarantineDir } from '../server/services/memoryStore';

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

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-sec-rec-${process.pid}-${Date.now()}`);
const DATA_DIR = path.join(TEMP_ROOT, 'sessions');
const origDataDir = process.env.CAREEROS_DATA_DIR;
const origPort = process.env.PORT;
const origGoogleKey = process.env.GOOGLE_API_KEY;
const origSigningKey = process.env.SESSION_SIGNING_KEY;
const TEST_SIGNING_KEY = crypto.randomBytes(32).toString('hex');

let baseUrl = '';
let serverInstance: Server | undefined;

async function newCookieJar() {
  const res = await fetch(`${baseUrl}/api/memory`);
  expect(res.status).toBe(200);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0] || '';
  const mem = (await res.json()) as { sessionId: string; revision: number; generation: string };
  return {
    headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: baseUrl },
    cookie,
    mem,
  };
}

describe('Recovery Endpoint Security & URL Validation Regression Suite', () => {
  beforeAll(async () => {
    process.env.CAREEROS_DATA_DIR = DATA_DIR;
    process.env.PORT = '0';
    process.env.GOOGLE_API_KEY = 'test-key-sec-rec';
    process.env.SESSION_SIGNING_KEY = TEST_SIGNING_KEY;
    const mod = await import('../server/index.js');
    serverInstance = mod.server;
    if (!serverInstance.listening) {
      await new Promise<void>((resolve, reject) => {
        serverInstance!.once('listening', () => resolve());
        serverInstance!.once('error', (err) => reject(err));
      });
    }
    const addr = serverInstance.address();
    const port = typeof addr === 'object' && addr ? addr.port : 19429;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  beforeEach(() => {
    mockGenerateContent.mockReset();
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
    if (origSigningKey === undefined) delete process.env.SESSION_SIGNING_KEY;
    else process.env.SESSION_SIGNING_KEY = origSigningKey;
    fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
  });

  it('enforces auth, origin, consent, healthy-session protection, rate limiting, and quarantine recovery on POST /api/memory/recover', async () => {
    const { headers, mem } = await newCookieJar();
    const { headers: otherGuestHeaders, mem: otherGuestMem } = await newCookieJar();

    // Seed a staged proposal for this session so we can verify recovery invalidates it
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        reply: 'Staged before corruption',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Apply',
        proposedChanges: {
          dailyMinutes: 45,
          weeklyPlan: [{ id: 'wp-pre-corrupt', day: 'Mon', focus: 'Task', minutes: 45, module: 'Learning', completed: false }],
        },
      }),
    });
    const staged = (await (
      await fetch(`${baseUrl}/api/supervisor`, {
        method: 'POST',
        headers: { ...headers, 'X-Memory-Generation': mem.generation },
        body: JSON.stringify({ message: '45m/day' }),
      })
    ).json()) as { proposalId: string; baseRevision: number; memory: { generation: string } };
    expect(staged.proposalId).toBeTruthy();
    const stagedGen = staged.memory.generation;

    // Healthy session cannot be wiped by POST /api/memory/recover
    const healthyRecover = await fetch(`${baseUrl}/api/memory/recover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirmRecover: true }),
    });
    expect(healthyRecover.status).toBe(409);
    expect(((await healthyRecover.json()) as { code: string }).code).toBe('SESSION_NOT_CORRUPTED');

    // Unauthenticated, untrusted-origin, and missing-consent recovery requests are blocked
    const noAuthRecover = await fetch(`${baseUrl}/api/memory/recover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ confirmRecover: true }),
    });
    expect(noAuthRecover.status).toBe(401);

    const badOriginRecover = await fetch(`${baseUrl}/api/memory/recover`, {
      method: 'POST',
      headers: { ...headers, Origin: 'https://evil.example' },
      body: JSON.stringify({ confirmRecover: true }),
    });
    expect(badOriginRecover.status).toBe(403);

    const noConsentRecover = await fetch(`${baseUrl}/api/memory/recover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    expect(noConsentRecover.status).toBe(400);

    const sessionFile = path.join(DATA_DIR, `${mem.sessionId}.json`);
    const corruptContent = '{"sessionId":"' + mem.sessionId + '","corrupted": [';
    fs.writeFileSync(sessionFile, corruptContent, 'utf-8');

    const getCorrupt = await fetch(`${baseUrl}/api/memory`, { headers });
    expect(getCorrupt.status).toBe(503);
    const getErr = (await getCorrupt.json()) as { error: string; code: string; recoverySupported: boolean };
    expect(getErr.code).toBe('MEMORY_STORAGE_CORRUPTED');
    expect(getErr.recoverySupported).toBe(true);
    expect(getErr.error).not.toContain(mem.sessionId);
    expect(getErr.error).not.toContain(DATA_DIR);
    expect(fs.readFileSync(sessionFile, 'utf-8')).toBe(corruptContent);

    const putCorrupt = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ expectedRevision: mem.revision, resumeDraft: 'Overwrite attempt' }),
    });
    expect(putCorrupt.status).toBe(503);
    expect(fs.readFileSync(sessionFile, 'utf-8')).toBe(corruptContent);

    const delCorrupt = await fetch(`${baseUrl}/api/memory`, {
      method: 'DELETE',
      headers: { ...headers, 'X-Memory-Generation': stagedGen },
    });
    expect(delCorrupt.status).toBe(503);
    expect(fs.readFileSync(sessionFile, 'utf-8')).toBe(corruptContent);

    const aiCorrupt = await fetch(`${baseUrl}/api/discover`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': stagedGen },
      body: JSON.stringify({ name: 'Ada' }),
    });
    expect(aiCorrupt.status).toBe(503);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1); // Only the pre-corruption supervisor call
    expect(fs.readFileSync(sessionFile, 'utf-8')).toBe(corruptContent);

    // Other guest cannot recover our corrupted session via spoofed x-session-id
    const crossRecover = await fetch(`${baseUrl}/api/memory/recover`, {
      method: 'POST',
      headers: { ...otherGuestHeaders, 'x-session-id': mem.sessionId },
      body: JSON.stringify({ confirmRecover: true }),
    });
    expect(crossRecover.status).toBe(409); // otherGuest's own session is healthy
    expect(fs.readFileSync(sessionFile, 'utf-8')).toBe(corruptContent);
    expect(
      ((await (await fetch(`${baseUrl}/api/memory`, { headers: otherGuestHeaders })).json()) as { sessionId: string })
        .sessionId
    ).toBe(otherGuestMem.sessionId);

    const recoverRes = await fetch(`${baseUrl}/api/memory/recover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirmRecover: true }),
    });
    expect(recoverRes.status).toBe(200);
    const recovered = (await recoverRes.json()) as {
      quarantined: boolean;
      memory: { sessionId: string; revision: number; resumeDraft: string };
    };
    expect(recovered.quarantined).toBe(true);
    expect(recovered.memory.sessionId).toBe(mem.sessionId);
    expect(recovered.memory.revision).toBe(1);
    expect(recovered.memory.resumeDraft).toBe('');

    // Repeated recovery call is rejected (409) so subsequent edits cannot be wiped
    const repeatRecover = await fetch(`${baseUrl}/api/memory/recover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirmRecover: true }),
    });
    expect(repeatRecover.status).toBe(409);

    // Pre-corruption staged proposal was invalidated
    const staleApply = await fetch(`${baseUrl}/api/supervisor/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ proposalId: staged.proposalId, expectedRevision: staged.baseRevision }),
    });
    expect(staleApply.status).toBe(404);

    const quarantinedFiles = fs
      .readdirSync(getQuarantineDir())
      .filter((name) => name.startsWith(`${mem.sessionId}.corrupt-`));
    expect(quarantinedFiles).toHaveLength(1);
    expect(fs.readFileSync(path.join(getQuarantineDir(), quarantinedFiles[0]), 'utf-8')).toBe(corruptContent);

    const getAfter = await fetch(`${baseUrl}/api/memory`, { headers });
    expect(getAfter.status).toBe(200);

    // Rate limiting protects POST /api/memory/recover (10/min per verified guest)
    const { headers: rateGuestHeaders } = await newCookieJar();
    for (let i = 0; i < 10; i++) {
      const res = await fetch(`${baseUrl}/api/memory/recover`, {
        method: 'POST',
        headers: rateGuestHeaders,
        body: JSON.stringify({ confirmRecover: true }),
      });
      expect(res.status).toBe(409);
    }
    const blockedRecover = await fetch(`${baseUrl}/api/memory/recover`, {
      method: 'POST',
      headers: rateGuestHeaders,
      body: JSON.stringify({ confirmRecover: true }),
    });
    expect(blockedRecover.status).toBe(429);
  });

  it('rejects unsafe persisted URLs on /api/opportunities/analyze, /api/jobs/analyze, and PUT /api/memory without mutating memory', async () => {
    const { headers: rejectHeaders, mem } = await newCookieJar();
    const { headers: validHeaders, mem: validMem } = await newCookieJar();
    const initialOppCount = (
      (await (await fetch(`${baseUrl}/api/memory`, { headers: rejectHeaders })).json()) as { opportunities: unknown[] }
    ).opportunities.length;

    const badUrls = [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(document.cookie)',
      'java\tscript:alert(1)',
      'javascript%3aalert(1)',
      '\u0000javascript:alert(1)',
      'https:example.com/missing-slashes',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'not-a-valid-url',
    ];

    for (const badUrl of badUrls) {
      const badOpp = await fetch(`${baseUrl}/api/opportunities/analyze`, {
        method: 'POST',
        headers: { ...rejectHeaders, 'X-Memory-Generation': mem.generation },
        body: JSON.stringify({
          text: 'Global student engineering hackathon open to undergraduates.',
          url: badUrl,
        }),
      });
      expect(badOpp.status).toBe(400);

      const badJob = await fetch(`${baseUrl}/api/jobs/analyze`, {
        method: 'POST',
        headers: { ...rejectHeaders, 'X-Memory-Generation': mem.generation },
        body: JSON.stringify({
          role: 'Software Intern',
          company: 'Acme',
          jdText: 'TypeScript, Node.js, and REST APIs experience.',
          url: badUrl,
        }),
      });
      expect(badJob.status).toBe(400);

      const badPut = await fetch(`${baseUrl}/api/memory`, {
        method: 'PUT',
        headers: rejectHeaders,
        body: JSON.stringify({
          expectedRevision: mem.revision,
          opportunities: [
            {
              id: 'opp-unsafe',
              title: 'Unsafe Opp',
              category: 'Hackathon',
              organizer: 'Org',
              deadline: 'TBD',
              eligibility: 'All',
              relevanceReason: 'Test',
              sourceUrl: badUrl,
              verifiedStatus: 'User-Submitted Analysis',
              bookmarked: true,
            },
          ],
        }),
      });
      expect(badPut.status).toBe(400);
    }

    // Zero Gemini calls and zero memory mutation on rejected URLs
    expect(mockGenerateContent).not.toHaveBeenCalled();
    const afterReject = (await (await fetch(`${baseUrl}/api/memory`, { headers: rejectHeaders })).json()) as {
      revision: number;
      opportunities: unknown[];
      applications: unknown[];
    };
    expect(afterReject.revision).toBe(mem.revision);
    expect(afterReject.opportunities).toHaveLength(initialOppCount);
    expect(afterReject.applications).toEqual([]);

    // Valid https://, http://, and optional empty/omitted URLs succeed
    mockGenerateContent
      .mockResolvedValueOnce({
        text: JSON.stringify({
          title: 'Valid Opp',
          category: 'Hackathon',
          organizer: 'Org',
          deadline: 'Check source',
          eligibility: 'Students',
          relevanceReason: 'Good fit',
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          matchingSkills: ['TypeScript'],
          missingSkills: [],
          prepSteps: ['Review REST APIs'],
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          title: 'Optional Empty URL Opp',
          category: 'Workshop',
          organizer: 'Org',
          deadline: 'Check source',
          eligibility: 'Students',
          relevanceReason: 'Relevant',
        }),
      });

    let validGen = validMem.generation;
    const okOpp = await fetch(`${baseUrl}/api/opportunities/analyze`, {
      method: 'POST',
      headers: { ...validHeaders, 'X-Memory-Generation': validGen },
      body: JSON.stringify({
        text: 'Global student engineering hackathon open to undergraduates.',
        url: '  https://example.com/hackathon  ',
      }),
    });
    expect(okOpp.status).toBe(200);
    const okOppBody = (await okOpp.json()) as { item: { sourceUrl: string }; memory: { generation: string } };
    expect(okOppBody.item.sourceUrl).toBe('https://example.com/hackathon');
    validGen = okOppBody.memory.generation;

    const okJobOmitted = await fetch(`${baseUrl}/api/jobs/analyze`, {
      method: 'POST',
      headers: { ...validHeaders, 'X-Memory-Generation': validGen },
      body: JSON.stringify({
        role: 'Software Intern',
        company: 'Acme',
        jdText: 'TypeScript, Node.js, and REST APIs experience.',
      }),
    });
    expect(okJobOmitted.status).toBe(200);
    const okJobBody = (await okJobOmitted.json()) as { application: { url?: string }; memory: { generation: string } };
    expect(okJobBody.application.url).toBeUndefined();
    validGen = okJobBody.memory.generation;

    const okOppEmpty = await fetch(`${baseUrl}/api/opportunities/analyze`, {
      method: 'POST',
      headers: { ...validHeaders, 'X-Memory-Generation': validGen },
      body: JSON.stringify({
        text: 'Student workshop on distributed systems and testing.',
        url: '',
      }),
    });
    expect(okOppEmpty.status).toBe(200);
    const okOppEmptyBody = (await okOppEmpty.json()) as { item: { sourceUrl: string } };
    expect(okOppEmptyBody.item.sourceUrl).toBe('');
  });
});
