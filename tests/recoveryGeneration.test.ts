import fs from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_SESSION_GENERATION, type StudentMemory } from '../src/shared/types.js';

const { mockGenerateContent } = vi.hoisted(() => ({
  mockGenerateContent: vi.fn(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn(function () {
    return {
      models: {
        generateContent: mockGenerateContent,
      },
    };
  }),
}));

function createTempStorageRoot(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('memoryStore generation recovery ABA safety', () => {
  const origDataDir = process.env.CAREEROS_DATA_DIR;
  let tempRoot: string | undefined;

  beforeEach(() => {
    tempRoot = createTempStorageRoot('careeros-recgen-store-');
    process.env.CAREEROS_DATA_DIR = path.join(tempRoot, 'sessions');
  });

  afterEach(() => {
    if (origDataDir === undefined) {
      delete process.env.CAREEROS_DATA_DIR;
    } else {
      process.env.CAREEROS_DATA_DIR = origDataDir;
    }
    if (tempRoot) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
      tempRoot = undefined;
    }
  });

  it('rejects stale revision-1 saveMemory after corruption and explicit recovery, preserves fresh state, and survives module reload', async () => {
    vi.resetModules();
    const store = await import('../server/services/memoryStore.js');

    const sid = 'aba-store-session';
    const oldSession = store.getMemory(sid);
    expect(oldSession.revision).toBe(1);
    expect(oldSession.generation).toBeTruthy();
    expect(oldSession.generation).not.toBe(LEGACY_SESSION_GENERATION);
    const oldGeneration = oldSession.generation!;

    const staleOldSnapshot: StudentMemory = {
      ...oldSession,
      profile: {
        ...oldSession.profile,
        name: 'Old Student',
        selectedCareer: 'Legacy Career',
      },
      resumeDraft: 'Stale old snapshot at revision 1',
    };

    const filePath = path.join(store.getDataDir(), `${sid}.json`);
    fs.writeFileSync(filePath, '{"sessionId":"' + sid + '","corrupted": ', 'utf-8');
    expect(() => store.getMemory(sid)).toThrow(store.MemoryStorageReadError);

    const recovered = store.recoverCorruptedMemory(sid);
    expect(recovered.quarantined).toBe(true);
    expect(recovered.memory.sessionId).toBe(sid);
    expect(recovered.memory.revision).toBe(1);
    expect(recovered.memory.revision).toBe(staleOldSnapshot.revision);
    expect(recovered.memory.generation).toBeTruthy();
    expect(recovered.memory.generation).not.toBe(oldGeneration);
    expect(recovered.memory.generation).not.toBe(LEGACY_SESSION_GENERATION);

    let conflictErr: unknown;
    try {
      store.saveMemory(staleOldSnapshot);
    } catch (err) {
      conflictErr = err;
    }
    expect(conflictErr).toBeInstanceOf(store.MemoryConflictError);
    const typedConflict = conflictErr as InstanceType<typeof store.MemoryConflictError>;
    expect(typedConflict.code).toBe('REVISION_CONFLICT');
    expect(typedConflict.currentRevision).toBe(1);
    expect(typedConflict.currentGeneration).toBe(recovered.memory.generation);

    const afterRejected = store.getMemory(sid);
    expect(afterRejected.revision).toBe(1);
    expect(afterRejected.generation).toBe(recovered.memory.generation);
    expect(afterRejected.profile.name).toBe('Student');
    expect(afterRejected.profile.selectedCareer).toBe('');
    expect(afterRejected.resumeDraft).toBe('');

    // Verify recovered generation persists on disk and survives module reload
    vi.resetModules();
    const reloadedStore = await import('../server/services/memoryStore.js');
    const reloaded = reloadedStore.getMemory(sid);
    expect(reloaded.revision).toBe(1);
    expect(reloaded.generation).toBe(recovered.memory.generation);
    expect(reloaded.profile.selectedCareer).toBe('');
    expect(reloaded.resumeDraft).toBe('');

    expect(() => reloadedStore.saveMemory(staleOldSnapshot)).toThrow(reloadedStore.MemoryConflictError);
    expect(reloadedStore.getMemory(sid).generation).toBe(recovered.memory.generation);
    expect(reloadedStore.getMemory(sid).resumeDraft).toBe('');
  });
});

describe('HTTP generation recovery ABA safety', () => {
  const origDataDir = process.env.CAREEROS_DATA_DIR;
  const origPort = process.env.PORT;
  const origGoogleKey = process.env.GOOGLE_API_KEY;

  let bootstrapRoot: string;
  let perTestRoot: string | undefined;
  let serverInstance: Server | undefined;
  let baseUrl = '';

  async function createAuthenticatedGuest() {
    const res = await fetch(`${baseUrl}/api/memory`);
    expect(res.status).toBe(200);
    const cookie = (res.headers.get('set-cookie') || '').split(';')[0] || '';
    expect(cookie).toContain('careeros_sid=');
    const memory = (await res.json()) as StudentMemory;
    return {
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Origin: baseUrl,
      },
      memory,
    };
  }

  beforeAll(async () => {
    bootstrapRoot = createTempStorageRoot('careeros-recgen-http-boot-');
    process.env.CAREEROS_DATA_DIR = path.join(bootstrapRoot, 'sessions');
    process.env.PORT = '0';
    process.env.GOOGLE_API_KEY = 'test-key-recovery-generation';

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
      throw new Error('Failed to bind ephemeral test server port');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(() => {
    perTestRoot = createTempStorageRoot('careeros-recgen-http-test-');
    process.env.CAREEROS_DATA_DIR = path.join(perTestRoot, 'sessions');
    mockGenerateContent.mockReset();
  });

  afterEach(() => {
    if (perTestRoot) {
      fs.rmSync(perTestRoot, { recursive: true, force: true });
      perTestRoot = undefined;
    }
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

    fs.rmSync(bootstrapRoot, { recursive: true, force: true });
  });

  it('rejects stale and missing generation PUTs with 409 after recovery, accepts current generation, and isolates other guests', async () => {
    const guestA = await createAuthenticatedGuest();
    const guestB = await createAuthenticatedGuest();
    const oldGenA = guestA.memory.generation!;
    const genB = guestB.memory.generation!;

    expect(guestA.memory.revision).toBe(1);
    expect(oldGenA).toBeTruthy();
    expect(oldGenA).not.toBe(LEGACY_SESSION_GENERATION);
    expect(genB).toBeTruthy();
    expect(genB).not.toBe(oldGenA);

    // Seed Guest B with its own data to verify isolation across Guest A corruption & recovery
    const seedBRes = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: guestB.headers,
      body: JSON.stringify({
        expectedRevision: guestB.memory.revision,
        expectedGeneration: genB,
        resumeDraft: 'Guest B isolated draft',
      }),
    });
    expect(seedBRes.status).toBe(200);
    const seededB = (await seedBRes.json()) as StudentMemory;
    expect(seededB.revision).toBe(2);
    expect(seededB.generation).toBe(genB);

    // Corrupt Guest A's session storage file
    const filePathA = path.join(process.env.CAREEROS_DATA_DIR!, `${guestA.memory.sessionId}.json`);
    fs.writeFileSync(filePathA, '{corrupted-guest-a-bytes', 'utf-8');

    const corruptGetA = await fetch(`${baseUrl}/api/memory`, { headers: guestA.headers });
    expect(corruptGetA.status).toBe(503);

    // Explicit recovery for Guest A resets revision to 1 with a brand-new generation
    const recoverRes = await fetch(`${baseUrl}/api/memory/recover`, {
      method: 'POST',
      headers: guestA.headers,
      body: JSON.stringify({ confirmRecover: true }),
    });
    expect(recoverRes.status).toBe(200);
    const recoveredA = (await recoverRes.json()) as { memory: StudentMemory; quarantined: boolean };
    expect(recoveredA.quarantined).toBe(true);
    expect(recoveredA.memory.revision).toBe(1);
    expect(recoveredA.memory.revision).toBe(guestA.memory.revision);
    expect(recoveredA.memory.generation).toBeTruthy();
    expect(recoveredA.memory.generation).not.toBe(oldGenA);
    expect(recoveredA.memory.generation).not.toBe(LEGACY_SESSION_GENERATION);

    // Stale PUT with old expectedGeneration AND matching revision (1 === 1) must return 409 without mutating
    const staleGenPut = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: guestA.headers,
      body: JSON.stringify({
        expectedRevision: recoveredA.memory.revision,
        expectedGeneration: oldGenA,
        resumeDraft: 'Stale old-generation mutation',
      }),
    });
    expect(staleGenPut.status).toBe(409);
    const staleGenBody = (await staleGenPut.json()) as { error: string; currentRevision: number };
    expect(staleGenBody.error).toBe('REVISION_CONFLICT');
    expect(staleGenBody.currentRevision).toBe(1);

    const afterStaleGenGet = await fetch(`${baseUrl}/api/memory`, { headers: guestA.headers });
    expect(afterStaleGenGet.status).toBe(200);
    const afterStaleGenMem = (await afterStaleGenGet.json()) as StudentMemory;
    expect(afterStaleGenMem.revision).toBe(1);
    expect(afterStaleGenMem.generation).toBe(recoveredA.memory.generation);
    expect(afterStaleGenMem.resumeDraft).toBe('');

    // Missing expectedGeneration after recovery must also return 409 without mutating
    const missingGenPut = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: guestA.headers,
      body: JSON.stringify({
        expectedRevision: recoveredA.memory.revision,
        resumeDraft: 'Missing-generation mutation',
      }),
    });
    expect(missingGenPut.status).toBe(409);
    const missingGenBody = (await missingGenPut.json()) as { error: string; currentRevision: number };
    expect(missingGenBody.error).toBe('REVISION_CONFLICT');
    expect(missingGenBody.currentRevision).toBe(1);

    const afterMissingGenGet = await fetch(`${baseUrl}/api/memory`, { headers: guestA.headers });
    expect(afterMissingGenGet.status).toBe(200);
    const afterMissingGenMem = (await afterMissingGenGet.json()) as StudentMemory;
    expect(afterMissingGenMem.revision).toBe(1);
    expect(afterMissingGenMem.generation).toBe(recoveredA.memory.generation);
    expect(afterMissingGenMem.resumeDraft).toBe('');

    // PUT with the new recovered generation succeeds
    const validPut = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: guestA.headers,
      body: JSON.stringify({
        expectedRevision: recoveredA.memory.revision,
        expectedGeneration: recoveredA.memory.generation,
        resumeDraft: 'Fresh post-recovery draft',
      }),
    });
    expect(validPut.status).toBe(200);
    const updatedA = (await validPut.json()) as StudentMemory;
    expect(updatedA.revision).toBe(2);
    expect(updatedA.generation).toBe(recoveredA.memory.generation);
    expect(updatedA.resumeDraft).toBe('Fresh post-recovery draft');

    // Guest B remains completely isolated and unaffected
    const getB = await fetch(`${baseUrl}/api/memory`, { headers: guestB.headers });
    expect(getB.status).toBe(200);
    const memB = (await getB.json()) as StudentMemory;
    expect(memB.sessionId).toBe(guestB.memory.sessionId);
    expect(memB.revision).toBe(2);
    expect(memB.generation).toBe(genB);
    expect(memB.resumeDraft).toBe('Guest B isolated draft');

    const updateB = await fetch(`${baseUrl}/api/memory`, {
      method: 'PUT',
      headers: guestB.headers,
      body: JSON.stringify({
        expectedRevision: memB.revision,
        expectedGeneration: genB,
        resumeDraft: 'Guest B continued normally',
      }),
    });
    expect(updateB.status).toBe(200);
    const updatedB = (await updateB.json()) as StudentMemory;
    expect(updatedB.revision).toBe(3);
    expect(updatedB.generation).toBe(genB);
    expect(updatedB.resumeDraft).toBe('Guest B continued normally');
  });

  it('rejects deferred mocked Gemini /api/supervisor response started before corruption and recovery without restoring old student data even when revision matches', async () => {
    const guest = await createAuthenticatedGuest();
    const sid = guest.memory.sessionId;
    const oldGen = guest.memory.generation!;
    expect(guest.memory.revision).toBe(1);
    expect(oldGen).toBeTruthy();
    expect(oldGen).not.toBe(LEGACY_SESSION_GENERATION);

    // Seed old student data at revision 1 so post-recovery revision (1) matches baseRev (1)
    const filePath = path.join(process.env.CAREEROS_DATA_DIR!, `${sid}.json`);
    const seededOldMemory: StudentMemory = {
      ...guest.memory,
      revision: 1,
      generation: oldGen,
      profile: {
        ...guest.memory.profile,
        name: 'Aarav Old',
        selectedCareer: 'Old Robotics Engineer',
      },
      resumeDraft: 'Old student resume before corruption',
      recentInteractions: [
        {
          role: 'user',
          text: 'Previous session note',
          timestamp: '2026-01-01T00:00:00.000Z',
        },
      ],
    };
    fs.writeFileSync(filePath, JSON.stringify(seededOldMemory, null, 2), 'utf-8');

    let providerStarted = false;
    let resolveGemini!: (value: { text: string }) => void;
    let markGeminiStarted!: () => void;
    const geminiStarted = new Promise<void>((resolve) => {
      markGeminiStarted = resolve;
    });

    mockGenerateContent.mockImplementationOnce(() => {
      providerStarted = true;
      markGeminiStarted();
      return new Promise<{ text: string }>((resolve) => {
        resolveGemini = resolve;
      });
    });

    const supervisorPromise = fetch(`${baseUrl}/api/supervisor`, {
      method: 'POST',
      headers: {
        ...guest.headers,
        'X-Memory-Generation': oldGen,
      },
      body: JSON.stringify({ message: 'I only have 45 minutes per day now' }),
    });

    let raceSettled = false;
    await Promise.race([
      geminiStarted.then(() => {
        raceSettled = true;
      }),
      supervisorPromise.then(async (res) => {
        if (raceSettled) return;
        const body = await res.clone().text();
        if (raceSettled) return;
        throw new Error(`Expected /api/supervisor to start provider before responding, got ${res.status}: ${body}`);
      }),
    ]);
    expect(providerStarted).toBe(true);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const geminiCall = mockGenerateContent.mock.calls[0][0] as { contents?: string };
    expect(geminiCall.contents).toContain('Old Robotics Engineer');

    // Corrupt file and complete explicit recovery while /api/supervisor is in flight
    fs.writeFileSync(filePath, '{corrupted-while-supervisor-pending', 'utf-8');

    const recoverRes = await fetch(`${baseUrl}/api/memory/recover`, {
      method: 'POST',
      headers: guest.headers,
      body: JSON.stringify({ confirmRecover: true }),
    });
    expect(recoverRes.status).toBe(200);
    const recovered = (await recoverRes.json()) as { memory: StudentMemory; quarantined: boolean };
    expect(recovered.quarantined).toBe(true);
    expect(recovered.memory.revision).toBe(1);
    expect(recovered.memory.generation).toBeTruthy();
    expect(recovered.memory.generation).not.toBe(oldGen);
    expect(recovered.memory.profile.selectedCareer).toBe('');
    expect(recovered.memory.resumeDraft).toBe('');

    // Resolve deferred Gemini call after recovery completed
    resolveGemini({
      text: JSON.stringify({
        reply: 'Adjusted plan for Old Robotics Engineer.',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Focus on robotics kinematics',
        proposedChanges: {
          dailyMinutes: 45,
          weeklyPlan: [
            {
              id: 'wp-stale-sup',
              day: 'Mon',
              focus: 'Old Robotics study',
              minutes: 45,
              module: 'Learning',
              completed: false,
            },
          ],
        },
      }),
    });

    const supervisorRes = await supervisorPromise;
    expect(supervisorRes.status).toBe(409);
    const conflictBody = (await supervisorRes.json()) as {
      error: string;
      message: string;
      currentRevision: number;
      currentGeneration: string;
    };
    expect(conflictBody.error).toBe('REVISION_CONFLICT');
    expect(conflictBody.currentRevision).toBe(1);
    expect(conflictBody.currentGeneration).toBe(recovered.memory.generation);

    // Recovered clean state must remain intact and old student data must not be restored
    const getAfter = await fetch(`${baseUrl}/api/memory`, { headers: guest.headers });
    expect(getAfter.status).toBe(200);
    const afterMem = (await getAfter.json()) as StudentMemory;
    expect(afterMem.revision).toBe(1);
    expect(afterMem.generation).toBe(recovered.memory.generation);
    expect(afterMem.profile.name).toBe('Student');
    expect(afterMem.profile.selectedCareer).toBe('');
    expect(afterMem.resumeDraft).toBe('');
    expect(afterMem.recentInteractions).toEqual([]);
    expect(afterMem.weeklyPlan).toEqual([]);
  });
});
