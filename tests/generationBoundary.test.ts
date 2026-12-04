import fs from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_SESSION_GENERATION } from '../src/shared/types.js';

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

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-gen-boundary-${process.pid}-${Date.now()}`);
const origDataDir = process.env.CAREEROS_DATA_DIR;
const origPort = process.env.PORT;
const origGoogleKey = process.env.GOOGLE_API_KEY;
const origAppOrigin = process.env.APP_ORIGIN;

let BASE_URL = '';
let serverInstance: Server | undefined;

interface MemorySummary {
  sessionId: string;
  revision: number;
  generation: string;
  resumeDraft: string;
  profile: {
    selectedCareer: string;
  };
  recommendations: Array<{ id: string; title: string }>;
}

interface GuestSession {
  headers: Record<string, string>;
  mem: MemorySummary;
}

async function createGuestSession(): Promise<GuestSession> {
  const res = await fetch(`${BASE_URL}/api/memory`);
  expect(res.status).toBe(200);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0] || '';
  expect(cookie).toContain('careeros_sid=');
  const mem = (await res.json()) as MemorySummary;
  expect(mem.generation).toBeTruthy();
  expect(mem.generation).not.toBe(LEGACY_SESSION_GENERATION);
  return {
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      Origin: BASE_URL,
    },
    mem,
  };
}

interface AiEndpointCase {
  path: string;
  payload: Record<string, unknown>;
  mockResponse: Record<string, unknown>;
  assertSuccessBody: (body: Record<string, unknown>) => void;
}

const AI_ENDPOINT_CASES: AiEndpointCase[] = [
  {
    path: '/api/discover',
    payload: {
      stage: 'UG 3rd Year',
      interests: ['Backend Engineering'],
      currentSkills: ['TypeScript'],
      dailyMinutes: 60,
    },
    mockResponse: {
      recommendations: [
        {
          id: 'rec-1',
          title: 'Backend Engineer',
          suitability: 'Strong match for TypeScript and backend systems',
          matchingInterests: ['Backend Engineering'],
          requiredQualifications: ['B.S. in CS or equivalent'],
          essentialSkills: ['TypeScript', 'Node.js'],
          challenges: ['Distributed systems debugging'],
          firstSteps: ['Build a tested REST API'],
          alternativePaths: ['Platform Engineer'],
        },
      ],
    },
    assertSuccessBody: (body) => {
      const memory = body.memory as MemorySummary;
      expect(memory.recommendations).toHaveLength(1);
      expect(memory.recommendations[0].title).toBe('Backend Engineer');
    },
  },
  {
    path: '/api/select-career',
    payload: {
      careerTitle: 'Backend Engineer',
    },
    mockResponse: {
      roadmap: [
        {
          id: 'rm-1',
          title: 'API Fundamentals',
          horizon: 'Short-Term',
          description: 'Design and test REST APIs',
          prerequisites: [],
          skillsGained: ['HTTP', 'Express'],
          completed: false,
        },
      ],
      targetSkills: ['TypeScript', 'PostgreSQL'],
      learningTasks: [
        {
          id: 'lt-1',
          title: 'Study Express routing',
          skill: 'Express',
          estimatedMinutes: 30,
          resourceTitle: 'Express Docs',
          resourceUrl: 'https://expressjs.com',
          completed: false,
        },
      ],
      projects: [
        {
          id: 'proj-1',
          title: 'Task Tracker API',
          difficulty: 'Intermediate',
          techStack: ['TypeScript', 'Express'],
          objectives: ['Implement CRUD endpoints'],
          milestones: [{ id: 'ms-1', title: 'Add validation', done: false }],
          estimatedHours: 12,
          status: 'Suggested',
        },
      ],
      weeklyPlan: [
        {
          id: 'wp-1',
          day: 'Mon',
          focus: 'Express middleware',
          minutes: 30,
          module: 'Learning',
          completed: false,
        },
      ],
    },
    assertSuccessBody: (body) => {
      const memory = body.memory as MemorySummary;
      expect(memory.profile.selectedCareer).toBe('Backend Engineer');
    },
  },
  {
    path: '/api/learning/quiz',
    payload: {
      skill: 'TypeScript',
    },
    mockResponse: {
      questions: [
        {
          question: 'Which TypeScript feature narrows a union type?',
          options: ['Type guard', 'Enum cast'],
          answerIndex: 0,
          explanation: 'Type guards narrow union types safely.',
        },
        {
          question: 'What does readonly prevent?',
          options: ['Property reassignment', 'Property access'],
          answerIndex: 0,
          explanation: 'readonly prevents reassigning the property.',
        },
        {
          question: 'Which keyword creates a type alias?',
          options: ['type', 'alias'],
          answerIndex: 0,
          explanation: 'type defines a TypeScript type alias.',
        },
      ],
    },
    assertSuccessBody: (body) => {
      const questions = body.questions as Array<{ question: string }>;
      expect(questions).toHaveLength(3);
    },
  },
  {
    path: '/api/opportunities/analyze',
    payload: {
      text: 'Summer Backend Fellowship for undergraduate students due May 15.',
      url: 'https://example.org/fellowship',
    },
    mockResponse: {
      title: 'Summer Backend Fellowship',
      category: 'Fellowship',
      organizer: 'Example Org',
      deadline: 'May 15',
      eligibility: 'Undergraduate students',
      relevanceReason: 'Aligns with backend engineering goals',
    },
    assertSuccessBody: (body) => {
      const item = body.item as { title: string; category: string };
      expect(item.title).toBe('Summer Backend Fellowship');
      expect(item.category).toBe('Fellowship');
    },
  },
  {
    path: '/api/profile/ai',
    payload: {
      mode: 'resume-review',
      resumeText: 'Built tested Express APIs in TypeScript.',
    },
    mockResponse: {
      summary: 'Strong foundation in TypeScript backend development.',
      strengths: ['Express API design'],
      improvements: ['Quantify API throughput metrics'],
      improvedBullets: ['Engineered TypeScript Express APIs with automated validation tests.'],
    },
    assertSuccessBody: (body) => {
      expect(body.summary).toBe('Strong foundation in TypeScript backend development.');
    },
  },
  {
    path: '/api/jobs/analyze',
    payload: {
      role: 'Backend Intern',
      company: 'Acme Labs',
      jdText: 'Build Node.js and TypeScript REST services with automated tests.',
    },
    mockResponse: {
      matchingSkills: ['TypeScript', 'Node.js'],
      missingSkills: ['PostgreSQL'],
      prepSteps: ['Practice SQL indexing and query optimization'],
    },
    assertSuccessBody: (body) => {
      const application = body.application as { role: string; company: string };
      expect(application.role).toBe('Backend Intern');
      expect(application.company).toBe('Acme Labs');
    },
  },
  {
    path: '/api/supervisor',
    payload: {
      message: 'What should I focus on next?',
    },
    mockResponse: {
      reply: 'Focus on completing your Express API validation milestone.',
      routedRole: 'Weekly Planning',
      nextBestAction: 'Finish Express middleware drill',
      proposedChanges: null,
    },
    assertSuccessBody: (body) => {
      expect(body.routedRole).toBe('Weekly Planning');
      expect(body.nextBestAction).toBe('Finish Express middleware drill');
    },
  },
];

describe('requireMemoryGeneration boundary enforcement', () => {
  beforeAll(async () => {
    process.env.CAREEROS_DATA_DIR = path.join(TEMP_ROOT, 'sessions');
    process.env.PORT = '0';
    process.env.GOOGLE_API_KEY = 'test-key-generation-boundary';
    delete process.env.APP_ORIGIN;

    const mod = await import('../server/index.js');
    serverInstance = mod.server;
    if (!serverInstance.listening) {
      await new Promise<void>((resolve, reject) => {
        serverInstance!.once('listening', () => resolve());
        serverInstance!.once('error', (err) => reject(err));
      });
    }
    const addr = serverInstance.address();
    if (!addr || typeof addr !== 'object') {
      throw new Error('Failed to bind ephemeral server port.');
    }
    BASE_URL = `http://127.0.0.1:${addr.port}`;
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
    if (origAppOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = origAppOrigin;
    fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
  });

  it.each(AI_ENDPOINT_CASES)(
    'enforces X-Memory-Generation on $path (blocks wrong/omitted with 409 before provider, allows current)',
    async ({ path: routePath, payload, mockResponse, assertSuccessBody }) => {
      const { headers, mem } = await createGuestSession();

      mockGenerateContent.mockResolvedValue({
        text: JSON.stringify(mockResponse),
      });

      const wrongGenRes = await fetch(`${BASE_URL}${routePath}`, {
        method: 'POST',
        headers: { ...headers, 'X-Memory-Generation': 'wrong-generation-token' },
        body: JSON.stringify(payload),
      });
      expect(wrongGenRes.status).toBe(409);
      const wrongBody = (await wrongGenRes.json()) as { error: string };
      expect(wrongBody.error).toBe('REVISION_CONFLICT');
      expect(mockGenerateContent).not.toHaveBeenCalled();

      const omittedGenRes = await fetch(`${BASE_URL}${routePath}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      expect(omittedGenRes.status).toBe(409);
      const omittedBody = (await omittedGenRes.json()) as { error: string };
      expect(omittedBody.error).toBe('REVISION_CONFLICT');
      expect(mockGenerateContent).not.toHaveBeenCalled();

      const validGenRes = await fetch(`${BASE_URL}${routePath}`, {
        method: 'POST',
        headers: { ...headers, 'X-Memory-Generation': mem.generation },
        body: JSON.stringify(payload),
      });
      expect(validGenRes.status).toBe(200);
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
      const validBody = (await validGenRes.json()) as Record<string, unknown>;
      assertSuccessBody(validBody);
    }
  );

  it('blocks old and missing generations after corruption recovery and allows current generation', async () => {
    const { headers, mem: initialMem } = await createGuestSession();
    const sessionFile = path.join(process.env.CAREEROS_DATA_DIR!, `${initialMem.sessionId}.json`);
    fs.writeFileSync(sessionFile, '{corrupted-session-json', 'utf-8');

    const recoverRes = await fetch(`${BASE_URL}/api/memory/recover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirmRecover: true }),
    });
    expect(recoverRes.status).toBe(200);
    const recovered = (await recoverRes.json()) as {
      memory: MemorySummary;
      quarantined: boolean;
    };
    expect(recovered.quarantined).toBe(true);
    expect(recovered.memory.generation).toBeTruthy();
    expect(recovered.memory.generation).not.toBe(initialMem.generation);

    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(AI_ENDPOINT_CASES[0].mockResponse),
    });

    const oldGenRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': initialMem.generation },
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(oldGenRes.status).toBe(409);
    expect(((await oldGenRes.json()) as { error: string }).error).toBe('REVISION_CONFLICT');
    expect(mockGenerateContent).not.toHaveBeenCalled();

    const missingGenRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers,
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(missingGenRes.status).toBe(409);
    expect(((await missingGenRes.json()) as { error: string }).error).toBe('REVISION_CONFLICT');
    expect(mockGenerateContent).not.toHaveBeenCalled();

    const currentGenRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': recovered.memory.generation },
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(currentGenRes.status).toBe(200);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const currentBody = (await currentGenRes.json()) as { memory: MemorySummary };
    expect(currentBody.memory.generation).toBe(recovered.memory.generation);
    expect(currentBody.memory.recommendations).toHaveLength(1);
  });

  it('rejects another guest session generation with 409 before provider invocation', async () => {
    const guestA = await createGuestSession();
    const guestB = await createGuestSession();
    expect(guestA.mem.sessionId).not.toBe(guestB.mem.sessionId);
    expect(guestA.mem.generation).not.toBe(guestB.mem.generation);

    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(AI_ENDPOINT_CASES[2].mockResponse),
    });

    const crossGuestRes = await fetch(`${BASE_URL}/api/learning/quiz`, {
      method: 'POST',
      headers: { ...guestA.headers, 'X-Memory-Generation': guestB.mem.generation },
      body: JSON.stringify(AI_ENDPOINT_CASES[2].payload),
    });
    expect(crossGuestRes.status).toBe(409);
    expect(((await crossGuestRes.json()) as { error: string }).error).toBe('REVISION_CONFLICT');
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('allows missing X-Memory-Generation header for legacy sessions without stored generation while blocking mismatched header', async () => {
    const { headers, mem } = await createGuestSession();
    const sessionFile = path.join(process.env.CAREEROS_DATA_DIR!, `${mem.sessionId}.json`);
    const stored = JSON.parse(fs.readFileSync(sessionFile, 'utf-8')) as Record<string, unknown>;
    delete stored.generation;
    fs.writeFileSync(sessionFile, JSON.stringify(stored, null, 2), 'utf-8');

    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(AI_ENDPOINT_CASES[0].mockResponse),
    });

    const wrongLegacyRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': mem.generation },
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(wrongLegacyRes.status).toBe(409);
    expect(((await wrongLegacyRes.json()) as { error: string }).error).toBe('REVISION_CONFLICT');
    expect(mockGenerateContent).not.toHaveBeenCalled();

    const missingHeaderRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers,
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(missingHeaderRes.status).toBe(200);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const legacyBody = (await missingHeaderRes.json()) as { memory: MemorySummary };
    expect(legacyBody.memory.generation).toBe(LEGACY_SESSION_GENERATION);
    expect(legacyBody.memory.recommendations).toHaveLength(1);
  });

  it('blocks DELETE /api/memory reset with wrong or missing generation header and succeeds with current generation', async () => {
    const { headers, mem } = await createGuestSession();

    const seedRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        resumeDraft: 'Persisted before reset',
        expectedRevision: mem.revision,
        expectedGeneration: mem.generation,
      }),
    });
    expect(seedRes.status).toBe(200);
    const seeded = (await seedRes.json()) as MemorySummary;

    const wrongResetRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'DELETE',
      headers: { ...headers, 'X-Memory-Generation': 'wrong-reset-generation' },
    });
    expect(wrongResetRes.status).toBe(409);
    expect(((await wrongResetRes.json()) as { error: string }).error).toBe('REVISION_CONFLICT');

    const missingResetRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'DELETE',
      headers,
    });
    expect(missingResetRes.status).toBe(409);
    expect(((await missingResetRes.json()) as { error: string }).error).toBe('REVISION_CONFLICT');

    const stillIntactRes = await fetch(`${BASE_URL}/api/memory`, { headers });
    expect(stillIntactRes.status).toBe(200);
    const stillIntact = (await stillIntactRes.json()) as MemorySummary;
    expect(stillIntact.resumeDraft).toBe('Persisted before reset');
    expect(stillIntact.revision).toBe(seeded.revision);

    const validResetRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'DELETE',
      headers: { ...headers, 'X-Memory-Generation': seeded.generation },
    });
    expect(validResetRes.status).toBe(200);
    const resetMem = (await validResetRes.json()) as MemorySummary;
    expect(resetMem.resumeDraft).toBe('');
    expect(resetMem.revision).toBe(seeded.revision + 1);
    expect(resetMem.generation).toBeTruthy();
    expect(resetMem.generation).not.toBe(LEGACY_SESSION_GENERATION);
    expect(resetMem.generation).not.toBe(seeded.generation);

    const afterResetGetRes = await fetch(`${BASE_URL}/api/memory`, { headers });
    expect(afterResetGetRes.status).toBe(200);
    const afterResetGet = (await afterResetGetRes.json()) as MemorySummary;
    expect(afterResetGet.generation).toBe(resetMem.generation);
    expect(afterResetGet.revision).toBe(resetMem.revision);
  });

  it('blocks old and missing generations before Gemini after DELETE /api/memory reset without mutating data, and allows current generation', async () => {
    const { headers, mem } = await createGuestSession();

    const seedRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        resumeDraft: 'Persisted before reset rotation',
        expectedRevision: mem.revision,
        expectedGeneration: mem.generation,
      }),
    });
    expect(seedRes.status).toBe(200);
    const seeded = (await seedRes.json()) as MemorySummary;

    const resetRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'DELETE',
      headers: { ...headers, 'X-Memory-Generation': seeded.generation },
    });
    expect(resetRes.status).toBe(200);
    const resetMem = (await resetRes.json()) as MemorySummary;
    expect(resetMem.resumeDraft).toBe('');
    expect(resetMem.revision).toBe(seeded.revision + 1);
    expect(resetMem.generation).toBeTruthy();
    expect(resetMem.generation).not.toBe(LEGACY_SESSION_GENERATION);
    expect(resetMem.generation).not.toBe(seeded.generation);

    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(AI_ENDPOINT_CASES[0].mockResponse),
    });

    const oldGenAiRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': seeded.generation },
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(oldGenAiRes.status).toBe(409);
    expect(((await oldGenAiRes.json()) as { error: string }).error).toBe('REVISION_CONFLICT');
    expect(mockGenerateContent).not.toHaveBeenCalled();

    const missingGenAiRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers,
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(missingGenAiRes.status).toBe(409);
    expect(((await missingGenAiRes.json()) as { error: string }).error).toBe('REVISION_CONFLICT');
    expect(mockGenerateContent).not.toHaveBeenCalled();

    const oldGenDeleteRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'DELETE',
      headers: { ...headers, 'X-Memory-Generation': seeded.generation },
    });
    expect(oldGenDeleteRes.status).toBe(409);
    expect(((await oldGenDeleteRes.json()) as { error: string }).error).toBe('REVISION_CONFLICT');

    const intactAfterRejectRes = await fetch(`${BASE_URL}/api/memory`, { headers });
    expect(intactAfterRejectRes.status).toBe(200);
    const intactAfterReject = (await intactAfterRejectRes.json()) as MemorySummary;
    expect(intactAfterReject.resumeDraft).toBe('');
    expect(intactAfterReject.recommendations).toEqual([]);
    expect(intactAfterReject.revision).toBe(resetMem.revision);
    expect(intactAfterReject.generation).toBe(resetMem.generation);

    const currentGenAiRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': resetMem.generation },
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(currentGenAiRes.status).toBe(200);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const currentGenBody = (await currentGenAiRes.json()) as { memory: MemorySummary };
    expect(currentGenBody.memory.generation).toBe(resetMem.generation);
    expect(currentGenBody.memory.revision).toBe(resetMem.revision + 1);
    expect(currentGenBody.memory.recommendations).toHaveLength(1);
  });

  it('rejects pre-reset deferred AI response with 409 after DELETE /api/memory reset and preserves clean reset state', async () => {
    const { headers, mem } = await createGuestSession();

    const seedRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        resumeDraft: 'Pre-reset draft',
        expectedRevision: mem.revision,
        expectedGeneration: mem.generation,
      }),
    });
    expect(seedRes.status).toBe(200);
    const seeded = (await seedRes.json()) as MemorySummary;

    let resolveGeminiStarted!: () => void;
    const geminiStarted = new Promise<void>((resolve) => {
      resolveGeminiStarted = resolve;
    });
    let resolveGemini!: (val: unknown) => void;
    mockGenerateContent.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveGeminiStarted();
          resolveGemini = resolve;
        })
    );

    const inFlightDiscoverPromise = fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': seeded.generation },
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });

    await geminiStarted;
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);

    const resetRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'DELETE',
      headers: { ...headers, 'X-Memory-Generation': seeded.generation },
    });
    expect(resetRes.status).toBe(200);
    const resetMem = (await resetRes.json()) as MemorySummary;
    expect(resetMem.resumeDraft).toBe('');
    expect(resetMem.revision).toBe(seeded.revision + 1);
    expect(resetMem.generation).toBeTruthy();
    expect(resetMem.generation).not.toBe(seeded.generation);
    expect(resetMem.generation).not.toBe(LEGACY_SESSION_GENERATION);

    resolveGemini({
      text: JSON.stringify(AI_ENDPOINT_CASES[0].mockResponse),
    });

    const staleAiRes = await inFlightDiscoverPromise;
    expect(staleAiRes.status).toBe(409);
    const staleErr = (await staleAiRes.json()) as {
      error: string;
      currentRevision: number;
      currentGeneration: string;
    };
    expect(staleErr.error).toBe('REVISION_CONFLICT');
    expect(staleErr.currentRevision).toBe(resetMem.revision);
    expect(staleErr.currentGeneration).toBe(resetMem.generation);

    const afterGetRes = await fetch(`${BASE_URL}/api/memory`, { headers });
    expect(afterGetRes.status).toBe(200);
    const afterGet = (await afterGetRes.json()) as MemorySummary;
    expect(afterGet.resumeDraft).toBe('');
    expect(afterGet.recommendations).toEqual([]);
    expect(afterGet.revision).toBe(resetMem.revision);
    expect(afterGet.generation).toBe(resetMem.generation);
  });

  it('migrates legacy session to a fresh non-legacy generation on DELETE /api/memory reset and blocks post-reset legacy/missing generation', async () => {
    const { headers, mem } = await createGuestSession();
    const seedRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        resumeDraft: 'Legacy persisted work',
        expectedRevision: mem.revision,
        expectedGeneration: mem.generation,
      }),
    });
    expect(seedRes.status).toBe(200);
    const seeded = (await seedRes.json()) as MemorySummary;

    const sessionFile = path.join(process.env.CAREEROS_DATA_DIR!, `${mem.sessionId}.json`);
    const stored = JSON.parse(fs.readFileSync(sessionFile, 'utf-8')) as Record<string, unknown>;
    delete stored.generation;
    fs.writeFileSync(sessionFile, JSON.stringify(stored, null, 2), 'utf-8');

    const legacyGetRes = await fetch(`${BASE_URL}/api/memory`, { headers });
    expect(legacyGetRes.status).toBe(200);
    const legacyGet = (await legacyGetRes.json()) as MemorySummary;
    expect(legacyGet.generation).toBe(LEGACY_SESSION_GENERATION);
    expect(legacyGet.resumeDraft).toBe('Legacy persisted work');

    const legacyResetRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'DELETE',
      headers,
    });
    expect(legacyResetRes.status).toBe(200);
    const resetMem = (await legacyResetRes.json()) as MemorySummary;
    expect(resetMem.resumeDraft).toBe('');
    expect(resetMem.revision).toBe(seeded.revision + 1);
    expect(resetMem.generation).toBeTruthy();
    expect(resetMem.generation).not.toBe(LEGACY_SESSION_GENERATION);

    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(AI_ENDPOINT_CASES[0].mockResponse),
    });

    const missingAfterResetRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers,
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(missingAfterResetRes.status).toBe(409);
    expect(((await missingAfterResetRes.json()) as { error: string }).error).toBe('REVISION_CONFLICT');
    expect(mockGenerateContent).not.toHaveBeenCalled();

    const explicitLegacyAfterResetRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': LEGACY_SESSION_GENERATION },
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(explicitLegacyAfterResetRes.status).toBe(409);
    expect(((await explicitLegacyAfterResetRes.json()) as { error: string }).error).toBe(
      'REVISION_CONFLICT'
    );
    expect(mockGenerateContent).not.toHaveBeenCalled();

    const intactAfterLegacyRejectRes = await fetch(`${BASE_URL}/api/memory`, { headers });
    expect(intactAfterLegacyRejectRes.status).toBe(200);
    const intactAfterLegacyReject = (await intactAfterLegacyRejectRes.json()) as MemorySummary;
    expect(intactAfterLegacyReject.recommendations).toEqual([]);
    expect(intactAfterLegacyReject.generation).toBe(resetMem.generation);

    const currentAfterResetRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...headers, 'X-Memory-Generation': resetMem.generation },
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(currentAfterResetRes.status).toBe(200);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const currentAfterReset = (await currentAfterResetRes.json()) as { memory: MemorySummary };
    expect(currentAfterReset.memory.generation).toBe(resetMem.generation);
    expect(currentAfterReset.memory.recommendations).toHaveLength(1);
  });

  it('keeps cross-session state and generation unaffected when another session resets', async () => {
    const guestA = await createGuestSession();
    const guestB = await createGuestSession();

    const seedARes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers: guestA.headers,
      body: JSON.stringify({
        resumeDraft: 'Guest A draft',
        expectedRevision: guestA.mem.revision,
        expectedGeneration: guestA.mem.generation,
      }),
    });
    expect(seedARes.status).toBe(200);
    const seededA = (await seedARes.json()) as MemorySummary;

    const seedBRes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'PUT',
      headers: guestB.headers,
      body: JSON.stringify({
        resumeDraft: 'Guest B draft',
        expectedRevision: guestB.mem.revision,
        expectedGeneration: guestB.mem.generation,
      }),
    });
    expect(seedBRes.status).toBe(200);
    const seededB = (await seedBRes.json()) as MemorySummary;

    const resetARes = await fetch(`${BASE_URL}/api/memory`, {
      method: 'DELETE',
      headers: { ...guestA.headers, 'X-Memory-Generation': seededA.generation },
    });
    expect(resetARes.status).toBe(200);
    const resetA = (await resetARes.json()) as MemorySummary;
    expect(resetA.generation).toBeTruthy();
    expect(resetA.generation).not.toBe(seededA.generation);
    expect(resetA.generation).not.toBe(seededB.generation);

    const getBRes = await fetch(`${BASE_URL}/api/memory`, { headers: guestB.headers });
    expect(getBRes.status).toBe(200);
    const currentB = (await getBRes.json()) as MemorySummary;
    expect(currentB.resumeDraft).toBe('Guest B draft');
    expect(currentB.revision).toBe(seededB.revision);
    expect(currentB.generation).toBe(seededB.generation);

    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(AI_ENDPOINT_CASES[0].mockResponse),
    });

    const staleARes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...guestA.headers, 'X-Memory-Generation': seededA.generation },
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(staleARes.status).toBe(409);
    expect(mockGenerateContent).not.toHaveBeenCalled();

    const crossGenBWithARes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...guestB.headers, 'X-Memory-Generation': resetA.generation },
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(crossGenBWithARes.status).toBe(409);
    expect(mockGenerateContent).not.toHaveBeenCalled();

    const validBRes = await fetch(`${BASE_URL}/api/discover`, {
      method: 'POST',
      headers: { ...guestB.headers, 'X-Memory-Generation': seededB.generation },
      body: JSON.stringify(AI_ENDPOINT_CASES[0].payload),
    });
    expect(validBRes.status).toBe(200);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const validBBody = (await validBRes.json()) as { memory: MemorySummary };
    expect(validBBody.memory.generation).toBe(seededB.generation);
    expect(validBBody.memory.recommendations).toHaveLength(1);

    const getARes = await fetch(`${BASE_URL}/api/memory`, { headers: guestA.headers });
    expect(getARes.status).toBe(200);
    const currentA = (await getARes.json()) as MemorySummary;
    expect(currentA.resumeDraft).toBe('');
    expect(currentA.recommendations).toEqual([]);
    expect(currentA.revision).toBe(resetA.revision);
    expect(currentA.generation).toBe(resetA.generation);
  });
});
