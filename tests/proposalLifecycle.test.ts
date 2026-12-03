import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearProposalStoreForTests,
  createProposal,
  getProposal,
  getProposalStoreStats,
  getReplayRecord,
  invalidateSessionProposals,
  markProposalApplied,
  MAX_ACTIVE_PROPOSALS,
  MAX_REPLAY_RECORDS,
  PROPOSAL_TTL_MS,
  pruneProposalStores,
  REPLAY_TTL_MS,
} from '../server/services/proposalStore';

const BASE_TIME_MS = new Date('2026-01-15T12:00:00.000Z').getTime();

describe('Proposal Lifecycle & Isolation Regression Suite', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE_TIME_MS);
    clearProposalStoreForTests();
  });

  afterEach(() => {
    clearProposalStoreForTests();
    vi.useRealTimers();
  });

  it('isolates supersession and invalidation to the target session without affecting other guests', () => {
    const guestAActive = createProposal('guest-a', 3, {
      dailyMinutes: 45,
      weeklyPlan: [
        { id: 'wp-a1', day: 'Mon', focus: 'TS Foundations', minutes: 45, module: 'Learning', completed: false },
      ],
      roadmapAdjustmentNote: 'Guest A plan 1',
    });
    const guestBActive = createProposal('guest-b', 7, {
      dailyMinutes: 60,
      roadmapAdjustmentNote: 'Guest B active plan',
    });
    const guestCApplied = createProposal('guest-c', 2, {
      dailyMinutes: 30,
      roadmapAdjustmentNote: 'Guest C applied plan',
    });
    markProposalApplied(guestCApplied.proposalId, 3);

    // Creating a new proposal for guest-a supersedes guest-a's active proposal only
    const guestANext = createProposal('guest-a', 4, { dailyMinutes: 30 });

    expect(guestANext.proposalId).not.toBe(guestAActive.proposalId);
    expect(getProposal(guestAActive.proposalId)).toBeUndefined();
    expect(getProposal(guestANext.proposalId)).toMatchObject({
      proposalId: guestANext.proposalId,
      sessionId: 'guest-a',
      baseRevision: 4,
      dailyMinutes: 30,
      applied: false,
    });

    // Other guests remain completely untouched
    expect(getProposal(guestBActive.proposalId)).toMatchObject({
      proposalId: guestBActive.proposalId,
      sessionId: 'guest-b',
      baseRevision: 7,
      dailyMinutes: 60,
    });
    expect(getReplayRecord(guestCApplied.proposalId)).toMatchObject({
      proposalId: guestCApplied.proposalId,
      sessionId: 'guest-c',
      baseRevision: 2,
      appliedRevision: 3,
    });

    // Applying guest-a's proposal and then creating another supersedes guest-a's replay record only
    markProposalApplied(guestANext.proposalId, 5);
    expect(getReplayRecord(guestANext.proposalId)).toBeDefined();

    const guestAThird = createProposal('guest-a', 5, { dailyMinutes: 25 });
    expect(getReplayRecord(guestANext.proposalId)).toBeUndefined();
    expect(getProposal(guestAThird.proposalId)).toBeDefined();
    expect(getProposal(guestBActive.proposalId)).toBeDefined();
    expect(getReplayRecord(guestCApplied.proposalId)).toBeDefined();

    // Explicit invalidation for guest-a removes only guest-a's state
    invalidateSessionProposals('guest-a');
    expect(getProposal(guestAThird.proposalId)).toBeUndefined();
    expect(getProposal(guestBActive.proposalId)).toBeDefined();
    expect(getReplayRecord(guestCApplied.proposalId)).toBeDefined();

    // Invalidating an unknown session is a safe no-op
    invalidateSessionProposals('guest-unknown');
    expect(getProposalStoreStats()).toEqual({
      activeProposals: 1,
      sessionActive: 1,
      replayRecords: 1,
      sessionReplay: 1,
    });
  });

  it('records baseRevision, appliedRevision, and clamped replay expiry on apply', () => {
    // Case 1: time elapsed after creation clamps replay expiry to original proposal expiresAt
    const prop = createProposal('guest-apply-1', 10, {
      dailyMinutes: 40,
      roadmapAdjustmentNote: 'Reduce to 40m',
    });
    expect(prop.expiresAt).toBe(BASE_TIME_MS + PROPOSAL_TTL_MS);

    const elapsedMs = 10 * 60 * 1000;
    vi.advanceTimersByTime(elapsedMs);
    markProposalApplied(prop.proposalId, 11);

    expect(getProposal(prop.proposalId)).toBeUndefined();
    const replay = getReplayRecord(prop.proposalId);
    expect(replay).toEqual({
      proposalId: prop.proposalId,
      sessionId: 'guest-apply-1',
      baseRevision: 10,
      appliedRevision: 11,
      expiresAt: BASE_TIME_MS + PROPOSAL_TTL_MS,
    });

    // Re-applying an already-applied or unknown proposal is a no-op
    markProposalApplied(prop.proposalId, 99);
    markProposalApplied('prop-nonexistent', 99);
    expect(getReplayRecord(prop.proposalId)?.appliedRevision).toBe(11);
    expect(getProposalStoreStats()).toEqual({
      activeProposals: 0,
      sessionActive: 0,
      replayRecords: 1,
      sessionReplay: 1,
    });

    // Case 2: proposal with longer-than-REPLAY_TTL_MS lifetime clamps replay expiry to now + REPLAY_TTL_MS
    const longTtlProp = createProposal('guest-apply-2', 20, { dailyMinutes: 50 }, REPLAY_TTL_MS * 3);
    const applyTime = Date.now();
    markProposalApplied(longTtlProp.proposalId, 21);

    const longReplay = getReplayRecord(longTtlProp.proposalId);
    expect(longReplay).toEqual({
      proposalId: longTtlProp.proposalId,
      sessionId: 'guest-apply-2',
      baseRevision: 20,
      appliedRevision: 21,
      expiresAt: applyTime + REPLAY_TTL_MS,
    });
  });

  it('prevents stale active and replay records via TTL expiry and session invalidation', () => {
    const activeProp = createProposal('guest-exp-active', 1, { dailyMinutes: 30 }, 5_000);
    const appliedProp = createProposal('guest-exp-replay', 4, { dailyMinutes: 45 }, 10_000);
    markProposalApplied(appliedProp.proposalId, 5);

    // Valid right at exact expiresAt boundary (now === expiresAt)
    vi.setSystemTime(BASE_TIME_MS + 5_000);
    expect(getProposal(activeProp.proposalId)).toBeDefined();
    expect(getReplayRecord(appliedProp.proposalId)).toBeDefined();

    // Active proposal expires at expiresAt + 1 and cannot be applied afterward
    vi.setSystemTime(BASE_TIME_MS + 5_001);
    expect(getProposal(activeProp.proposalId)).toBeUndefined();
    markProposalApplied(activeProp.proposalId, 2);
    expect(getReplayRecord(activeProp.proposalId)).toBeUndefined();

    // Replay record remains valid up to its own expiresAt, then expires at expiresAt + 1
    vi.setSystemTime(BASE_TIME_MS + 10_000);
    expect(getReplayRecord(appliedProp.proposalId)).toBeDefined();

    vi.setSystemTime(BASE_TIME_MS + 10_001);
    expect(getReplayRecord(appliedProp.proposalId)).toBeUndefined();
    expect(getProposalStoreStats()).toEqual({
      activeProposals: 0,
      sessionActive: 0,
      replayRecords: 0,
      sessionReplay: 0,
    });

    // Session invalidation clears both active and replay state even before TTL expiry
    const s1 = createProposal('guest-inv', 1, { dailyMinutes: 20 });
    markProposalApplied(s1.proposalId, 2);
    const s2 = createProposal('guest-inv', 2, { dailyMinutes: 25 });
    expect(getReplayRecord(s1.proposalId)).toBeUndefined();
    expect(getProposal(s2.proposalId)).toBeDefined();

    invalidateSessionProposals('guest-inv');
    expect(getProposal(s2.proposalId)).toBeUndefined();
    markProposalApplied(s2.proposalId, 3);
    expect(getReplayRecord(s2.proposalId)).toBeUndefined();

    // Direct prune removes only expired entries while keeping valid sessions intact
    const shortProp = createProposal('guest-short', 1, { dailyMinutes: 15 }, 1_000);
    const validProp = createProposal('guest-valid', 1, { dailyMinutes: 60 }, 60_000);
    pruneProposalStores(Date.now() + 2_000);
    expect(getProposal(shortProp.proposalId)).toBeUndefined();
    expect(getProposal(validProp.proposalId)).toBeDefined();
  });

  it('evicts oldest active proposals FIFO at MAX_ACTIVE_PROPOSALS while preserving newer valid sessions', () => {
    const created: Array<{ sessionId: string; proposalId: string }> = [];
    const overflowCount = 5;

    for (let i = 0; i < MAX_ACTIVE_PROPOSALS + overflowCount; i++) {
      const sessionId = `active-guest-${i}`;
      const prop = createProposal(sessionId, i, { dailyMinutes: 30 });
      created.push({ sessionId, proposalId: prop.proposalId });
    }

    expect(getProposalStoreStats()).toEqual({
      activeProposals: MAX_ACTIVE_PROPOSALS,
      sessionActive: MAX_ACTIVE_PROPOSALS,
      replayRecords: 0,
      sessionReplay: 0,
    });

    // Oldest entries were evicted in FIFO order
    for (let i = 0; i < overflowCount; i++) {
      expect(getProposal(created[i].proposalId)).toBeUndefined();
    }

    // All MAX_ACTIVE_PROPOSALS newest sessions remain valid and retrievable
    for (let i = overflowCount; i < created.length; i++) {
      const found = getProposal(created[i].proposalId);
      expect(found).toBeDefined();
      expect(found?.sessionId).toBe(created[i].sessionId);
      expect(found?.baseRevision).toBe(i);
    }
  });

  it('prunes expired entries before FIFO eviction so currently valid sessions are preserved', () => {
    const expiredCount = 10;
    const shortLivedIds: string[] = [];
    const validEntries: Array<{ sessionId: string; proposalId: string }> = [];

    for (let i = 0; i < expiredCount; i++) {
      const p = createProposal(`short-guest-${i}`, 1, { dailyMinutes: 20 }, 1_000);
      shortLivedIds.push(p.proposalId);
    }
    for (let i = 0; i < MAX_ACTIVE_PROPOSALS - expiredCount; i++) {
      const sessionId = `long-guest-${i}`;
      const p = createProposal(sessionId, 1, { dailyMinutes: 45 }, PROPOSAL_TTL_MS);
      validEntries.push({ sessionId, proposalId: p.proposalId });
    }

    // Advance past the short-lived TTL so those slots are freed by pruning, not valid eviction
    vi.advanceTimersByTime(1_001);

    for (let i = 0; i < expiredCount; i++) {
      const sessionId = `new-guest-${i}`;
      const p = createProposal(sessionId, 1, { dailyMinutes: 50 }, PROPOSAL_TTL_MS);
      validEntries.push({ sessionId, proposalId: p.proposalId });
    }

    expect(getProposalStoreStats()).toEqual({
      activeProposals: MAX_ACTIVE_PROPOSALS,
      sessionActive: MAX_ACTIVE_PROPOSALS,
      replayRecords: 0,
      sessionReplay: 0,
    });

    for (const id of shortLivedIds) {
      expect(getProposal(id)).toBeUndefined();
    }
    for (const entry of validEntries) {
      expect(getProposal(entry.proposalId)?.sessionId).toBe(entry.sessionId);
    }
  });

  it('evicts oldest replay records FIFO at MAX_REPLAY_RECORDS while preserving newer valid replays', () => {
    const applied: Array<{ sessionId: string; proposalId: string; baseRevision: number; appliedRevision: number }> = [];
    const overflowCount = 5;

    for (let i = 0; i < MAX_REPLAY_RECORDS + overflowCount; i++) {
      const sessionId = `replay-guest-${i}`;
      const prop = createProposal(sessionId, i, { dailyMinutes: 30 });
      markProposalApplied(prop.proposalId, i + 1);
      applied.push({
        sessionId,
        proposalId: prop.proposalId,
        baseRevision: i,
        appliedRevision: i + 1,
      });
    }

    expect(getProposalStoreStats()).toEqual({
      activeProposals: 0,
      sessionActive: 0,
      replayRecords: MAX_REPLAY_RECORDS,
      sessionReplay: MAX_REPLAY_RECORDS,
    });

    // Oldest replay records were evicted in FIFO order
    for (let i = 0; i < overflowCount; i++) {
      expect(getReplayRecord(applied[i].proposalId)).toBeUndefined();
    }

    // All MAX_REPLAY_RECORDS newest replay records remain intact
    for (let i = overflowCount; i < applied.length; i++) {
      const rec = getReplayRecord(applied[i].proposalId);
      expect(rec).toMatchObject({
        proposalId: applied[i].proposalId,
        sessionId: applied[i].sessionId,
        baseRevision: applied[i].baseRevision,
        appliedRevision: applied[i].appliedRevision,
      });
    }
  });
});
