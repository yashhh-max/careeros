import { StudentMemory } from '../shared/types';

const BACKUP_KEY = 'careeros_memory_backup';

function getSessionId(): string {
  let sid = localStorage.getItem('careeros_session_id');
  if (!sid) {
    sid = `guest-${crypto.randomUUID().slice(0, 12)}`;
    localStorage.setItem('careeros_session_id', sid);
  }
  return sid;
}

function saveLocalBackup(memory: StudentMemory) {
  try {
    localStorage.setItem(BACKUP_KEY, JSON.stringify(memory));
  } catch {
    // Ignore storage quota errors
  }
}

function loadLocalBackup(): StudentMemory | null {
  try {
    const raw = localStorage.getItem(BACKUP_KEY);
    return raw ? (JSON.parse(raw) as StudentMemory) : null;
  } catch {
    return null;
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const sid = getSessionId();
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-session-id': sid,
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  if (data && typeof data === 'object' && 'memory' in data && data.memory) {
    saveLocalBackup(data.memory as StudentMemory);
  }
  return data as T;
}

export const getMemory = async (): Promise<StudentMemory> => {
  const serverMem = await apiFetch<StudentMemory>('/api/memory');
  const isServerEmpty =
    !serverMem.profile.selectedCareer &&
    serverMem.roadmap.length === 0 &&
    serverMem.applications.length === 0 &&
    !serverMem.resumeDraft;

  if (isServerEmpty) {
    const backup = loadLocalBackup();
    if (backup && (backup.profile.selectedCareer || backup.roadmap.length > 0 || backup.resumeDraft)) {
      const { sessionId: _sid, updatedAt: _ua, revision: _rev, ...patch } = backup;
      return saveMemory(patch, serverMem.revision);
    }
  }
  saveLocalBackup(serverMem);
  return serverMem;
};

export const saveMemory = async (memory: Partial<StudentMemory>, expectedRevision: number): Promise<StudentMemory> => {
  const saved = await apiFetch<StudentMemory>('/api/memory', {
    method: 'PUT',
    body: JSON.stringify({ ...memory, expectedRevision }),
  });
  saveLocalBackup(saved);
  return saved;
};

export const resetMemory = async (): Promise<StudentMemory> => {
  localStorage.removeItem(BACKUP_KEY);
  return apiFetch<StudentMemory>('/api/memory', { method: 'DELETE' });
};
