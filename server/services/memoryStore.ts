import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  createEmptyMemory,
  EducationStageSchema,
  LEGACY_SESSION_GENERATION,
  SafeHttpUrlSchema,
  StudentMemory,
} from '../../src/shared/types.js';
import { SavedWeeklyPlanItemSchema } from './adaptivePlan.js';
import { CareerRecommendationItemSchema } from './aiContracts.js';
import {
  InteractionSchema,
  JobApplicationSchema,
  LearningTaskSchema,
  OpportunityItemSchema,
  ProjectItemSchema,
  RoadmapMilestoneSchema,
} from './memoryPatch.js';

const VALID_SESSION_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const TRANSIENT_RENAME_ERRNOS = new Set(['EPERM', 'EBUSY']);
const MAX_RENAME_RETRIES = 3;
const RENAME_RETRY_DELAY_MS = 10;
export const MAX_QUARANTINE_FILES_PER_SESSION = 5;
/**
 * Soft global cap across sessions. Quarantine files referenced by any valid
 * `.pending-<sid>.json` recovery marker are excluded from deletion, and unreadable or
 * malformed markers prevent unsafe global pruning; caps may temporarily be exceeded
 * while recoveries remain pending.
 */
export const MAX_TOTAL_QUARANTINE_FILES = 100;
const PENDING_MARKER_PREFIX = '.pending-';
const PENDING_MARKER_SUFFIX = '.json';

export const MEMORY_STORAGE_CORRUPTED_MESSAGE =
  'Saved session data is corrupted or invalid and was preserved without overwriting. Reset or recover your session to start fresh.';

export const MEMORY_STORAGE_READ_ERROR_MESSAGE =
  'Session storage could not be read and was not overwritten. Please check storage availability or try again later.';

export const MEMORY_SESSION_HEALTHY_MESSAGE =
  'Session storage is healthy; recovery is only allowed for corrupted sessions.';

export type MemoryStorageReadReason = 'corrupted' | 'io';

const StoredProfileSchema = z.object({
  name: z.string().default('Student'),
  stage: EducationStageSchema,
  interests: z.array(z.string()).default([]),
  strengths: z.array(z.string()).default([]),
  currentSkills: z.array(z.string()).default([]),
  aspirations: z.string().default(''),
  dailyMinutes: z.number().int().min(10).max(600),
  learningStyle: z
    .enum(['Hands-on Projects', 'Structured Courses', 'Reading & Docs', 'Mixed'])
    .default('Mixed'),
  selectedCareer: z.string().default(''),
  summaryBio: z.string().default(''),
});

/**
 * Conservatively normalizes persisted URL strings on read so legacy non-http or unsafe
 * user-provided URLs do not mark an otherwise valid student session file as corrupted.
 * Preserves valid http/https URLs (trimmed) and clears invalid strings in memory without
 * modifying the original file on read or relaxing strict input validation.
 */
function normalizeStoredUrl<T extends '' | undefined>(raw: string, fallback: T): string | T {
  const result = SafeHttpUrlSchema.safeParse(raw);
  return result.success ? result.data : fallback;
}

const StoredSafeUrlSchema = z.string().transform((raw) => normalizeStoredUrl(raw, ''));
const StoredOptionalSafeUrlSchema = z
  .string()
  .transform((raw) => normalizeStoredUrl(raw, undefined))
  .optional();

const StoredLearningTaskSchema = LearningTaskSchema.extend({
  resourceUrl: StoredSafeUrlSchema,
});

const StoredProjectItemSchema = ProjectItemSchema.extend({
  githubUrl: StoredOptionalSafeUrlSchema,
});

const StoredOpportunityItemSchema = OpportunityItemSchema.extend({
  sourceUrl: StoredSafeUrlSchema,
});

const StoredJobApplicationSchema = JobApplicationSchema.extend({
  url: StoredOptionalSafeUrlSchema,
});

const StoredStudentMemorySchema = z.object({
  sessionId: z.string().min(1),
  revision: z.number().int().min(0).optional(),
  generation: z.string().min(1).optional(),
  profile: StoredProfileSchema,
  recommendations: z.array(CareerRecommendationItemSchema),
  roadmap: z.array(RoadmapMilestoneSchema),
  targetSkills: z.array(z.string()),
  learningTasks: z.array(StoredLearningTaskSchema),
  projects: z.array(StoredProjectItemSchema),
  opportunities: z.array(StoredOpportunityItemSchema),
  resumeDraft: z.string(),
  applications: z.array(StoredJobApplicationSchema),
  weeklyPlan: z.array(SavedWeeklyPlanItemSchema),
  recentInteractions: z.array(InteractionSchema),
  updatedAt: z.string(),
});

/**
 * Typed error raised when an existing session file cannot be read, parsed, or validated.
 * Carries only a generic actionable user-facing message so HTTP handlers can surface 503
 * without leaking file paths, session IDs, raw data, or stack traces.
 */
export class MemoryStorageReadError extends Error {
  readonly code: 'MEMORY_STORAGE_CORRUPTED' | 'MEMORY_STORAGE_READ_ERROR';
  readonly reason: MemoryStorageReadReason;
  readonly recoverySupported: boolean;

  constructor(
    message = MEMORY_STORAGE_READ_ERROR_MESSAGE,
    options?: ErrorOptions & { reason?: MemoryStorageReadReason }
  ) {
    super(message, options);
    this.name = 'MemoryStorageReadError';
    this.reason = options?.reason ?? 'io';
    this.recoverySupported = this.reason === 'corrupted';
    this.code =
      this.reason === 'corrupted' ? 'MEMORY_STORAGE_CORRUPTED' : 'MEMORY_STORAGE_READ_ERROR';
  }
}

export class MemorySessionHealthyError extends Error {
  readonly code = 'SESSION_NOT_CORRUPTED';

  constructor(message = MEMORY_SESSION_HEALTHY_MESSAGE) {
    super(message);
    this.name = 'MemorySessionHealthyError';
  }
}

export class MemoryConflictError extends Error {
  readonly code = 'REVISION_CONFLICT';
  readonly currentRevision: number;
  readonly currentGeneration: string;

  constructor(message: string, currentRevision: number, currentGeneration: string) {
    super(message);
    this.name = 'MemoryConflictError';
    this.currentRevision = currentRevision;
    this.currentGeneration = currentGeneration;
  }
}

function generateSessionGeneration(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function getDataDir(): string {
  const configured = process.env.CAREEROS_DATA_DIR?.trim();
  return configured ? path.resolve(configured) : path.resolve(process.cwd(), '.data', 'sessions');
}

export function getQuarantineDir(): string {
  return path.resolve(getDataDir(), '..', 'quarantine');
}

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
}

function getPendingRecoveryMarkerPath(quarantineDir: string, sid: string): string {
  return path.join(quarantineDir, `${PENDING_MARKER_PREFIX}${sid}${PENDING_MARKER_SUFFIX}`);
}

function hasPendingRecoveryMarker(sid: string): boolean {
  return fs.existsSync(getPendingRecoveryMarkerPath(getQuarantineDir(), sid));
}

function cleanupFileQuietly(targetPath: string): void {
  if (fs.existsSync(targetPath)) {
    try {
      fs.unlinkSync(targetPath);
    } catch {
      // Ignore best-effort cleanup failure
    }
  }
}

function toIoStorageError(err: unknown): MemoryStorageReadError {
  if (err instanceof MemoryStorageReadError) {
    return err;
  }
  return new MemoryStorageReadError(MEMORY_STORAGE_READ_ERROR_MESSAGE, {
    cause: err,
    reason: 'io',
  });
}

interface PendingMarkerInspection {
  protectedPaths: Set<string>;
  hasUnsafeGlobalMarker: boolean;
  hasUnsafeSessionMarker: boolean;
}

function isValidPendingQuarantineFilename(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) {
    return false;
  }
  if (value.includes('\0') || value.includes('/') || value.includes('\\') || value.trim() !== value) {
    return false;
  }
  if (value === '.' || value === '..' || value !== path.basename(value)) {
    return false;
  }
  return value.includes('.corrupt-');
}

function readPendingMarkerTarget(quarantineDir: string, markerPath: string): string | null {
  try {
    const raw = fs.readFileSync(markerPath, 'utf-8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const candidate = (parsed as { quarantineFile?: unknown }).quarantineFile;
    if (!isValidPendingQuarantineFilename(candidate)) {
      return null;
    }
    return path.join(quarantineDir, candidate);
  } catch {
    return null;
  }
}

function inspectPendingRecoveryMarkers(
  quarantineDir: string,
  dirNames: string[],
  sid: string
): PendingMarkerInspection {
  const protectedPaths = new Set<string>();
  let hasUnsafeGlobalMarker = false;
  let hasUnsafeSessionMarker = false;

  for (const name of dirNames) {
    if (!name.startsWith(PENDING_MARKER_PREFIX) || !name.endsWith(PENDING_MARKER_SUFFIX)) {
      continue;
    }

    const markerSid = name.slice(PENDING_MARKER_PREFIX.length, -PENDING_MARKER_SUFFIX.length);
    const markerPath = path.join(quarantineDir, name);
    const targetPath = VALID_SESSION_ID.test(markerSid)
      ? readPendingMarkerTarget(quarantineDir, markerPath)
      : null;

    if (targetPath === null) {
      hasUnsafeGlobalMarker = true;
      if (markerSid === sid) {
        hasUnsafeSessionMarker = true;
      }
      continue;
    }

    protectedPaths.add(targetPath);
  }

  return { protectedPaths, hasUnsafeGlobalMarker, hasUnsafeSessionMarker };
}

/**
 * Prunes excess quarantine files after a successful recovery commit.
 *
 * Excludes `preservePath` and every quarantine file referenced by any valid
 * `.pending-<sid>.json` recovery marker from both per-session and global deletion,
 * including during another session's recovery. Fails safe by skipping global pruning
 * if any pending marker is unreadable or malformed (and skipping per-session pruning
 * if the current session's own marker is unsafe); limits may temporarily be exceeded
 * while recoveries are pending and converge once pending markers are cleared.
 */
function pruneQuarantineRetention(
  quarantineDir: string,
  sid: string,
  preservePath?: string
): void {
  let dirNames: string[];
  let entries: { name: string; fullPath: string; mtimeMs: number }[];
  try {
    dirNames = fs.readdirSync(quarantineDir);
    entries = dirNames
      .filter((name) => name.includes('.corrupt-') && !name.startsWith(PENDING_MARKER_PREFIX))
      .map((name) => {
        const fullPath = path.join(quarantineDir, name);
        const stat = fs.statSync(fullPath);
        return { name, fullPath, mtimeMs: stat.mtimeMs };
      })
      .sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
  } catch {
    return;
  }

  const markerInspection = inspectPendingRecoveryMarkers(quarantineDir, dirNames, sid);
  const isProtected = (fullPath: string): boolean =>
    fullPath === preservePath || markerInspection.protectedPaths.has(fullPath);

  const sessionPrefix = `${sid}.corrupt-`;
  const sessionEntries = entries.filter((e) => e.name.startsWith(sessionPrefix));
  const toDelete = new Set<string>();

  if (
    !markerInspection.hasUnsafeSessionMarker &&
    sessionEntries.length > MAX_QUARANTINE_FILES_PER_SESSION
  ) {
    const excess = sessionEntries.length - MAX_QUARANTINE_FILES_PER_SESSION;
    const candidates = sessionEntries.filter((e) => !isProtected(e.fullPath));
    for (const old of candidates.slice(0, excess)) {
      toDelete.add(old.fullPath);
    }
  }

  const remaining = entries.filter((e) => !toDelete.has(e.fullPath));
  if (!markerInspection.hasUnsafeGlobalMarker && remaining.length > MAX_TOTAL_QUARANTINE_FILES) {
    const excess = remaining.length - MAX_TOTAL_QUARANTINE_FILES;
    const candidates = remaining.filter((e) => !isProtected(e.fullPath));
    for (const old of candidates.slice(0, excess)) {
      toDelete.add(old.fullPath);
    }
  }

  for (const target of toDelete) {
    try {
      fs.unlinkSync(target);
    } catch {
      // Ignore best-effort quarantine retention cleanup errors
    }
  }
}

function requireValidSessionId(raw: string | undefined): string {
  if (typeof raw !== 'string') {
    throw new Error('Session ID is required.');
  }
  const trimmed = raw.trim();
  if (!VALID_SESSION_ID.test(trimmed)) {
    throw new Error('Invalid session ID.');
  }
  return trimmed;
}

function parseAndValidateStoredMemory(
  raw: string,
  sid: string
): StudentMemory & { generation: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new MemoryStorageReadError(MEMORY_STORAGE_CORRUPTED_MESSAGE, {
      cause: err,
      reason: 'corrupted',
    });
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MemoryStorageReadError(MEMORY_STORAGE_CORRUPTED_MESSAGE, { reason: 'corrupted' });
  }

  const validated = StoredStudentMemorySchema.safeParse(parsed);
  if (!validated.success || validated.data.sessionId !== sid) {
    throw new MemoryStorageReadError(MEMORY_STORAGE_CORRUPTED_MESSAGE, { reason: 'corrupted' });
  }

  return {
    ...validated.data,
    revision: validated.data.revision ?? 0,
    generation: validated.data.generation ?? LEGACY_SESSION_GENERATION,
  };
}

function readExistingSessionRaw(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    const errno = err as NodeJS.ErrnoException | undefined;
    if (errno?.code === 'ENOENT') {
      return null;
    }
    throw new MemoryStorageReadError(MEMORY_STORAGE_READ_ERROR_MESSAGE, {
      cause: err,
      reason: 'io',
    });
  }
}

function sleepSyncMs(ms: number): void {
  const view = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(view, 0, 0, ms);
}

function renameSyncWithTransientRetry(tmpPath: string, filePath: string): void {
  for (let attempt = 0; attempt <= MAX_RENAME_RETRIES; attempt++) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (!code || !TRANSIENT_RENAME_ERRNOS.has(code) || attempt >= MAX_RENAME_RETRIES) {
        throw err;
      }
      sleepSyncMs(RENAME_RETRY_DELAY_MS * (attempt + 1));
    }
  }
}

function createTempSessionPath(filePath: string): string {
  return `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
}

function buildNextSnapshot(
  memory: StudentMemory,
  sid: string,
  generation?: string
): StudentMemory {
  const currentRev =
    typeof memory.revision === 'number' && Number.isInteger(memory.revision) && memory.revision >= 0
      ? memory.revision
      : 0;
  const resolvedGeneration =
    generation ??
    (typeof memory.generation === 'string' && memory.generation.length > 0
      ? memory.generation
      : generateSessionGeneration());
  return {
    ...memory,
    sessionId: sid,
    generation: resolvedGeneration,
    revision: currentRev + 1,
    updatedAt: new Date().toISOString(),
  };
}

function stageSnapshotToTemp(filePath: string, snapshot: StudentMemory): string {
  const tmpPath = createTempSessionPath(filePath);
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf-8');
    return tmpPath;
  } catch (err) {
    cleanupFileQuietly(tmpPath);
    throw err;
  }
}

function writeSnapshotAtomically(filePath: string, snapshot: StudentMemory): void {
  const tmpPath = stageSnapshotToTemp(filePath, snapshot);
  try {
    renameSyncWithTransientRetry(tmpPath, filePath);
  } catch (err) {
    cleanupFileQuietly(tmpPath);
    throw err;
  }
}

export function getMemory(rawSessionId: string | undefined): StudentMemory {
  const sid = requireValidSessionId(rawSessionId);
  const dataDir = getDataDir();
  try {
    ensureDir(dataDir);
  } catch (err) {
    throw toIoStorageError(err);
  }

  const filePath = path.join(dataDir, `${sid}.json`);
  const raw = readExistingSessionRaw(filePath);
  if (raw === null) {
    if (hasPendingRecoveryMarker(sid)) {
      throw new MemoryStorageReadError(MEMORY_STORAGE_CORRUPTED_MESSAGE, {
        reason: 'corrupted',
      });
    }
    const fresh = createEmptyMemory(sid, generateSessionGeneration());
    return saveMemory(fresh);
  }

  return parseAndValidateStoredMemory(raw, sid);
}

export function saveMemory(memory: StudentMemory): StudentMemory {
  const sid = requireValidSessionId(memory.sessionId);
  const dataDir = getDataDir();
  ensureDir(dataDir);
  const filePath = path.join(dataDir, `${sid}.json`);

  const incomingRev =
    memory.revision === undefined
      ? 0
      : typeof memory.revision === 'number' && Number.isInteger(memory.revision) && memory.revision >= 0
        ? memory.revision
        : -1;
  const incomingGen =
    memory.generation === undefined
      ? LEGACY_SESSION_GENERATION
      : typeof memory.generation === 'string' && memory.generation.length > 0
        ? memory.generation
        : '';

  // Prevent accidental writes over corrupted/unreadable files or stale generation/revision snapshots.
  const existingRaw = readExistingSessionRaw(filePath);
  let persistedGeneration = incomingGen || LEGACY_SESSION_GENERATION;
  if (existingRaw !== null) {
    const existing = parseAndValidateStoredMemory(existingRaw, sid);
    if (incomingGen !== existing.generation) {
      throw new MemoryConflictError(
        'Stale memory generation.',
        existing.revision,
        existing.generation
      );
    }
    if (incomingRev !== existing.revision) {
      throw new MemoryConflictError(
        'Stale memory revision.',
        existing.revision,
        existing.generation
      );
    }
    persistedGeneration = existing.generation;
  } else if (hasPendingRecoveryMarker(sid)) {
    throw new MemoryStorageReadError(MEMORY_STORAGE_CORRUPTED_MESSAGE, {
      reason: 'corrupted',
    });
  }

  const snapshot = buildNextSnapshot(memory, sid, persistedGeneration);
  writeSnapshotAtomically(filePath, snapshot);
  return snapshot;
}

function generateNextSessionGeneration(previousGeneration?: string): string {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateSessionGeneration();
    if (candidate !== previousGeneration && candidate !== LEGACY_SESSION_GENERATION) {
      return candidate;
    }
  }
  throw new Error('Unable to generate a distinct session generation.');
}

/**
 * Resets a readable session back to empty defaults while atomically issuing a new
 * unpredictable non-legacy generation and preserving monotonic revision ordering
 * (`current.revision + 1`) so pre-reset stale writes and delayed AI requests fail.
 *
 * If the existing session file is unreadable or malformed (or has a pending recovery
 * marker), throws `MemoryStorageReadError` and refuses to overwrite without explicit
 * recovery. If staging or committing the reset fails, leaves the existing session
 * file and its prior generation/revision intact.
 */
export function resetMemory(rawSessionId: string | undefined): StudentMemory {
  const sid = requireValidSessionId(rawSessionId);
  const dataDir = getDataDir();
  try {
    ensureDir(dataDir);
  } catch (err) {
    throw toIoStorageError(err);
  }

  const filePath = path.join(dataDir, `${sid}.json`);
  const existingRaw = readExistingSessionRaw(filePath);
  let currentRevision = 0;
  let previousGeneration: string | undefined;

  if (existingRaw === null) {
    if (hasPendingRecoveryMarker(sid)) {
      throw new MemoryStorageReadError(MEMORY_STORAGE_CORRUPTED_MESSAGE, {
        reason: 'corrupted',
      });
    }
  } else {
    const existing = parseAndValidateStoredMemory(existingRaw, sid);
    currentRevision = existing.revision;
    previousGeneration = existing.generation;
  }

  const nextGeneration = generateNextSessionGeneration(previousGeneration);
  const fresh = createEmptyMemory(sid, nextGeneration);
  fresh.revision = currentRevision;
  const snapshot = buildNextSnapshot(fresh, sid, nextGeneration);

  try {
    writeSnapshotAtomically(filePath, snapshot);
  } catch (err) {
    throw toIoStorageError(err);
  }
  return snapshot;
}

function completePendingRecovery(
  sid: string,
  filePath: string,
  quarantineDir: string,
  markerPath: string
): { memory: StudentMemory; quarantined: boolean } {
  let quarantinePath: string | null = null;
  try {
    const markerRaw = fs.readFileSync(markerPath, 'utf-8');
    const parsed = JSON.parse(markerRaw) as { quarantineFile?: unknown };
    if (typeof parsed?.quarantineFile === 'string' && parsed.quarantineFile.length > 0) {
      quarantinePath = path.join(quarantineDir, path.basename(parsed.quarantineFile));
    }
  } catch {
    // Marker existence alone is enough to complete pending recovery
  }

  const snapshot = buildNextSnapshot(createEmptyMemory(sid, generateSessionGeneration()), sid);
  let tmpPath: string;
  try {
    tmpPath = stageSnapshotToTemp(filePath, snapshot);
  } catch (err) {
    throw toIoStorageError(err);
  }

  try {
    renameSyncWithTransientRetry(tmpPath, filePath);
  } catch (err) {
    cleanupFileQuietly(tmpPath);
    throw toIoStorageError(err);
  }

  cleanupFileQuietly(markerPath);
  const hasQuarantinedFile = quarantinePath !== null && fs.existsSync(quarantinePath);
  pruneQuarantineRetention(quarantineDir, sid, hasQuarantinedFile ? quarantinePath! : undefined);
  return { memory: snapshot, quarantined: hasQuarantinedFile };
}

/**
 * Explicit recovery path for corrupted session storage.
 * - Missing file: initializes a fresh session normally (or finishes an interrupted recovery
 *   whose original corrupted file was already quarantined and could not be rolled back).
 * - Readable valid session: throws `MemorySessionHealthyError` so healthy sessions
 *   and repeated recovery calls cannot accidentally wipe valid student data.
 * - Corrupted JSON or invalid stored structure: stages fresh state before moving the
 *   original bytes to quarantine, commits the fresh session, rolls back on commit failure,
 *   and prunes quarantine retention only after a successful commit.
 * - Unreadable or failing I/O: fails safely with `MemoryStorageReadError` without
 *   losing original data or letting subsequent GETs silently create fresh state.
 */
export function recoverCorruptedMemory(rawSessionId: string | undefined): {
  memory: StudentMemory;
  quarantined: boolean;
} {
  const sid = requireValidSessionId(rawSessionId);
  const dataDir = getDataDir();
  try {
    ensureDir(dataDir);
  } catch (err) {
    throw toIoStorageError(err);
  }

  const filePath = path.join(dataDir, `${sid}.json`);
  const raw = readExistingSessionRaw(filePath);
  if (raw === null) {
    const quarantineDir = getQuarantineDir();
    const markerPath = getPendingRecoveryMarkerPath(quarantineDir, sid);
    if (fs.existsSync(markerPath)) {
      return completePendingRecovery(sid, filePath, quarantineDir, markerPath);
    }
    try {
      return {
        memory: saveMemory(createEmptyMemory(sid, generateSessionGeneration())),
        quarantined: false,
      };
    } catch (err) {
      throw toIoStorageError(err);
    }
  }

  let isHealthy = false;
  try {
    parseAndValidateStoredMemory(raw, sid);
    isHealthy = true;
  } catch (err) {
    if (!(err instanceof MemoryStorageReadError) || err.reason !== 'corrupted') {
      throw err;
    }
  }
  if (isHealthy) {
    throw new MemorySessionHealthyError();
  }

  const snapshot = buildNextSnapshot(createEmptyMemory(sid, generateSessionGeneration()), sid);
  let tmpPath: string;
  try {
    tmpPath = stageSnapshotToTemp(filePath, snapshot);
  } catch (err) {
    throw toIoStorageError(err);
  }

  const quarantineDir = getQuarantineDir();
  const quarantineName = `${sid}.corrupt-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`;
  const quarantinePath = path.join(quarantineDir, quarantineName);
  const markerPath = getPendingRecoveryMarkerPath(quarantineDir, sid);

  try {
    ensureDir(quarantineDir);
    fs.writeFileSync(markerPath, JSON.stringify({ quarantineFile: quarantineName }), 'utf-8');
    renameSyncWithTransientRetry(filePath, quarantinePath);
  } catch (err) {
    cleanupFileQuietly(markerPath);
    cleanupFileQuietly(tmpPath);
    throw toIoStorageError(err);
  }

  try {
    renameSyncWithTransientRetry(tmpPath, filePath);
  } catch (commitErr) {
    cleanupFileQuietly(tmpPath);
    let rolledBack = false;
    try {
      renameSyncWithTransientRetry(quarantinePath, filePath);
      rolledBack = true;
    } catch {
      // Rollback failed: preserve quarantinePath and markerPath so original bytes remain
      // safe and normal GET/save/reset cannot silently create fresh session state.
    }
    if (rolledBack) {
      cleanupFileQuietly(markerPath);
    }
    throw toIoStorageError(commitErr);
  }

  cleanupFileQuietly(markerPath);
  pruneQuarantineRetention(quarantineDir, sid, quarantinePath);
  return { memory: snapshot, quarantined: true };
}
