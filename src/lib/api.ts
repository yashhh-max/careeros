import { StudentMemory } from '../shared/types';

function getSessionId(): string {
  let sid = localStorage.getItem('careeros_session_id');
  if (!sid) {
    sid = `guest-${crypto.randomUUID().slice(0, 12)}`;
    localStorage.setItem('careeros_session_id', sid);
  }
  return sid;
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
  return data as T;
}

export const getMemory = () => apiFetch<StudentMemory>('/api/memory');
export const saveMemory = (memory: Partial<StudentMemory>) =>
  apiFetch<StudentMemory>('/api/memory', { method: 'PUT', body: JSON.stringify(memory) });
export const resetMemory = () => apiFetch<StudentMemory>('/api/memory', { method: 'DELETE' });
