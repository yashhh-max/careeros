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
  pending?: { revision: number; generation: string; expectedContent: string };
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
const EXPIRED_PROPOSALS = new Map<string, { sessionId: string; expiresAt: number }>();

interface IndexedProposalRecord {
  sessionId: string;
  expiresAt: number;
}

function pruneExpiredEntries<T extends IndexedProposalRecord>(
  records: Map<string, T>,
  sessionIndex: Map<string, string>,
  now: number
): void {
  for (const [id, entry] of records.entries()) {
    if (now > entry.expiresAt) {
      records.delete(id);
      if (sessionIndex.get(entry.sessionId) === id) {
        sessionIndex.delete(entry.sessionId);
      }
    }
  }
  for (const [sid, pid] of sessionIndex.entries()) {
    if (!records.has(pid)) {
      sessionIndex.delete(sid);
    }
  }
}

function evictOldestEntries<T extends IndexedProposalRecord>(
  records: Map<string, T>,
  sessionIndex: Map<string, string>,
  targetMaxSize: number
): void {
  while (records.size > targetMaxSize) {
    const oldestKey = records.keys().next().value;
    if (!oldestKey) break;
    const oldest = records.get(oldestKey);
    records.delete(oldestKey);
    if (oldest && sessionIndex.get(oldest.sessionId) === oldestKey) {
      sessionIndex.delete(oldest.sessionId);
    }
  }
}

export function pruneProposalStores(now = Date.now()): void {
  for (const [id, proposal] of ACTIVE_PROPOSALS) {
    if (now > proposal.expiresAt) {
      EXPIRED_PROPOSALS.set(id, { sessionId: proposal.sessionId, expiresAt: now + REPLAY_TTL_MS });
    }
  }
  pruneExpiredEntries(ACTIVE_PROPOSALS, SESSION_ACTIVE, now);
  pruneExpiredEntries(REPLAY_RECORDS, SESSION_REPLAY, now);
  for (const [id, record] of EXPIRED_PROPOSALS) if (now > record.expiresAt) EXPIRED_PROPOSALS.delete(id);
  while (EXPIRED_PROPOSALS.size > MAX_ACTIVE_PROPOSALS) {
    const id = EXPIRED_PROPOSALS.keys().next().value;
    if (!id) break;
    EXPIRED_PROPOSALS.delete(id);
  }
  evictOldestEntries(ACTIVE_PROPOSALS, SESSION_ACTIVE, MAX_ACTIVE_PROPOSALS);
  evictOldestEntries(REPLAY_RECORDS, SESSION_REPLAY, MAX_REPLAY_RECORDS);
}

const cleanupInterval = setInterval(() => {
  pruneProposalStores();
}, 60_000);
cleanupInterval.unref();

export function invalidateSessionProposals(sessionId: string): void {
  for (const [id, expired] of EXPIRED_PROPOSALS) if (expired.sessionId === sessionId) EXPIRED_PROPOSALS.delete(id);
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

export function wasProposalExpired(proposalId: string, sessionId: string): boolean {
  pruneProposalStores();
  return EXPIRED_PROPOSALS.get(proposalId)?.sessionId === sessionId;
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
  evictOldestEntries(ACTIVE_PROPOSALS, SESSION_ACTIVE, MAX_ACTIVE_PROPOSALS - 1);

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

  const prevReplayId = SESSION_REPLAY.get(prop.sessionId);
  if (prevReplayId) {
    REPLAY_RECORDS.delete(prevReplayId);
    SESSION_REPLAY.delete(prop.sessionId);
  }
  evictOldestEntries(REPLAY_RECORDS, SESSION_REPLAY, MAX_REPLAY_RECORDS - 1);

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
  EXPIRED_PROPOSALS.clear();
}
