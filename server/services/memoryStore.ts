import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createEmptyMemory, StudentMemory } from '../../src/shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), '.data', 'sessions');
const VALID_SESSION_ID = /^[a-zA-Z0-9_-]{1,64}$/;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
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

export function getMemory(rawSessionId: string | undefined): StudentMemory {
  ensureDir();
  const sid = requireValidSessionId(rawSessionId);
  const filePath = path.join(DATA_DIR, `${sid}.json`);
  if (fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as StudentMemory;
      if (typeof parsed.revision !== 'number' || parsed.revision < 0) {
        parsed.revision = 0;
      }
      return parsed;
    } catch {
      // Fallback to fresh memory if corrupted
    }
  }
  const fresh = createEmptyMemory(sid);
  return saveMemory(fresh);
}

export function saveMemory(memory: StudentMemory): StudentMemory {
  ensureDir();
  const sid = requireValidSessionId(memory.sessionId);
  const currentRev = typeof memory.revision === 'number' && memory.revision >= 0 ? memory.revision : 0;
  const snapshot: StudentMemory = {
    ...memory,
    sessionId: sid,
    revision: currentRev + 1,
    updatedAt: new Date().toISOString(),
  };
  const filePath = path.join(DATA_DIR, `${sid}.json`);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
    return snapshot;
  } catch (err) {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
    }
    throw err;
  }
}

export function resetMemory(rawSessionId: string | undefined): StudentMemory {
  ensureDir();
  const sid = requireValidSessionId(rawSessionId);
  const current = getMemory(sid);
  const fresh = createEmptyMemory(sid);
  fresh.revision = current.revision;
  return saveMemory(fresh);
}
