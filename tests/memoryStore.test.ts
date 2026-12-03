import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { getMemory, resetMemory, saveMemory } from '../server/services/memoryStore';

const DATA_DIR = path.resolve(process.cwd(), '.data', 'sessions');
const RUN_ID = `test-ms-${Date.now()}`;
const createdSessions = new Set<string>();

function track(sid: string): string {
  createdSessions.add(sid);
  return sid;
}

afterAll(() => {
  for (const sid of createdSessions) {
    const filePath = path.join(DATA_DIR, `${sid}.json`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }
});

describe('memoryStore', () => {
  it('persists and retrieves student memory across reads', () => {
    const sid = track(`${RUN_ID}-persist`);
    const initial = getMemory(sid);
    expect(initial.sessionId).toBe(sid);
    expect(initial.profile.selectedCareer).toBe('');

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
    const sidA = track(`${RUN_ID}-iso-a`);
    const sidB = track(`${RUN_ID}-iso-b`);

    const memA = getMemory(sidA);
    memA.profile.selectedCareer = 'Data Scientist';
    saveMemory(memA);

    const memB = getMemory(sidB);
    expect(memB.sessionId).toBe(sidB);
    expect(memB.profile.selectedCareer).toBe('');
  });

  it('resets a populated session back to empty defaults', () => {
    const sid = track(`${RUN_ID}-reset`);
    const mem = getMemory(sid);
    mem.profile.selectedCareer = 'AI Engineer';
    mem.resumeDraft = 'Some draft';
    saveMemory(mem);

    const reset = resetMemory(sid);
    expect(reset.sessionId).toBe(sid);
    expect(reset.profile.selectedCareer).toBe('');
    expect(reset.resumeDraft).toBe('');

    const afterReset = getMemory(sid);
    expect(afterReset.profile.selectedCareer).toBe('');
  });

  it('rejects unsafe and missing session IDs instead of path traversal or default-guest fallback', () => {
    const unsafe = `../${RUN_ID}-evil!@#`;
    expect(() => getMemory(unsafe)).toThrow('Invalid session ID.');
    expect(() => getMemory('')).toThrow('Invalid session ID.');
    expect(() => getMemory(undefined)).toThrow('Session ID is required.');
    expect(fs.existsSync(path.join(DATA_DIR, 'default-guest.json'))).toBe(false);
  });

  it('falls back to fresh memory when session file contains corrupted JSON', () => {
    const sid = track(`${RUN_ID}-corrupt`);
    getMemory(sid);
    const filePath = path.join(DATA_DIR, `${sid}.json`);
    fs.writeFileSync(filePath, '{not valid json', 'utf-8');

    const recovered = getMemory(sid);
    expect(recovered.sessionId).toBe(sid);
    expect(recovered.profile.selectedCareer).toBe('');
  });
});
