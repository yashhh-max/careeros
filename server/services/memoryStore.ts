import fs from 'node:fs';
import path from 'node:path';
import { createEmptyMemory, StudentMemory } from '../../src/shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), '.data', 'sessions');

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function safeSessionId(raw: string | undefined): string {
  const cleaned = (raw || 'default-guest').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned || 'default-guest';
}

export function getMemory(rawSessionId: string | undefined): StudentMemory {
  ensureDir();
  const sid = safeSessionId(rawSessionId);
  const filePath = path.join(DATA_DIR, `${sid}.json`);
  if (fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(raw) as StudentMemory;
    } catch {
      // Fallback to fresh memory if corrupted
    }
  }
  const fresh = createEmptyMemory(sid);
  saveMemory(fresh);
  return fresh;
}

export function saveMemory(memory: StudentMemory): StudentMemory {
  ensureDir();
  const sid = safeSessionId(memory.sessionId);
  memory.sessionId = sid;
  memory.updatedAt = new Date().toISOString();
  const filePath = path.join(DATA_DIR, `${sid}.json`);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(memory, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
  return memory;
}

export function resetMemory(rawSessionId: string | undefined): StudentMemory {
  ensureDir();
  const sid = safeSessionId(rawSessionId);
  const fresh = createEmptyMemory(sid);
  return saveMemory(fresh);
}
