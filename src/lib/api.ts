import { StudentMemory } from '../shared/types';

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
  candidate: StudentMemory,
  explicitMeta?: Partial<MemoryMeta>
): StudentMemory | null {
  if (!candidate || typeof candidate !== 'object' || typeof candidate.sessionId !== 'string') {
    return null;
  }
  const recorded = memoryMetaMap.get(candidate);
  const opResetOrder = explicitMeta?.opResetOrder ?? recorded?.opResetOrder ?? completedResetOrder;
  const isReset = explicitMeta?.isReset ?? recorded?.isReset ?? false;

  if (!isReset && opResetOrder < completedResetOrder) {
    return null;
  }

  if (acknowledgedMemory) {
    if (!isReset && candidate.sessionId !== acknowledgedMemory.sessionId) {
      return null;
    }
    if (candidate.revision < acknowledgedMemory.revision) {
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
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'CONNECTION_ERROR'
  | 'HTTP_ERROR';

export interface ApiErrorOptions {
  status: number;
  code: ApiErrorCode;
  currentRevision?: number;
  retryAfterSeconds?: number;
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
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly currentRevision?: number;
  readonly retryAfterSeconds?: number;

  constructor(message: string, options: ApiErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.currentRevision = options.currentRevision;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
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
    const fallback = 'Service is temporarily unavailable. Please try again.';
    return new ApiError(toSafeErrorMessage(messageField || errorField, fallback), {
      status: res.status,
      code: 'SERVICE_UNAVAILABLE',
    });
  }

  const fallback = `Request failed (${res.status})`;
  return new ApiError(toSafeErrorMessage(messageField || errorField, fallback), {
    status: res.status,
    code: 'HTTP_ERROR',
  });
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const startedAtResetOrder = completedResetOrder;
  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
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
    throw classifyHttpError(res, data);
  }
  if (data && typeof data === 'object' && 'memory' in data && data.memory) {
    const mem = data.memory as StudentMemory;
    tagMemory(mem, { opResetOrder: startedAtResetOrder, isReset: false });
    acceptAcknowledgedMemory(mem, { opResetOrder: startedAtResetOrder, isReset: false });
  }
  return data as T;
}

export const getMemory = async (): Promise<StudentMemory> => {
  clearObsoleteBackup();
  const startedAtResetOrder = completedResetOrder;
  const serverMem = await apiFetch<StudentMemory>('/api/memory');
  tagMemory(serverMem, { opResetOrder: startedAtResetOrder, isReset: false });
  return acceptAcknowledgedMemory(serverMem, { opResetOrder: startedAtResetOrder, isReset: false }) ?? (acknowledgedMemory as StudentMemory);
};

export const saveMemory = async (memory: Partial<StudentMemory>, expectedRevision: number): Promise<StudentMemory> => {
  const startedAtResetOrder = completedResetOrder;
  const saved = await apiFetch<StudentMemory>('/api/memory', {
    method: 'PUT',
    body: JSON.stringify({ ...memory, expectedRevision }),
  });
  tagMemory(saved, { opResetOrder: startedAtResetOrder, isReset: false });
  return acceptAcknowledgedMemory(saved, { opResetOrder: startedAtResetOrder, isReset: false }) ?? (acknowledgedMemory as StudentMemory);
};

export const resetMemory = async (): Promise<StudentMemory> => {
  clearObsoleteBackup();
  const fresh = await apiFetch<StudentMemory>('/api/memory', { method: 'DELETE' });
  completedResetOrder += 1;
  const meta: MemoryMeta = { opResetOrder: completedResetOrder, isReset: true };
  tagMemory(fresh, meta);
  return acceptAcknowledgedMemory(fresh, meta) ?? fresh;
};
