import { StudentMemory } from '../shared/types';
import type { OperationOutcome, PlanSnapshot } from '../shared/copilotOutcome';

export const OBSOLETE_BACKUP_KEY = 'careeros_memory_backup';

interface MemoryMeta {
  opResetOrder: number;
  isReset: boolean;
}

let completedResetOrder = 0;
let acknowledgedMemory: StudentMemory | null = null;
const memoryMetaMap = new WeakMap<StudentMemory, MemoryMeta>();

export function clearObsoleteBackup(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(OBSOLETE_BACKUP_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

if (typeof window !== 'undefined') {
  clearObsoleteBackup();
}

function tagMemory(memory: StudentMemory, meta: MemoryMeta): void {
  memoryMetaMap.set(memory, meta);
}

/**
 * Centralized acceptance gate for acknowledged server memory.
 * Rejects stale pre-reset responses (including late responses from any page),
 * cross-session responses, and decreasing revisions.
 */
export function acceptAcknowledgedMemory(
  candidate: StudentMemory | null | undefined,
  explicitMeta?: Partial<MemoryMeta>
): StudentMemory | null {
  if (!candidate || typeof candidate !== 'object' || typeof candidate.sessionId !== 'string') {
    return null;
  }
  const recorded = memoryMetaMap.get(candidate);
  const opResetOrder = explicitMeta?.opResetOrder ?? recorded?.opResetOrder ?? completedResetOrder;
  const isReset = explicitMeta?.isReset ?? recorded?.isReset ?? false;

  if (opResetOrder < completedResetOrder) {
    return null;
  }

  if (acknowledgedMemory) {
    if (!isReset && candidate.sessionId !== acknowledgedMemory.sessionId) {
      return null;
    }
    if (!isReset && candidate.revision < acknowledgedMemory.revision) {
      return null;
    }
  }

  acknowledgedMemory = candidate;
  tagMemory(candidate, { opResetOrder, isReset });
  return candidate;
}

export function getAcknowledgedMemory(): StudentMemory | null {
  return acknowledgedMemory;
}

export function resetClientMemoryCoordinator(): void {
  completedResetOrder = 0;
  acknowledgedMemory = null;
}

export type ApiErrorCode =
  | 'REVISION_CONFLICT'
  | 'SESSION_NOT_CORRUPTED'
  | 'MEMORY_STORAGE_CORRUPTED'
  | 'MEMORY_STORAGE_READ_ERROR'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'CONNECTION_ERROR'
  | 'HTTP_ERROR';

export interface ApiErrorOptions {
  status: number;
  code: ApiErrorCode;
  currentRevision?: number;
  retryAfterSeconds?: number;
  recoverySupported?: boolean;
  cause?: unknown;
}

const MAX_ERROR_MESSAGE_LENGTH = 220;

export function toSafeErrorMessage(raw: unknown, fallback: string, maxLength = MAX_ERROR_MESSAGE_LENGTH): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!cleaned || /<!doctype|<html|<body|<script/i.test(cleaned)) {
    return fallback;
  }
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return `${cleaned.slice(0, Math.max(1, maxLength - 3)).trimEnd()}...`;
}

export class ApiError extends Error {
  outcome?: OperationOutcome;
  snapshot?: PlanSnapshot;
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly currentRevision?: number;
  readonly retryAfterSeconds?: number;
  readonly recoverySupported?: boolean;

  constructor(message: string, options: ApiErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.currentRevision = options.currentRevision;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.recoverySupported = options.recoverySupported;
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

export function isCorruptedSessionError(err: unknown): err is ApiError {
  return (
    isApiError(err) &&
    err.code === 'MEMORY_STORAGE_CORRUPTED' &&
    err.recoverySupported === true
  );
}

export function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    return err.message;
  }
  if (err instanceof Error) {
    return toSafeErrorMessage(err.message, fallback);
  }
  return fallback;
}

function classifyHttpError(res: Response, rawData: unknown): ApiError {
  const data = rawData && typeof rawData === 'object' ? (rawData as Record<string, unknown>) : {};
  const errorField = typeof data.error === 'string' ? data.error : undefined;
  const messageField = typeof data.message === 'string' ? data.message : undefined;
  const codeField = typeof data.code === 'string' ? data.code : undefined;
  const currentRevision = typeof data.currentRevision === 'number' ? data.currentRevision : undefined;

  const headerRetry = res.headers?.get?.('Retry-After');
  const parsedHeaderRetry = headerRetry && /^\d+$/.test(headerRetry.trim()) ? Number(headerRetry.trim()) : undefined;
  const retryAfterSeconds =
    typeof data.retryAfterSeconds === 'number' ? data.retryAfterSeconds : parsedHeaderRetry;

  if (codeField === 'SESSION_NOT_CORRUPTED' && errorField !== 'REVISION_CONFLICT') {
    const fallback = 'Your saved session is readable again. Retry loading your session.';
    return new ApiError(toSafeErrorMessage(messageField || errorField, fallback), {
      status: res.status,
      code: 'SESSION_NOT_CORRUPTED',
    });
  }

  if (res.status === 409 || errorField === 'REVISION_CONFLICT' || codeField === 'REVISION_CONFLICT') {
    const fallback = 'Your data was updated elsewhere. Refresh and try again.';
    const rawMsg = messageField || (errorField && errorField !== 'REVISION_CONFLICT' ? errorField : fallback);
    return new ApiError(toSafeErrorMessage(rawMsg, fallback), {
      status: res.status,
      code: 'REVISION_CONFLICT',
      currentRevision,
    });
  }

  if (res.status === 429) {
    const fallback = retryAfterSeconds
      ? `Too many requests. Please wait ${retryAfterSeconds}s and try again.`
      : 'Too many requests. Please wait a moment and try again.';
    return new ApiError(toSafeErrorMessage(messageField || errorField, fallback), {
      status: res.status,
      code: 'RATE_LIMITED',
      retryAfterSeconds,
    });
  }

  if (res.status === 502 || res.status === 503 || res.status === 504) {
    if (res.status === 503 && codeField === 'MEMORY_STORAGE_CORRUPTED') {
      const recoverySupported = data.recoverySupported === true;
      const fallback = 'Saved session data is corrupted or invalid and was preserved without overwriting.';
      return new ApiError(toSafeErrorMessage(messageField || errorField, fallback), {
        status: res.status,
        code: 'MEMORY_STORAGE_CORRUPTED',
        recoverySupported,
      });
    }
    if (res.status === 503 && codeField === 'MEMORY_STORAGE_READ_ERROR') {
      const fallback = 'Session storage could not be read and was not overwritten. Please try again later.';
      return new ApiError(toSafeErrorMessage(messageField || errorField, fallback), {
        status: res.status,
        code: 'MEMORY_STORAGE_READ_ERROR',
        recoverySupported: false,
      });
    }
    const fallback = 'Service is temporarily unavailable. Please try again.';
    return new ApiError(toSafeErrorMessage(messageField || errorField, fallback), {
      status: res.status,
      code: 'SERVICE_UNAVAILABLE',
      recoverySupported: false,
    });
  }

  const fallback = `Request failed (${res.status})`;
  return new ApiError(toSafeErrorMessage(messageField || errorField, fallback), {
    status: res.status,
    code: 'HTTP_ERROR',
  });
}

async function performApiFetch<T>(
  path: string,
  options: RequestInit = {},
  {
    acceptMemory = true,
    expectedGeneration,
  }: { acceptMemory?: boolean; expectedGeneration?: string } = {}
): Promise<T> {
  const startedAtResetOrder = completedResetOrder;
  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(expectedGeneration ? { 'X-Memory-Generation': expectedGeneration } : {}),
        ...(options.headers || {}),
      },
    });
  } catch (err) {
    throw new ApiError('Unable to reach CareerOS server. Check your connection and try again.', {
      status: 0,
      code: 'CONNECTION_ERROR',
      cause: err,
    });
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = classifyHttpError(res, data);
    const outcome = data && typeof data === 'object' ? (data as Record<string, unknown>).outcome : undefined;
    let snapshot = data && typeof data === 'object' ? (data as Record<string, unknown>).snapshot : undefined;
    const headerOutcome = res.headers.get('X-Copilot-Outcome');
    if (snapshot === undefined) {
      try { snapshot = JSON.parse(res.headers.get('X-Copilot-Snapshot') ?? 'null'); } catch { snapshot = undefined; }
    }
    const record = outcome && typeof outcome === 'object' ? outcome as Record<string, unknown> : undefined;
    if (record?.kind === 'apply_unconfirmed' && typeof record.proposalId === 'string' && typeof record.message === 'string') {
      error.outcome = { kind: 'apply_unconfirmed', proposalId: record.proposalId, message: record.message };
    }
    const reason = record?.kind === 'apply_failed' ? record.reason : headerOutcome?.split(':')[1];
    const validReasons = ['stale', 'expired', 'invalid', 'already_applied', 'storage_error'];
    if (typeof reason === 'string' && validReasons.includes(reason) && snapshot && typeof snapshot === 'object') {
      const candidate = snapshot as Record<string, unknown>;
      if (typeof candidate.revision === 'number' && typeof candidate.generation === 'string' && typeof candidate.studyMinutesPerDay === 'number') {
        error.outcome = { kind: 'apply_failed', reason: reason as Extract<OperationOutcome, { kind: 'apply_failed' }>['reason'] };
        error.snapshot = candidate as PlanSnapshot;
      }
    }
    throw error;
  }
  if (acceptMemory && data && typeof data === 'object' && 'memory' in data && data.memory) {
    const mem = data.memory as StudentMemory;
    tagMemory(mem, { opResetOrder: startedAtResetOrder, isReset: false });
    acceptAcknowledgedMemory(mem, { opResetOrder: startedAtResetOrder, isReset: false });
  }
  return data as T;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  expectedGeneration?: string
): Promise<T> {
  return performApiFetch<T>(path, options, { acceptMemory: true, expectedGeneration });
}

/**
 * Loads the server session. Returns `null` when the response is rejected as
 * stale and no session has been acknowledged yet — callers must treat that as
 * "no session loaded" rather than assuming a value.
 */
export const getMemory = async (): Promise<StudentMemory | null> => {
  clearObsoleteBackup();
  const startedAtResetOrder = completedResetOrder;
  const serverMem = await apiFetch<StudentMemory>('/api/memory');
  tagMemory(serverMem, { opResetOrder: startedAtResetOrder, isReset: false });
  return (
    acceptAcknowledgedMemory(serverMem, { opResetOrder: startedAtResetOrder, isReset: false }) ??
    acknowledgedMemory
  );
};

export const saveMemory = async (
  memory: Partial<StudentMemory>,
  expectedRevision: number,
  expectedGeneration?: string
): Promise<StudentMemory> => {
  const startedAtResetOrder = completedResetOrder;
  const payload =
    expectedGeneration !== undefined
      ? { ...memory, expectedRevision, expectedGeneration }
      : { ...memory, expectedRevision };
  const saved = await apiFetch<StudentMemory>('/api/memory', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  tagMemory(saved, { opResetOrder: startedAtResetOrder, isReset: false });
  return requireAcknowledgedMemory(saved, startedAtResetOrder);
};

/**
 * Requires the server response to pass the acceptance gate, or falls back to the
 * most recently acknowledged memory. Never returns a stale/`null` value typed as
 * a session, so callers can rely on the non-null return type.
 */
function requireAcknowledgedMemory(
  candidate: StudentMemory,
  opResetOrder: number
): StudentMemory {
  const accepted = acceptAcknowledgedMemory(candidate, { opResetOrder, isReset: false });
  if (accepted) {
    return accepted;
  }
  if (acknowledgedMemory) {
    return acknowledgedMemory;
  }
  throw new ApiError('Received a stale session response. Refresh and try again.', {
    status: 409,
    code: 'REVISION_CONFLICT',
  });
}

export interface RecoverMemoryResponse {
  memory: StudentMemory;
  quarantined: boolean;
}

export const resetMemory = async (expectedGeneration?: string): Promise<StudentMemory> => {
  clearObsoleteBackup();
  const fresh = await apiFetch<StudentMemory>(
    '/api/memory',
    { method: 'DELETE' },
    expectedGeneration
  );
  completedResetOrder += 1;
  const meta: MemoryMeta = { opResetOrder: completedResetOrder, isReset: true };
  tagMemory(fresh, meta);
  return acceptAcknowledgedMemory(fresh, meta) ?? fresh;
};

/**
 * Explicit user-confirmed recovery for confirmed corrupted session storage.
 * Calls POST /api/memory/recover with { confirmRecover: true }, advances client
 * reset ordering, and accepts the fresh server-acknowledged session memory.
 */
export const recoverMemory = async (): Promise<RecoverMemoryResponse> => {
  clearObsoleteBackup();
  const recovered = await performApiFetch<RecoverMemoryResponse>(
    '/api/memory/recover',
    {
      method: 'POST',
      body: JSON.stringify({ confirmRecover: true }),
    },
    { acceptMemory: false }
  );
  if (
    !recovered ||
    typeof recovered !== 'object' ||
    !recovered.memory ||
    typeof recovered.memory.sessionId !== 'string'
  ) {
    throw new ApiError('Server returned an unexpected recovery response. Please try again.', {
      status: 500,
      code: 'HTTP_ERROR',
    });
  }
  completedResetOrder += 1;
  const meta: MemoryMeta = { opResetOrder: completedResetOrder, isReset: true };
  tagMemory(recovered.memory, meta);
  const accepted = acceptAcknowledgedMemory(recovered.memory, meta) ?? recovered.memory;
  return {
    memory: accepted,
    quarantined: Boolean(recovered.quarantined),
  };
};
