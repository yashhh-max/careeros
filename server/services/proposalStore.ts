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

const PROPOSALS = new Map<string, StoredProposal>();
const SESSION_ACTIVE = new Map<string, string>();
const TTL_MS = 15 * 60 * 1000;

export function createProposal(
  sessionId: string,
  baseRevision: number,
  changes: { dailyMinutes?: number; weeklyPlan?: WeeklyPlanItem[]; roadmapAdjustmentNote?: string }
): StoredProposal {
  const prevId = SESSION_ACTIVE.get(sessionId);
  if (prevId) PROPOSALS.delete(prevId);

  const proposalId = `prop-${crypto.randomBytes(12).toString('hex')}`;
  const record: StoredProposal = {
    proposalId,
    sessionId,
    baseRevision,
    ...changes,
    expiresAt: Date.now() + TTL_MS,
    applied: false,
  };
  PROPOSALS.set(proposalId, record);
  SESSION_ACTIVE.set(sessionId, proposalId);
  return record;
}

export function getProposal(proposalId: string): StoredProposal | undefined {
  return PROPOSALS.get(proposalId);
}

export function markProposalApplied(proposalId: string): void {
  const p = PROPOSALS.get(proposalId);
  if (p) p.applied = true;
}

export function invalidateSessionProposals(sessionId: string): void {
  const activeId = SESSION_ACTIVE.get(sessionId);
  if (activeId) {
    PROPOSALS.delete(activeId);
    SESSION_ACTIVE.delete(sessionId);
  }
}
