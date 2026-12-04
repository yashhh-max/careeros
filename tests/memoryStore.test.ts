import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEmptyMemory, LEGACY_SESSION_GENERATION } from '../src/shared/types';
import {
  getDataDir,
  getMemory,
  getQuarantineDir,
  MAX_QUARANTINE_FILES_PER_SESSION,
  MemoryConflictError,
  MemorySessionHealthyError,
  MemoryStorageReadError,
  recoverCorruptedMemory,
  resetMemory,
  saveMemory,
} from '../server/services/memoryStore';

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-ms-${process.pid}-${Date.now()}`);
const TEST_DATA_DIR = path.join(TEMP_ROOT, 'sessions');
const origDataDir = process.env.CAREEROS_DATA_DIR;
const RUN_ID = `test-ms-${Date.now()}`;

function sessionFilePath(sid: string): string {
  return path.join(getDataDir(), `${sid}.json`);
}

function pendingMarkerPath(sid: string): string {
  return path.join(getQuarantineDir(), `.pending-${sid}.json`);
}

function listQuarantineFiles(sid: string): string[] {
  const quarantineDir = getQuarantineDir();
  if (!fs.existsSync(quarantineDir)) {
    return [];
  }
  return fs.readdirSync(quarantineDir).filter((name) => name.startsWith(`${sid}.corrupt-`));
}

function listTempFiles(sid: string): string[] {
  const dataDir = getDataDir();
  if (!fs.existsSync(dataDir)) {
    return [];
  }
  return fs
    .readdirSync(dataDir)
    .filter((name) => name.startsWith(`${sid}.json.`) && name.endsWith('.tmp'));
}

function writeCorruptedSession(sid: string, content: string): string {
  fs.mkdirSync(getDataDir(), { recursive: true });
  const filePath = sessionFilePath(sid);
  fs.writeFileSync(filePath, content, 'utf-8');
  return filePath;
}

function captureError(fn: () => unknown): unknown {
  try {
    fn();
    return undefined;
  } catch (err) {
    return err;
  }
}

function assertSafeStorageError(err: unknown, sid: string, forbiddenFragments: string[] = []): void {
  expect(err).toBeInstanceOf(MemoryStorageReadError);
  const storageErr = err as MemoryStorageReadError;
  expect(storageErr.message.length).toBeGreaterThan(15);
  expect(storageErr.message).not.toContain(sid);
  expect(storageErr.message).not.toContain(TEST_DATA_DIR);
  expect(storageErr.message).not.toContain('.json');
  expect(storageErr.message).not.toMatch(/[A-Z]:\\/i);
  for (const fragment of forbiddenFragments) {
    expect(storageErr.message).not.toContain(fragment);
  }
}

beforeAll(() => {
  process.env.CAREEROS_DATA_DIR = TEST_DATA_DIR;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  if (origDataDir === undefined) {
    delete process.env.CAREEROS_DATA_DIR;
  } else {
    process.env.CAREEROS_DATA_DIR = origDataDir;
  }
  fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
});

describe('memoryStore', () => {
  it('initializes missing session files normally and persists across reads', () => {
    const sid = `${RUN_ID}-persist`;
    expect(fs.existsSync(sessionFilePath(sid))).toBe(false);

    const initial = getMemory(sid);
    expect(initial.sessionId).toBe(sid);
    expect(initial.revision).toBe(1);
    expect(initial.profile.selectedCareer).toBe('');
    expect(fs.existsSync(sessionFilePath(sid))).toBe(true);

    initial.profile.name = 'Aarav';
    initial.profile.selectedCareer = 'Backend Engineer';
    initial.profile.currentSkills = ['TypeScript', 'Node.js'];
    initial.resumeDraft = 'Built REST APIs with Express.';
    saveMemory(initial);

    const reloaded = getMemory(sid);
    expect(reloaded.profile.name).toBe('Aarav');
    expect(reloaded.profile.selectedCareer).toBe('Backend Engineer');
    expect(reloaded.profile.currentSkills).toEqual(['TypeScript', 'Node.js']);
    expect(reloaded.resumeDraft).toBe('Built REST APIs with Express.');
  });

  it('isolates state between different session IDs', () => {
    const sidA = `${RUN_ID}-iso-a`;
    const sidB = `${RUN_ID}-iso-b`;

    const memA = getMemory(sidA);
    memA.profile.selectedCareer = 'Data Scientist';
    saveMemory(memA);

    const memB = getMemory(sidB);
    expect(memB.sessionId).toBe(sidB);
    expect(memB.profile.selectedCareer).toBe('');
  });

  it('resets a populated session back to empty defaults with monotonic revision and a new non-legacy generation', () => {
    const sid = `${RUN_ID}-reset`;
    const mem = getMemory(sid);
    mem.profile.selectedCareer = 'AI Engineer';
    mem.resumeDraft = 'Some draft';
    const saved = saveMemory(mem);

    const reset = resetMemory(sid);
    expect(reset.sessionId).toBe(sid);
    expect(reset.revision).toBe(saved.revision + 1);
    expect(reset.generation).toBeTruthy();
    expect(reset.generation).not.toBe(LEGACY_SESSION_GENERATION);
    expect(reset.generation).not.toBe(saved.generation);
    expect(reset.generation).toMatch(/^[a-f0-9]{32}$/);
    expect(reset.profile.selectedCareer).toBe('');
    expect(reset.resumeDraft).toBe('');

    const afterReset = getMemory(sid);
    expect(afterReset.profile.selectedCareer).toBe('');
    expect(afterReset.revision).toBe(reset.revision);
    expect(afterReset.generation).toBe(reset.generation);

    // Pre-reset snapshot (even if revision is bumped) is rejected by saveMemory generation check
    expect(() =>
      saveMemory({ ...saved, revision: reset.revision, resumeDraft: 'Stale pre-reset overwrite' })
    ).toThrow(MemoryConflictError);
    expect(() =>
      saveMemory({ ...saved, resumeDraft: 'Stale pre-reset revision and generation' })
    ).toThrow(MemoryConflictError);
    expect(getMemory(sid).resumeDraft).toBe('');

    // Current post-reset generation succeeds
    const afterSave = saveMemory({ ...reset, resumeDraft: 'Fresh post-reset draft' });
    expect(afterSave.revision).toBe(reset.revision + 1);
    expect(afterSave.generation).toBe(reset.generation);
  });

  it('migrates legacy sessions (missing or legacy generation) to a fresh non-legacy generation on resetMemory', () => {
    const sidMissingGen = `${RUN_ID}-reset-legacy-missing`;
    const legacyMissing = createEmptyMemory(sidMissingGen) as unknown as Record<string, unknown>;
    delete legacyMissing.generation;
    delete legacyMissing.revision;
    legacyMissing.resumeDraft = 'Legacy missing generation draft';
    fs.mkdirSync(getDataDir(), { recursive: true });
    fs.writeFileSync(sessionFilePath(sidMissingGen), JSON.stringify(legacyMissing), 'utf-8');

    const resetMissing = resetMemory(sidMissingGen);
    expect(resetMissing.revision).toBe(1);
    expect(resetMissing.generation).toBeTruthy();
    expect(resetMissing.generation).not.toBe(LEGACY_SESSION_GENERATION);
    expect(resetMissing.generation).toMatch(/^[a-f0-9]{32}$/);
    expect(resetMissing.resumeDraft).toBe('');
    expect(() =>
      saveMemory({
        ...createEmptyMemory(sidMissingGen),
        revision: resetMissing.revision,
        resumeDraft: 'Stale legacy write',
      })
    ).toThrow(MemoryConflictError);
    expect(getMemory(sidMissingGen).generation).toBe(resetMissing.generation);

    const sidExplicitLegacy = `${RUN_ID}-reset-legacy-explicit`;
    const legacyExplicit = {
      ...createEmptyMemory(sidExplicitLegacy, LEGACY_SESSION_GENERATION),
      revision: 3,
      resumeDraft: 'Legacy explicit generation draft',
    };
    fs.writeFileSync(sessionFilePath(sidExplicitLegacy), JSON.stringify(legacyExplicit), 'utf-8');

    const resetExplicit = resetMemory(sidExplicitLegacy);
    expect(resetExplicit.revision).toBe(4);
    expect(resetExplicit.generation).toBeTruthy();
    expect(resetExplicit.generation).not.toBe(LEGACY_SESSION_GENERATION);
    expect(resetExplicit.generation).toMatch(/^[a-f0-9]{32}$/);
    expect(resetExplicit.resumeDraft).toBe('');
    expect(() =>
      saveMemory({
        ...legacyExplicit,
        revision: resetExplicit.revision,
        resumeDraft: 'Stale explicit legacy write',
      })
    ).toThrow(MemoryConflictError);
    expect(getMemory(sidExplicitLegacy).generation).toBe(resetExplicit.generation);
  });

  it('preserves prior data, revision, and generation atomically when resetMemory fails on staging or rename', () => {
    const sid = `${RUN_ID}-reset-atomic-fail`;
    const initial = getMemory(sid);
    const seeded = saveMemory({ ...initial, resumeDraft: 'Must survive failed reset' });
    const filePath = sessionFilePath(sid);
    const originalBytes = fs.readFileSync(filePath, 'utf-8');

    // Failure during temp staging
    const origWrite = fs.writeFileSync.bind(fs);
    vi.spyOn(fs, 'writeFileSync').mockImplementation((target, data, opts) => {
      if (String(target).endsWith('.tmp')) {
        throw Object.assign(new Error(`ENOSPC: no space for ${filePath}`), { code: 'ENOSPC' });
      }
      return origWrite(target, data, opts);
    });
    const stageErr = captureError(() => resetMemory(sid));
    assertSafeStorageError(stageErr, sid, ['ENOSPC']);
    expect((stageErr as MemoryStorageReadError).code).toBe('MEMORY_STORAGE_READ_ERROR');
    vi.restoreAllMocks();
    expect(listTempFiles(sid)).toHaveLength(0);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(originalBytes);
    expect(getMemory(sid)).toMatchObject({
      revision: seeded.revision,
      generation: seeded.generation,
      resumeDraft: 'Must survive failed reset',
    });

    // Failure during atomic rename commit
    const origRename = fs.renameSync.bind(fs);
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(from).endsWith('.tmp') && String(to) === filePath) {
        throw Object.assign(new Error(`EIO: rename failed for ${filePath}`), { code: 'EIO' });
      }
      origRename(from, to);
    });
    const renameErr = captureError(() => resetMemory(sid));
    assertSafeStorageError(renameErr, sid, ['EIO']);
    expect((renameErr as MemoryStorageReadError).code).toBe('MEMORY_STORAGE_READ_ERROR');
    vi.restoreAllMocks();
    expect(listTempFiles(sid)).toHaveLength(0);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(originalBytes);
    expect(getMemory(sid)).toMatchObject({
      revision: seeded.revision,
      generation: seeded.generation,
      resumeDraft: 'Must survive failed reset',
    });

    // Subsequent reset succeeds cleanly
    const succeeded = resetMemory(sid);
    expect(succeeded.revision).toBe(seeded.revision + 1);
    expect(succeeded.generation).not.toBe(seeded.generation);
    expect(succeeded.generation).not.toBe(LEGACY_SESSION_GENERATION);
    expect(succeeded.resumeDraft).toBe('');
  });

  it('rejects unsafe and missing session IDs instead of path traversal or default-guest fallback', () => {
    const unsafe = `../${RUN_ID}-evil!@#`;
    expect(() => getMemory(unsafe)).toThrow('Invalid session ID.');
    expect(() => getMemory('')).toThrow('Invalid session ID.');
    expect(() => getMemory(undefined)).toThrow('Session ID is required.');
    expect(fs.existsSync(path.join(getDataDir(), 'default-guest.json'))).toBe(false);
  });

  it('preserves malformed JSON files without overwriting, blocks accidental writes/resets, and exposes safe actionable error', () => {
    const sid = `${RUN_ID}-corrupt-json`;
    getMemory(sid);
    const filePath = sessionFilePath(sid);
    const corruptedBytes = '{not valid json "SECRET_STUDENT_TOKEN"';
    fs.writeFileSync(filePath, corruptedBytes, 'utf-8');

    let caughtRead: unknown;
    try {
      getMemory(sid);
    } catch (err) {
      caughtRead = err;
    }
    assertSafeStorageError(caughtRead, sid, ['SECRET_STUDENT_TOKEN', 'SyntaxError']);
    expect((caughtRead as MemoryStorageReadError).code).toBe('MEMORY_STORAGE_CORRUPTED');
    expect((caughtRead as MemoryStorageReadError).recoverySupported).toBe(true);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(corruptedBytes);

    // Prevent accidental subsequent writes or plain resets over corrupted data
    expect(() => saveMemory({ ...createEmptyMemory(sid), resumeDraft: 'Accidental overwrite' })).toThrow(
      MemoryStorageReadError
    );
    expect(() => resetMemory(sid)).toThrow(MemoryStorageReadError);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(corruptedBytes);
  });

  it('rejects invalid stored JSON structures (shape, session mismatch, negative revision) without overwriting', () => {
    const invalidPayloads: Array<{ label: string; body: string }> = [
      { label: 'array', body: '["unexpected"]' },
      { label: 'empty-object', body: '{}' },
      { label: 'missing-fields', body: JSON.stringify({ sessionId: `${RUN_ID}-bad-shape` }) },
      {
        label: 'session-mismatch',
        body: JSON.stringify({ ...createEmptyMemory('other-session-id'), revision: 2 }),
      },
      {
        label: 'negative-revision',
        body: JSON.stringify({ ...createEmptyMemory(`${RUN_ID}-bad-rev`), revision: -5 }),
      },
      {
        label: 'invalid-profile',
        body: JSON.stringify({
          ...createEmptyMemory(`${RUN_ID}-bad-profile`),
          profile: { dailyMinutes: 2 },
        }),
      },
    ];

    for (const { label, body } of invalidPayloads) {
      const sid = label === 'missing-fields'
        ? `${RUN_ID}-bad-shape`
        : label === 'negative-revision'
          ? `${RUN_ID}-bad-rev`
          : label === 'invalid-profile'
            ? `${RUN_ID}-bad-profile`
            : `${RUN_ID}-bad-${label}`;
      const filePath = sessionFilePath(sid);
      fs.mkdirSync(getDataDir(), { recursive: true });
      fs.writeFileSync(filePath, body, 'utf-8');

      let caught: unknown;
      try {
        getMemory(sid);
      } catch (err) {
        caught = err;
      }
      assertSafeStorageError(caught, sid, ['other-session-id']);
      expect(fs.readFileSync(filePath, 'utf-8')).toBe(body);
      expect(() => saveMemory(createEmptyMemory(sid))).toThrow(MemoryStorageReadError);
      expect(fs.readFileSync(filePath, 'utf-8')).toBe(body);
    }
  });

  it('migrates legacy records missing revision and optional profile fields in memory without failing', () => {
    const sid = `${RUN_ID}-legacy-no-rev`;
    const legacy = createEmptyMemory(sid) as unknown as Record<string, unknown>;
    delete legacy.revision;
    const legacyProfile = { ...(legacy.profile as Record<string, unknown>) };
    delete legacyProfile.summaryBio;
    delete legacyProfile.aspirations;
    legacy.profile = legacyProfile;
    legacy.resumeDraft = 'Legacy student draft';
    fs.mkdirSync(getDataDir(), { recursive: true });
    fs.writeFileSync(sessionFilePath(sid), JSON.stringify(legacy), 'utf-8');

    const loaded = getMemory(sid);
    expect(loaded.revision).toBe(0);
    expect(loaded.profile.summaryBio).toBe('');
    expect(loaded.profile.aspirations).toBe('');
    expect(loaded.resumeDraft).toBe('Legacy student draft');
  });

  it('normalizes persisted unsafe non-HTTP URLs on read without corrupting session data or blocking subsequent saves', () => {
    const sid = `${RUN_ID}-unsafe-urls`;
    const base = createEmptyMemory(sid);
    const legacyRecord = {
      ...base,
      revision: 4,
      profile: {
        ...base.profile,
        name: 'Meera',
        selectedCareer: 'Platform Engineer',
        currentSkills: ['TypeScript', 'Linux'],
      },
      targetSkills: ['Kubernetes'],
      roadmap: [
        {
          id: 'rm-1',
          title: 'Container Fundamentals',
          horizon: 'Short-Term',
          description: 'Master containers and registries.',
          prerequisites: [],
          skillsGained: ['Docker'],
          completed: true,
        },
      ],
      learningTasks: [
        {
          id: 'lt-unsafe',
          title: 'Unsafe Resource Task',
          skill: 'TypeScript',
          estimatedMinutes: 30,
          resourceTitle: 'Legacy Bookmark',
          resourceUrl: 'javascript:alert(1)',
          completed: true,
        },
        {
          id: 'lt-http',
          title: 'HTTP Resource Task',
          skill: 'Linux',
          estimatedMinutes: 45,
          resourceTitle: 'Kernel Guide',
          resourceUrl: 'http://example.com/linux-guide',
          completed: false,
        },
      ],
      projects: [
        {
          id: 'proj-unsafe',
          title: 'Completed CLI Tool',
          difficulty: 'Intermediate',
          techStack: ['Node.js'],
          objectives: ['Ship CLI'],
          milestones: [{ id: 'm-1', title: 'Publish package', done: true }],
          estimatedHours: 12,
          status: 'Completed',
          githubUrl: 'file:///Users/meera/cli-repo',
        },
        {
          id: 'proj-https',
          title: 'API Gateway',
          difficulty: 'Advanced',
          techStack: ['TypeScript'],
          objectives: ['Rate limit requests'],
          milestones: [{ id: 'm-2', title: 'Add tests', done: false }],
          estimatedHours: 20,
          status: 'In Progress',
          githubUrl: 'https://github.com/meera/api-gateway',
        },
      ],
      opportunities: [
        {
          id: 'opp-unsafe',
          title: 'Legacy Fellowship',
          category: 'Fellowship',
          organizer: 'Open Org',
          deadline: '2026-10-01',
          eligibility: 'Undergraduates',
          relevanceReason: 'Strong systems match',
          sourceUrl: 'data:text/html,<script>alert(1)</script>',
          verifiedStatus: 'User-Submitted Analysis',
          bookmarked: true,
        },
        {
          id: 'opp-https',
          title: 'Cloud Builders Hackathon',
          category: 'Hackathon',
          organizer: 'Cloud Guild',
          deadline: '2026-11-15',
          eligibility: 'All students',
          relevanceReason: 'Hands-on infra practice',
          sourceUrl: 'https://cloudguild.example.org/hack',
          verifiedStatus: 'Curated Verified Source',
          bookmarked: false,
        },
      ],
      applications: [
        {
          id: 'job-unsafe',
          role: 'Junior SRE',
          company: 'Acme Cloud',
          url: 'vbscript:msgbox(1)',
          matchingSkills: ['Linux'],
          missingSkills: ['Terraform'],
          prepSteps: ['Review incident response'],
          status: 'Applied',
          updatedAt: '2026-05-01T00:00:00.000Z',
        },
        {
          id: 'job-http',
          role: 'Backend Intern',
          company: 'Beta Systems',
          url: 'http://careers.example.net/jobs/42',
          matchingSkills: ['TypeScript'],
          missingSkills: [],
          prepSteps: ['Practice API design'],
          status: 'Interview',
          updatedAt: '2026-05-02T00:00:00.000Z',
        },
      ],
      weeklyPlan: [
        {
          id: 'wp-1',
          day: 'Monday',
          focus: 'Finish container lab',
          minutes: 45,
          module: 'Roadmap',
          completed: true,
        },
      ],
      resumeDraft: 'Meera — Platform Engineer candidate',
    };

    const filePath = sessionFilePath(sid);
    const rawJson = JSON.stringify(legacyRecord, null, 2);
    fs.mkdirSync(getDataDir(), { recursive: true });
    fs.writeFileSync(filePath, rawJson, 'utf-8');

    const loaded = getMemory(sid);

    // Unsafe non-HTTP links are sanitized to safe empty/undefined values in memory
    expect(loaded.learningTasks[0].resourceUrl).toBe('');
    expect(loaded.projects[0].githubUrl).toBeUndefined();
    expect(loaded.opportunities[0].sourceUrl).toBe('');
    expect(loaded.applications[0].url).toBeUndefined();

    // Valid http/https links are preserved
    expect(loaded.learningTasks[1].resourceUrl).toBe('http://example.com/linux-guide');
    expect(loaded.projects[1].githubUrl).toBe('https://github.com/meera/api-gateway');
    expect(loaded.opportunities[1].sourceUrl).toBe('https://cloudguild.example.org/hack');
    expect(loaded.applications[1].url).toBe('http://careers.example.net/jobs/42');

    // Other student data and completed work are preserved
    expect(loaded.revision).toBe(4);
    expect(loaded.profile.name).toBe('Meera');
    expect(loaded.profile.selectedCareer).toBe('Platform Engineer');
    expect(loaded.profile.currentSkills).toEqual(['TypeScript', 'Linux']);
    expect(loaded.targetSkills).toEqual(['Kubernetes']);
    expect(loaded.resumeDraft).toBe('Meera — Platform Engineer candidate');
    expect(loaded.roadmap[0].completed).toBe(true);
    expect(loaded.learningTasks[0].completed).toBe(true);
    expect(loaded.projects[0].status).toBe('Completed');
    expect(loaded.projects[0].milestones[0].done).toBe(true);
    expect(loaded.opportunities[0].bookmarked).toBe(true);
    expect(loaded.applications[0].status).toBe('Applied');
    expect(loaded.weeklyPlan[0].completed).toBe(true);

    // Reading does not modify the raw persisted file
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(rawJson);

    // Subsequent unrelated save succeeds and persists cleanly
    const saved = saveMemory({
      ...loaded,
      resumeDraft: 'Meera — Platform Engineer candidate (updated)',
    });
    expect(saved.revision).toBe(5);
    expect(saved.resumeDraft).toBe('Meera — Platform Engineer candidate (updated)');

    const reloaded = getMemory(sid);
    expect(reloaded.revision).toBe(5);
    expect(reloaded.resumeDraft).toBe('Meera — Platform Engineer candidate (updated)');
    expect(reloaded.learningTasks[0].resourceUrl).toBe('');
    expect(reloaded.projects[0].githubUrl).toBeUndefined();
    expect(reloaded.opportunities[0].sourceUrl).toBe('');
    expect(reloaded.applications[0].url).toBeUndefined();
    expect(reloaded.learningTasks[1].resourceUrl).toBe('http://example.com/linux-guide');
    expect(reloaded.projects[1].githubUrl).toBe('https://github.com/meera/api-gateway');
    expect(reloaded.opportunities[1].sourceUrl).toBe('https://cloudguild.example.org/hack');
    expect(reloaded.applications[1].url).toBe('http://careers.example.net/jobs/42');
    expect(reloaded.projects[0].status).toBe('Completed');
    expect(reloaded.learningTasks[0].completed).toBe(true);
  });

  it('recovers from transient Windows EPERM/EBUSY rename locks without losing data', () => {
    const sid = `${RUN_ID}-transient-rename`;
    const m0 = getMemory(sid);
    const origRename = fs.renameSync.bind(fs);
    let calls = 0;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      calls++;
      if (calls === 1) {
        throw Object.assign(new Error('EPERM: transient lock'), { code: 'EPERM' });
      }
      origRename(from, to);
    });

    const saved = saveMemory({ ...m0, resumeDraft: 'Survived transient lock' });
    expect(calls).toBe(2);
    expect(saved.revision).toBe(2);
    expect(getMemory(sid).resumeDraft).toBe('Survived transient lock');
  });

  it('surfaces safe non-destructive error on OS read failures without leaking paths', () => {
    const sid = `${RUN_ID}-io-fail`;
    const seeded = getMemory(sid);
    saveMemory({ ...seeded, resumeDraft: 'Important student data' });
    const filePath = sessionFilePath(sid);
    const originalBytes = fs.readFileSync(filePath, 'utf-8');

    vi.spyOn(fs, 'readFileSync').mockImplementation(() => {
      const err = Object.assign(
        new Error(`EACCES: permission denied, open '${filePath}' Important student data`),
        { code: 'EACCES' }
      );
      throw err;
    });

    let caught: unknown;
    try {
      getMemory(sid);
    } catch (err) {
      caught = err;
    }
    assertSafeStorageError(caught, sid, ['EACCES', 'Important student data']);
    expect((caught as MemoryStorageReadError).code).toBe('MEMORY_STORAGE_READ_ERROR');
    expect((caught as MemoryStorageReadError).recoverySupported).toBe(false);
    expect(() => saveMemory({ ...seeded, resumeDraft: 'Attempt overwrite' })).toThrow(
      MemoryStorageReadError
    );
    expect(() => recoverCorruptedMemory(sid)).toThrow(MemoryStorageReadError);

    vi.restoreAllMocks();
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(originalBytes);
    expect(getMemory(sid).resumeDraft).toBe('Important student data');
  });

  it('explicit recovery quarantines corrupted bytes and restores working session without data loss', () => {
    const sid = `${RUN_ID}-recover-corrupt`;
    const filePath = sessionFilePath(sid);
    const originalCorrupt = '{"sessionId":"' + sid + '","broken": ';
    fs.mkdirSync(getDataDir(), { recursive: true });
    fs.writeFileSync(filePath, originalCorrupt, 'utf-8');

    const recovered = recoverCorruptedMemory(sid);
    expect(recovered.quarantined).toBe(true);
    expect(recovered.memory.sessionId).toBe(sid);
    expect(recovered.memory.revision).toBe(1);
    expect(recovered.memory.generation).toBeTruthy();
    expect(recovered.memory.generation).not.toBe(LEGACY_SESSION_GENERATION);
    expect(recovered.memory.profile.selectedCareer).toBe('');

    const quarantineFiles = fs
      .readdirSync(getQuarantineDir())
      .filter((name) => name.startsWith(`${sid}.corrupt-`));
    expect(quarantineFiles).toHaveLength(1);
    expect(fs.readFileSync(path.join(getQuarantineDir(), quarantineFiles[0]), 'utf-8')).toBe(
      originalCorrupt
    );

    const savedAfter = saveMemory({ ...recovered.memory, resumeDraft: 'Fresh after recovery' });
    expect(savedAfter.revision).toBe(2);
    expect(getMemory(sid).resumeDraft).toBe('Fresh after recovery');

    // Healthy session refuses recovery so repeated calls or healthy sessions cannot lose data
    expect(() => recoverCorruptedMemory(sid)).toThrow(MemorySessionHealthyError);
    expect(getMemory(sid).resumeDraft).toBe('Fresh after recovery');

    // Failed quarantine move preserves original corrupted bytes
    const sidFailQuarantine = `${RUN_ID}-fail-quarantine`;
    const fqPath = sessionFilePath(sidFailQuarantine);
    fs.writeFileSync(fqPath, '{corrupted-preserve-me', 'utf-8');
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('EACCES quarantine denied'), { code: 'EACCES' });
    });
    expect(() => recoverCorruptedMemory(sidFailQuarantine)).toThrow(MemoryStorageReadError);
    vi.restoreAllMocks();
    expect(fs.readFileSync(fqPath, 'utf-8')).toBe('{corrupted-preserve-me');

    // Failed staging before quarantine throws generic MemoryStorageReadError and preserves corrupted primary bytes
    const sidFailInit = `${RUN_ID}-fail-init`;
    const fiPath = writeCorruptedSession(sidFailInit, '{corrupted-before-disk-full');
    const origWrite = fs.writeFileSync.bind(fs);
    vi.spyOn(fs, 'writeFileSync').mockImplementation((target, data, opts) => {
      if (String(target).endsWith('.tmp')) {
        throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      }
      return origWrite(target, data, opts);
    });
    const stagingErr = captureError(() => recoverCorruptedMemory(sidFailInit));
    assertSafeStorageError(stagingErr, sidFailInit, ['ENOSPC']);
    expect((stagingErr as MemoryStorageReadError).code).toBe('MEMORY_STORAGE_READ_ERROR');
    expect((stagingErr as MemoryStorageReadError).recoverySupported).toBe(false);
    vi.restoreAllMocks();

    expect(fs.readFileSync(fiPath, 'utf-8')).toBe('{corrupted-before-disk-full');
    expect(listTempFiles(sidFailInit)).toHaveLength(0);
    expect(listQuarantineFiles(sidFailInit)).toHaveLength(0);
    expect(fs.existsSync(pendingMarkerPath(sidFailInit))).toBe(false);
    expect(() => getMemory(sidFailInit)).toThrow(MemoryStorageReadError);

    // Once storage is writable again, recovery succeeds and quarantines the original bytes
    const retriedRecovery = recoverCorruptedMemory(sidFailInit);
    expect(retriedRecovery.quarantined).toBe(true);
    expect(retriedRecovery.memory.revision).toBe(1);
    expect(retriedRecovery.memory.generation).toBeTruthy();
    expect(retriedRecovery.memory.generation).not.toBe(LEGACY_SESSION_GENERATION);
    const initQuarantines = listQuarantineFiles(sidFailInit);
    expect(initQuarantines).toHaveLength(1);
    expect(fs.readFileSync(path.join(getQuarantineDir(), initQuarantines[0]), 'utf-8')).toBe(
      '{corrupted-before-disk-full'
    );
    const reloadedInit = getMemory(sidFailInit);
    expect(reloadedInit.revision).toBe(1);
    expect(reloadedInit.generation).toBe(retriedRecovery.memory.generation);

    // Bounded quarantine retention per session
    const sidCap = `${RUN_ID}-quarantine-cap`;
    for (let i = 0; i < MAX_QUARANTINE_FILES_PER_SESSION + 3; i++) {
      fs.writeFileSync(sessionFilePath(sidCap), `{bad-${i}`, 'utf-8');
      recoverCorruptedMemory(sidCap);
    }
    const cappedFiles = fs
      .readdirSync(getQuarantineDir())
      .filter((name) => name.startsWith(`${sidCap}.corrupt-`));
    expect(cappedFiles.length).toBeLessThanOrEqual(MAX_QUARANTINE_FILES_PER_SESSION);

    // Recovery on a missing session initializes cleanly once, then rejects repeat recovery
    const missingSid = `${RUN_ID}-recover-missing`;
    const missingRecovery = recoverCorruptedMemory(missingSid);
    expect(missingRecovery.quarantined).toBe(false);
    expect(missingRecovery.memory.sessionId).toBe(missingSid);
    expect(missingRecovery.memory.revision).toBe(1);
    expect(missingRecovery.memory.generation).toBeTruthy();
    expect(missingRecovery.memory.generation).not.toBe(LEGACY_SESSION_GENERATION);
    expect(() => recoverCorruptedMemory(missingSid)).toThrow(MemorySessionHealthyError);
  });

  it('rolls back quarantined bytes to primary and removes pending marker when final recovery rename fails', () => {
    const sid = `${RUN_ID}-rollback-ok`;
    const corruptBytes = '{"broken": "rollback-ok"';
    const filePath = writeCorruptedSession(sid, corruptBytes);
    const origRename = fs.renameSync.bind(fs);

    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(from).endsWith('.tmp') && String(to) === filePath) {
        throw Object.assign(new Error(`EIO: final commit failed for ${filePath}`), { code: 'EIO' });
      }
      origRename(from, to);
    });

    const commitErr = captureError(() => recoverCorruptedMemory(sid));
    assertSafeStorageError(commitErr, sid, ['EIO']);
    expect((commitErr as MemoryStorageReadError).code).toBe('MEMORY_STORAGE_READ_ERROR');
    expect((commitErr as MemoryStorageReadError).recoverySupported).toBe(false);
    vi.restoreAllMocks();

    expect(fs.readFileSync(filePath, 'utf-8')).toBe(corruptBytes);
    expect(listQuarantineFiles(sid)).toHaveLength(0);
    expect(fs.existsSync(pendingMarkerPath(sid))).toBe(false);
    expect(listTempFiles(sid)).toHaveLength(0);

    const readErr = captureError(() => getMemory(sid));
    assertSafeStorageError(readErr, sid);
    expect((readErr as MemoryStorageReadError).code).toBe('MEMORY_STORAGE_CORRUPTED');
    expect((readErr as MemoryStorageReadError).recoverySupported).toBe(true);

    const recovered = recoverCorruptedMemory(sid);
    expect(recovered.quarantined).toBe(true);
    expect(recovered.memory.revision).toBe(1);
    expect(recovered.memory.generation).toBeTruthy();
    expect(recovered.memory.generation).not.toBe(LEGACY_SESSION_GENERATION);
    const quarantined = listQuarantineFiles(sid);
    expect(quarantined).toHaveLength(1);
    expect(fs.readFileSync(path.join(getQuarantineDir(), quarantined[0]), 'utf-8')).toBe(
      corruptBytes
    );
    const reloaded = getMemory(sid);
    expect(reloaded.revision).toBe(1);
    expect(reloaded.generation).toBe(recovered.memory.generation);
  });

  it('preserves quarantine and pending marker on failed rollback and blocks normal GET from creating fresh state', () => {
    const sid = `${RUN_ID}-rollback-fail`;
    const corruptBytes = '{"broken": "preserve-on-double-fault"';
    const filePath = writeCorruptedSession(sid, corruptBytes);
    const origRename = fs.renameSync.bind(fs);

    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      const fromStr = String(from);
      if (String(to) === filePath && (fromStr.endsWith('.tmp') || fromStr.includes('.corrupt-'))) {
        throw Object.assign(new Error(`EIO: rename failed for ${fromStr}`), { code: 'EIO' });
      }
      origRename(from, to);
    });

    const commitErr = captureError(() => recoverCorruptedMemory(sid));
    assertSafeStorageError(commitErr, sid, ['EIO']);
    expect((commitErr as MemoryStorageReadError).code).toBe('MEMORY_STORAGE_READ_ERROR');
    expect((commitErr as MemoryStorageReadError).recoverySupported).toBe(false);
    vi.restoreAllMocks();

    expect(fs.existsSync(filePath)).toBe(false);
    expect(listTempFiles(sid)).toHaveLength(0);
    const quarantined = listQuarantineFiles(sid);
    expect(quarantined).toHaveLength(1);
    expect(fs.readFileSync(path.join(getQuarantineDir(), quarantined[0]), 'utf-8')).toBe(
      corruptBytes
    );
    expect(fs.existsSync(pendingMarkerPath(sid))).toBe(true);

    // Normal GET/save/reset must not silently treat the missing primary as a brand-new session
    const getErr = captureError(() => getMemory(sid));
    assertSafeStorageError(getErr, sid);
    expect((getErr as MemoryStorageReadError).code).toBe('MEMORY_STORAGE_CORRUPTED');
    expect((getErr as MemoryStorageReadError).recoverySupported).toBe(true);
    expect(fs.existsSync(filePath)).toBe(false);
    expect(() => saveMemory(createEmptyMemory(sid))).toThrow(MemoryStorageReadError);
    expect(() => resetMemory(sid)).toThrow(MemoryStorageReadError);
    expect(fs.existsSync(filePath)).toBe(false);

    // Explicit recovery completes the pending recovery, removes marker, and retains quarantine
    const completed = recoverCorruptedMemory(sid);
    expect(completed.quarantined).toBe(true);
    expect(completed.memory.revision).toBe(1);
    expect(completed.memory.generation).toBeTruthy();
    expect(completed.memory.generation).not.toBe(LEGACY_SESSION_GENERATION);
    expect(fs.existsSync(pendingMarkerPath(sid))).toBe(false);
    expect(fs.existsSync(filePath)).toBe(true);
    expect(listQuarantineFiles(sid)).toHaveLength(1);
    expect(fs.readFileSync(path.join(getQuarantineDir(), quarantined[0]), 'utf-8')).toBe(
      corruptBytes
    );
    const reloaded = getMemory(sid);
    expect(reloaded.revision).toBe(1);
    expect(reloaded.generation).toBe(completed.memory.generation);

    const savedAfterPending = saveMemory({ ...completed.memory, resumeDraft: 'After pending recovery' });
    expect(savedAfterPending.revision).toBe(2);
    expect(savedAfterPending.generation).toBe(completed.memory.generation);
  });

  it('applies quarantine retention only after a successful recovery commit', () => {
    const sid = `${RUN_ID}-retention-after-commit`;
    for (let i = 0; i < MAX_QUARANTINE_FILES_PER_SESSION; i++) {
      writeCorruptedSession(sid, `{bad-seed-${i}`);
      const res = recoverCorruptedMemory(sid);
      expect(res.quarantined).toBe(true);
    }

    const seededQuarantines = listQuarantineFiles(sid).sort();
    expect(seededQuarantines).toHaveLength(MAX_QUARANTINE_FILES_PER_SESSION);

    // Final-rename failure with successful rollback must not prune any existing quarantine files
    const latestCorrupt = '{bad-after-cap-commit-fail';
    const filePath = writeCorruptedSession(sid, latestCorrupt);
    const origRename = fs.renameSync.bind(fs);
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(from).endsWith('.tmp') && String(to) === filePath) {
        throw Object.assign(new Error('EIO: commit fail'), { code: 'EIO' });
      }
      origRename(from, to);
    });
    expect(() => recoverCorruptedMemory(sid)).toThrow(MemoryStorageReadError);
    vi.restoreAllMocks();

    expect(listQuarantineFiles(sid).sort()).toEqual(seededQuarantines);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(latestCorrupt);

    // Final-rename failure with failed rollback must preserve all existing + new quarantine files
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      const fromStr = String(from);
      if (String(to) === filePath && (fromStr.endsWith('.tmp') || fromStr.includes('.corrupt-'))) {
        throw Object.assign(new Error('EIO: commit and rollback fail'), { code: 'EIO' });
      }
      origRename(from, to);
    });
    expect(() => recoverCorruptedMemory(sid)).toThrow(MemoryStorageReadError);
    vi.restoreAllMocks();

    const afterFailedRollback = listQuarantineFiles(sid).sort();
    expect(afterFailedRollback).toHaveLength(MAX_QUARANTINE_FILES_PER_SESSION + 1);
    for (const seeded of seededQuarantines) {
      expect(afterFailedRollback).toContain(seeded);
    }
    const newQuarantines = afterFailedRollback.filter((name) => !seededQuarantines.includes(name));
    expect(newQuarantines).toHaveLength(1);
    const newQuarantine = newQuarantines[0];
    expect(fs.readFileSync(path.join(getQuarantineDir(), newQuarantine), 'utf-8')).toBe(
      latestCorrupt
    );

    // Once pending recovery commits successfully, retention prunes down to the per-session cap
    const committed = recoverCorruptedMemory(sid);
    expect(committed.quarantined).toBe(true);
    expect(committed.memory.generation).toBeTruthy();
    expect(committed.memory.generation).not.toBe(LEGACY_SESSION_GENERATION);
    const afterCommit = listQuarantineFiles(sid);
    expect(afterCommit).toHaveLength(MAX_QUARANTINE_FILES_PER_SESSION);
    expect(afterCommit).toContain(newQuarantine);
    expect(fs.readFileSync(path.join(getQuarantineDir(), newQuarantine), 'utf-8')).toBe(
      latestCorrupt
    );
  });
});
