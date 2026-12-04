import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateAdaptiveSchedule } from '../server/services/adaptivePlan';
import { getMemory, saveMemory, resetMemory } from '../server/services/memoryStore';

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-adap-${process.pid}-${Date.now()}`);
const origDataDir = process.env.CAREEROS_DATA_DIR;

beforeAll(() => {
  process.env.CAREEROS_DATA_DIR = path.join(TEMP_ROOT, 'sessions');
});

afterAll(() => {
  if (origDataDir === undefined) delete process.env.CAREEROS_DATA_DIR;
  else process.env.CAREEROS_DATA_DIR = origDataDir;
  fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
});

describe('Adaptive Plan Validation & Revision Protocol (Phase B)', () => {
  it('accepts 10 + 20 minutes on Monday with 30-minute daily budget', () => {
    const res = validateAdaptiveSchedule(
      [
        { id: 'w1', day: 'Mon', focus: 'TS', minutes: 10, module: 'Learning', completed: false },
        { id: 'w2', day: 'Monday', focus: 'React', minutes: 20, module: 'Projects', completed: false },
      ],
      30
    );
    expect(res.valid).toBe(true);
  });

  it('rejects 20 + 20 minutes on Monday with 30-minute daily budget', () => {
    const res = validateAdaptiveSchedule(
      [
        { id: 'w1', day: 'Mon', focus: 'TS', minutes: 20, module: 'Learning', completed: false },
        { id: 'w2', day: 'Monday', focus: 'React', minutes: 20, module: 'Projects', completed: false },
      ],
      30
    );
    expect(res.valid).toBe(false);
    expect(res.reason).toContain('exceeds daily budget');
  });

  it('rejects invalid weekday, fractional duration, duplicate IDs, and completed ID collisions', () => {
    expect(
      validateAdaptiveSchedule(
        [{ id: 'w1', day: 'Funday', focus: 'TS', minutes: 15, module: 'Learning', completed: false }],
        30
      ).valid
    ).toBe(false);

    expect(
      validateAdaptiveSchedule(
        [{ id: 'w1', day: 'Mon', focus: 'TS', minutes: 15.5, module: 'Learning', completed: false }],
        30
      ).valid
    ).toBe(false);

    expect(
      validateAdaptiveSchedule(
        [
          { id: 'w1', day: 'Mon', focus: 'TS', minutes: 10, module: 'Learning', completed: false },
          { id: 'w1', day: 'Tue', focus: 'React', minutes: 10, module: 'Learning', completed: false },
        ],
        30
      ).valid
    ).toBe(false);

    expect(
      validateAdaptiveSchedule(
        [{ id: 'done-1', day: 'Mon', focus: 'TS', minutes: 10, module: 'Learning', completed: false }],
        30,
        new Set(['done-1'])
      ).valid
    ).toBe(false);
  });

  it('increments revision monotonically on saveMemory and resetMemory', () => {
    const sid = `rev-test-${Date.now()}`;
    const m0 = getMemory(sid);
    expect(m0.revision).toBe(1);
    const m1 = saveMemory({ ...m0, resumeDraft: 'Updated' });
    expect(m1.revision).toBe(m0.revision + 1);
    const m2 = resetMemory(sid);
    expect(m2.revision).toBe(m1.revision + 1);
  });
});
