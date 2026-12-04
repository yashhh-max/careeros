import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
  getDataDir,
  getQuarantineDir,
  MAX_TOTAL_QUARANTINE_FILES,
  recoverCorruptedMemory,
} from '../server/services/memoryStore';

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-pending-retention-${process.pid}-${Date.now()}`);
const origDataDir = process.env.CAREEROS_DATA_DIR;

function useIsolatedDataDir(caseName: string): { dataDir: string; quarantineDir: string } {
  const testDataDir = path.join(TEMP_ROOT, caseName, 'sessions');
  process.env.CAREEROS_DATA_DIR = testDataDir;
  const dataDir = getDataDir();
  const quarantineDir = getQuarantineDir();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(quarantineDir, { recursive: true });
  return { dataDir, quarantineDir };
}

function listCorruptFiles(quarantineDir: string): string[] {
  if (!fs.existsSync(quarantineDir)) {
    return [];
  }
  return fs
    .readdirSync(quarantineDir)
    .filter((name) => name.includes('.corrupt-') && !name.startsWith('.pending-'));
}

afterEach(() => {
  if (origDataDir === undefined) {
    delete process.env.CAREEROS_DATA_DIR;
  } else {
    process.env.CAREEROS_DATA_DIR = origDataDir;
  }
});

afterAll(() => {
  if (origDataDir === undefined) {
    delete process.env.CAREEROS_DATA_DIR;
  } else {
    process.env.CAREEROS_DATA_DIR = origDataDir;
  }
  fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
});

describe('memoryStore pending recovery retention', () => {
  it('retains session A quarantined bytes and pending marker when recovering session B over MAX_TOTAL_QUARANTINE_FILES', () => {
    const { dataDir, quarantineDir } = useIsolatedDataDir('pending-protects-a');

    const sidA = 'synthetic-session-a';
    const aQuarantineName = `${sidA}.corrupt-1000-aaaa.json`;
    const aQuarantinePath = path.join(quarantineDir, aQuarantineName);
    const aCorruptBytes = '{"sessionId":"synthetic-session-a","broken": ';
    fs.writeFileSync(aQuarantinePath, aCorruptBytes, 'utf-8');

    // Ensure session A's quarantined file is the oldest so global pruning would pick it first if unprotected.
    const oldestTime = new Date(Date.now() - 120_000);
    fs.utimesSync(aQuarantinePath, oldestTime, oldestTime);

    const aMarkerPath = path.join(quarantineDir, `.pending-${sidA}.json`);
    const aMarkerContent = JSON.stringify({ quarantineFile: aQuarantineName });
    fs.writeFileSync(aMarkerPath, aMarkerContent, 'utf-8');

    const additionalCount = MAX_TOTAL_QUARANTINE_FILES + 5;
    for (let i = 0; i < additionalCount; i++) {
      const extraName = `other-${String(i).padStart(3, '0')}.corrupt-${2000 + i}-0000.json`;
      const extraPath = path.join(quarantineDir, extraName);
      fs.writeFileSync(extraPath, `{"corruptExtra":${i}`, 'utf-8');
      const extraTime = new Date(Date.now() - 60_000 + i * 10);
      fs.utimesSync(extraPath, extraTime, extraTime);
    }

    const sidB = 'corrupt-session-b';
    const bCorruptBytes = '{"sessionId":"corrupt-session-b","broken": ';
    fs.writeFileSync(path.join(dataDir, `${sidB}.json`), bCorruptBytes, 'utf-8');

    const recoveredB = recoverCorruptedMemory(sidB);
    expect(recoveredB.quarantined).toBe(true);
    expect(recoveredB.memory.sessionId).toBe(sidB);

    expect(fs.existsSync(aQuarantinePath)).toBe(true);
    expect(fs.readFileSync(aQuarantinePath, 'utf-8')).toBe(aCorruptBytes);
    expect(fs.existsSync(aMarkerPath)).toBe(true);
    expect(fs.readFileSync(aMarkerPath, 'utf-8')).toBe(aMarkerContent);

    const bQuarantineFiles = listCorruptFiles(quarantineDir).filter((name) =>
      name.startsWith(`${sidB}.corrupt-`)
    );
    expect(bQuarantineFiles).toHaveLength(1);
    expect(fs.readFileSync(path.join(quarantineDir, bQuarantineFiles[0]), 'utf-8')).toBe(
      bCorruptBytes
    );

    const remainingFiles = listCorruptFiles(quarantineDir);
    expect(remainingFiles.length).toBe(MAX_TOTAL_QUARANTINE_FILES);
  });

  it('allows total quarantine count to temporarily exceed MAX_TOTAL_QUARANTINE_FILES when pending recoveries are protected', () => {
    const { dataDir, quarantineDir } = useIsolatedDataDir('cap-temporarily-exceeds');

    const sidA = 'synthetic-session-a';
    const aQuarantineName = `${sidA}.corrupt-1000-aaaa.json`;
    const aQuarantinePath = path.join(quarantineDir, aQuarantineName);
    const aCorruptBytes = '{"sessionId":"synthetic-session-a","pending": ';
    fs.writeFileSync(aQuarantinePath, aCorruptBytes, 'utf-8');

    const aMarkerPath = path.join(quarantineDir, `.pending-${sidA}.json`);
    fs.writeFileSync(aMarkerPath, JSON.stringify({ quarantineFile: aQuarantineName }), 'utf-8');

    for (let i = 0; i < MAX_TOTAL_QUARANTINE_FILES; i++) {
      const pendingSid = `pending-extra-${String(i).padStart(3, '0')}`;
      const pendingFile = `${pendingSid}.corrupt-${2000 + i}-0000.json`;
      fs.writeFileSync(path.join(quarantineDir, pendingFile), `{"pending":${i}`, 'utf-8');
      fs.writeFileSync(
        path.join(quarantineDir, `.pending-${pendingSid}.json`),
        JSON.stringify({ quarantineFile: pendingFile }),
        'utf-8'
      );
    }

    const sidB = 'corrupt-session-b';
    const bCorruptBytes = '{"sessionId":"corrupt-session-b","broken": ';
    fs.writeFileSync(path.join(dataDir, `${sidB}.json`), bCorruptBytes, 'utf-8');

    const recoveredB = recoverCorruptedMemory(sidB);
    expect(recoveredB.quarantined).toBe(true);

    expect(fs.existsSync(aQuarantinePath)).toBe(true);
    expect(fs.readFileSync(aQuarantinePath, 'utf-8')).toBe(aCorruptBytes);
    expect(fs.existsSync(aMarkerPath)).toBe(true);

    const totalFiles = listCorruptFiles(quarantineDir);
    expect(totalFiles.length).toBe(MAX_TOTAL_QUARANTINE_FILES + 2);
    expect(totalFiles.length).toBeGreaterThan(MAX_TOTAL_QUARANTINE_FILES);
  });

  it('conservatively prevents global pruning when a pending recovery marker is malformed', () => {
    const { dataDir, quarantineDir } = useIsolatedDataDir('malformed-marker');

    const preExistingNames: string[] = [];
    const totalPreExisting = MAX_TOTAL_QUARANTINE_FILES + 5;
    for (let i = 0; i < totalPreExisting; i++) {
      const name = `other-${String(i).padStart(3, '0')}.corrupt-${1000 + i}-0000.json`;
      const fullPath = path.join(quarantineDir, name);
      fs.writeFileSync(fullPath, `{"corrupt":${i}`, 'utf-8');
      const mtime = new Date(Date.now() - 60_000 + i * 10);
      fs.utimesSync(fullPath, mtime, mtime);
      preExistingNames.push(name);
    }

    const malformedMarkerPath = path.join(quarantineDir, '.pending-malformed-session.json');
    const malformedMarkerContent = '{not-valid-json';
    fs.writeFileSync(malformedMarkerPath, malformedMarkerContent, 'utf-8');

    const sidB = 'corrupt-session-b';
    const bCorruptBytes = '{"sessionId":"corrupt-session-b","broken": ';
    fs.writeFileSync(path.join(dataDir, `${sidB}.json`), bCorruptBytes, 'utf-8');

    const recoveredB = recoverCorruptedMemory(sidB);
    expect(recoveredB.quarantined).toBe(true);

    expect(fs.existsSync(malformedMarkerPath)).toBe(true);
    expect(fs.readFileSync(malformedMarkerPath, 'utf-8')).toBe(malformedMarkerContent);

    const remainingFiles = listCorruptFiles(quarantineDir);
    expect(remainingFiles).toHaveLength(totalPreExisting + 1);
    for (const name of preExistingNames) {
      expect(remainingFiles).toContain(name);
    }
  });
});
