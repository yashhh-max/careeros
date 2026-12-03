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

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const startedAtResetOrder = completedResetOrder;
  const res = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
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
