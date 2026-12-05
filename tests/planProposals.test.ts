import type express from 'express';
import { describe, expect, it } from 'vitest';
import { createEmptyMemory, LEGACY_SESSION_GENERATION, type WeeklyPlanItem } from '../src/shared/types';
import {
  comparableMemory,
  ensureMemoryMatchesSnapshot,
  planSnapshot,
  stageSupervisorProposalIfValid,
  validateSupervisorProposal,
} from '../server/services/planProposals';

function mockResponse() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res as unknown as express.Response & { statusCode: number; body: unknown };
}

function weeklyItem(overrides: Partial<WeeklyPlanItem> = {}): WeeklyPlanItem {
  return {
    id: 'wp-1',
    day: 'Mon',
    focus: 'Ship the portfolio project',
    minutes: 30,
    module: 'Projects',
    completed: false,
    ...overrides,
  };
}

describe('planSnapshots', () => {
  it('exposes revision, normalized generation, and the daily budget', () => {
    const memory = { ...createEmptyMemory('snap-1', 'gen-7'), revision: 4 };
    memory.profile.dailyMinutes = 45;
    expect(planSnapshot(memory)).toEqual({
      revision: 4,
      generation: 'gen-7',
      studyMinutesPerDay: 45,
    });
  });

  it('normalizes a missing generation to the legacy generation', () => {
    const memory = createEmptyMemory('snap-legacy');
    delete (memory as { generation?: string }).generation;
    expect(planSnapshot(memory).generation).toBe(LEGACY_SESSION_GENERATION);
  });

  it('compares memory content while ignoring updatedAt', () => {
    const base = createEmptyMemory('cmp-1');
    const later = { ...base, updatedAt: '2030-01-01T00:00:00.000Z' };
    expect(comparableMemory(base)).toBe(comparableMemory(later));
  });
});

describe('ensureMemoryMatchesSnapshot', () => {
  it('accepts a matching revision and generation', () => {
    const res = mockResponse();
    const memory = createEmptyMemory('match-1', 'gen-1');
    expect(ensureMemoryMatchesSnapshot(memory, memory.revision, 'gen-1', res)).toBe(true);
    expect(res.statusCode).toBe(200);
  });

  it('rejects a stale revision with a 409 conflict payload', () => {
    const res = mockResponse();
    const memory = { ...createEmptyMemory('match-2', 'gen-2'), revision: 9 };
    expect(ensureMemoryMatchesSnapshot(memory, 8, 'gen-2', res)).toBe(false);
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({
      error: 'REVISION_CONFLICT',
      currentRevision: 9,
      currentGeneration: 'gen-2',
    });
  });

  it('rejects a generation mismatch even when the revision matches', () => {
    const res = mockResponse();
    const memory = { ...createEmptyMemory('match-3', 'gen-new'), revision: 2 };
    expect(ensureMemoryMatchesSnapshot(memory, 2, 'gen-old', res)).toBe(false);
    expect(res.statusCode).toBe(409);
  });

  it('uses the caller-provided conflict message', () => {
    const res = mockResponse();
    const memory = createEmptyMemory('match-4', 'gen-4');
    ensureMemoryMatchesSnapshot(memory, 99, 'gen-4', res, 'Custom conflict message.');
    expect(res.body).toMatchObject({ message: 'Custom conflict message.' });
  });
});

describe('validateSupervisorProposal', () => {
  it('treats an empty proposal as valid but not actionable', () => {
    const memory = createEmptyMemory('val-1');
    expect(validateSupervisorProposal(memory, undefined)).toEqual({
      valid: true,
      hasActionableChanges: false,
      validProposedChanges: undefined,
    });
  });

  it('rejects proposals that try to mark weekly items completed', () => {
    const memory = createEmptyMemory('val-2');
    const result = validateSupervisorProposal(memory, {
      weeklyPlan: [weeklyItem({ completed: true })],
    });
    expect(result.valid).toBe(false);
    expect(result.rejectedReason).toMatch(/cannot mark items as completed/i);
  });

  it('rejects proposals that exceed the daily time budget', () => {
    const memory = createEmptyMemory('val-3');
    memory.profile.dailyMinutes = 60;
    const result = validateSupervisorProposal(memory, {
      weeklyPlan: [weeklyItem({ minutes: 90 })],
    });
    expect(result.valid).toBe(false);
    expect(result.rejectedReason).toMatch(/budget|daily/i);
  });

  it('accepts a valid budget change with a fitting plan', () => {
    const memory = createEmptyMemory('val-4');
    const result = validateSupervisorProposal(memory, {
      dailyMinutes: 90,
      weeklyPlan: [weeklyItem({ minutes: 60 })],
    });
    expect(result.valid).toBe(true);
    expect(result.hasActionableChanges).toBe(true);
    expect(result.validProposedChanges?.dailyMinutes).toBe(90);
  });
});

describe('stageSupervisorProposalIfValid', () => {
  it('stages a valid proposal with an id and expiry', () => {
    const memory = createEmptyMemory('stage-1');
    const staged = stageSupervisorProposalIfValid(memory, {
      dailyMinutes: 60,
      weeklyPlan: [weeklyItem({ minutes: 30 })],
    });
    expect(staged.proposalId).toBeTruthy();
    expect(staged.expiresAt).toBeGreaterThan(Date.now());
  });

  it('does not stage an empty proposal', () => {
    const memory = createEmptyMemory('stage-2');
    const staged = stageSupervisorProposalIfValid(memory, {});
    expect(staged.proposalId).toBeUndefined();
    expect(staged.validProposedChanges).toBeUndefined();
  });
});
