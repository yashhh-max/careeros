import crypto from 'node:crypto';
import { WeeklyPlanItem } from '../../src/shared/types.js';

export interface StoredProposal {
  proposalId: string;
  sessionId: string;
  baseRevision: number;
  dailyMinutes?: number;
  weeklyPlan?: WeeklyPlanItem[];
  roadmapAdjustmentNote?: string;
  expiresAt: number;
  applied: boolean;
}

export interface ReplayRecord {
  proposalId: string;
  sessionId: string;
  baseRevision: number;
  appliedRevision: number;
  expiresAt: number;
}

export const PROPOSAL_TTL_MS = 15 * 60 * 1000;
export const REPLAY_TTL_MS = 15 * 60 * 1000;
export const MAX_ACTIVE_PROPOSALS = 1000;
export const MAX_REPLAY_RECORDS = 1000;

const ACTIVE_PROPOSALS = new Map<string, StoredProposal>();
const SESSION_ACTIVE = new Map<string, string>();
const REPLAY_RECORDS = new Map<string, ReplayRecord>();
const SESSION_REPLAY = new Map<string, string>();

export function pruneProposalStores(now = Date.now()): void {
  for (const [id, prop] of ACTIVE_PROPOSALS.entries()) {
    if (now > prop.expiresAt) {
      ACTIVE_PROPOSALS.delete(id);
      if (SESSION_ACTIVE.get(prop.sessionId) === id) {
        SESSION_ACTIVE.delete(prop.sessionId);
      }
    }
  }
  for (const [sid, pid] of SESSION_ACTIVE.entries()) {
    if (!ACTIVE_PROPOSALS.has(pid)) {
      SESSION_ACTIVE.delete(sid);
    }
  }

  for (const [id, rec] of REPLAY_RECORDS.entries()) {
    if (now > rec.expiresAt) {
      REPLAY_RECORDS.delete(id);
      if (SESSION_REPLAY.get(rec.sessionId) === id) {
        SESSION_REPLAY.delete(rec.sessionId);
      }
    }
  }
  for (const [sid, pid] of SESSION_REPLAY.entries()) {
    if (!REPLAY_RECORDS.has(pid)) {
      SESSION_REPLAY.delete(sid);
    }
  }

  while (ACTIVE_PROPOSALS.size > MAX_ACTIVE_PROPOSALS) {
    const oldestKey = ACTIVE_PROPOSALS.keys().next().value;
    if (!oldestKey) break;
    const oldest = ACTIVE_PROPOSALS.get(oldestKey);
    ACTIVE_PROPOSALS.delete(oldestKey);
    if (oldest && SESSION_ACTIVE.get(oldest.sessionId) === oldestKey) {
      SESSION_ACTIVE.delete(oldest.sessionId);
    }
  }

  while (REPLAY_RECORDS.size > MAX_REPLAY_RECORDS) {
    const oldestKey = REPLAY_RECORDS.keys().next().value;
    if (!oldestKey) break;
    const oldest = REPLAY_RECORDS.get(oldestKey);
    REPLAY_RECORDS.delete(oldestKey);
    if (oldest && SESSION_REPLAY.get(oldest.sessionId) === oldestKey) {
      SESSION_REPLAY.delete(oldest.sessionId);
    }
  }
}

const cleanupInterval = setInterval(() => {
  pruneProposalStores();
}, 60_000);
cleanupInterval.unref();

export function invalidateSessionProposals(sessionId: string): void {
  const activeId = SESSION_ACTIVE.get(sessionId);
  if (activeId) {
    ACTIVE_PROPOSALS.delete(activeId);
    SESSION_ACTIVE.delete(sessionId);
  }
  const replayId = SESSION_REPLAY.get(sessionId);
  if (replayId) {
    REPLAY_RECORDS.delete(replayId);
    SESSION_REPLAY.delete(sessionId);
  }
}

export function createProposal(
  sessionId: string,
  baseRevision: number,
  changes: { dailyMinutes?: number; weeklyPlan?: WeeklyPlanItem[]; roadmapAdjustmentNote?: string },
  ttlMs = PROPOSAL_TTL_MS
): StoredProposal {
  const now = Date.now();
  pruneProposalStores(now);
  // Supersede any existing active or replay proposal for this session
  invalidateSessionProposals(sessionId);

  if (ACTIVE_PROPOSALS.size >= MAX_ACTIVE_PROPOSALS) {
    const oldestKey = ACTIVE_PROPOSALS.keys().next().value;
    if (oldestKey) {
      const oldest = ACTIVE_PROPOSALS.get(oldestKey);
      ACTIVE_PROPOSALS.delete(oldestKey);
      if (oldest && SESSION_ACTIVE.get(oldest.sessionId) === oldestKey) {
        SESSION_ACTIVE.delete(oldest.sessionId);
      }
    }
  }

  const proposalId = `prop-${crypto.randomBytes(12).toString('hex')}`;
  const record: StoredProposal = {
    proposalId,
    sessionId,
    baseRevision,
    ...changes,
    expiresAt: now + ttlMs,
    applied: false,
  };
  ACTIVE_PROPOSALS.set(proposalId, record);
  SESSION_ACTIVE.set(sessionId, proposalId);
  return record;
}

export function getProposal(proposalId: string): StoredProposal | undefined {
  const now = Date.now();
  pruneProposalStores(now);
  const prop = ACTIVE_PROPOSALS.get(proposalId);
  if (!prop || now > prop.expiresAt) return undefined;
  return prop;
}

export function getReplayRecord(proposalId: string): ReplayRecord | undefined {
  const now = Date.now();
  pruneProposalStores(now);
  const rec = REPLAY_RECORDS.get(proposalId);
  if (!rec || now > rec.expiresAt) return undefined;
  return rec;
}

export function markProposalApplied(proposalId: string, appliedRevision: number): void {
  const now = Date.now();
  pruneProposalStores(now);
  const prop = ACTIVE_PROPOSALS.get(proposalId);
  if (!prop) return;

  ACTIVE_PROPOSALS.delete(proposalId);
  if (SESSION_ACTIVE.get(prop.sessionId) === proposalId) {
    SESSION_ACTIVE.delete(prop.sessionId);
  }

  if (REPLAY_RECORDS.size >= MAX_REPLAY_RECORDS) {
    const oldestKey = REPLAY_RECORDS.keys().next().value;
    if (oldestKey) {
      const oldest = REPLAY_RECORDS.get(oldestKey);
      REPLAY_RECORDS.delete(oldestKey);
      if (oldest && SESSION_REPLAY.get(oldest.sessionId) === oldestKey) {
        SESSION_REPLAY.delete(oldest.sessionId);
      }
    }
  }

  const prevReplayId = SESSION_REPLAY.get(prop.sessionId);
  if (prevReplayId) {
    REPLAY_RECORDS.delete(prevReplayId);
  }

  const replay: ReplayRecord = {
    proposalId,
    sessionId: prop.sessionId,
    baseRevision: prop.baseRevision,
    appliedRevision,
    expiresAt: Math.min(prop.expiresAt, now + REPLAY_TTL_MS),
  };
  REPLAY_RECORDS.set(proposalId, replay);
  SESSION_REPLAY.set(prop.sessionId, proposalId);
}

export function getProposalStoreStats(): {
  activeProposals: number;
  sessionActive: number;
  replayRecords: number;
  sessionReplay: number;
} {
  return {
    activeProposals: ACTIVE_PROPOSALS.size,
    sessionActive: SESSION_ACTIVE.size,
    replayRecords: REPLAY_RECORDS.size,
    sessionReplay: SESSION_REPLAY.size,
  };
}

export function clearProposalStoreForTests(): void {
  ACTIVE_PROPOSALS.clear();
  SESSION_ACTIVE.clear();
  REPLAY_RECORDS.clear();
  SESSION_REPLAY.clear();
}
