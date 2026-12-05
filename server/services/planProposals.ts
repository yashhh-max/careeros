import type express from 'express';
import type { PlanSnapshot } from '../../src/shared/copilotOutcome.js';
import type { StudentMemory } from '../../src/shared/types.js';
import { validateAdaptiveSchedule } from './adaptivePlan.js';
import { normalizeMemoryGeneration } from './generations.js';
import { getMemory, saveMemory } from './memoryStore.js';
import {
  createProposal,
  invalidateSessionProposals,
  markProposalApplied,
  type StoredProposal,
} from './proposalStore.js';
import type { SupervisorResponse } from './supervisor.js';

export function planSnapshot(memory: StudentMemory): PlanSnapshot {
  return {
    revision: memory.revision,
    generation: normalizeMemoryGeneration(memory.generation),
    studyMinutesPerDay: memory.profile.dailyMinutes,
  };
}

export function comparableMemory(memory: StudentMemory): string {
  return JSON.stringify({ ...memory, updatedAt: '' });
}

/** Rejects the request with 409 when memory changed while an AI call was running. */
export function ensureMemoryMatchesSnapshot(
  latest: StudentMemory,
  expectedRevision: number,
  expectedGeneration: string | undefined,
  res: express.Response,
  message = 'Memory changed while AI was generating.'
): boolean {
  const currentGeneration = normalizeMemoryGeneration(latest.generation);
  const normalizedExpectedGeneration = normalizeMemoryGeneration(expectedGeneration);
  if (latest.revision === expectedRevision && currentGeneration === normalizedExpectedGeneration) {
    return true;
  }
  res.status(409).json({
    error: 'REVISION_CONFLICT',
    message,
    currentRevision: latest.revision,
    currentGeneration,
  });
  return false;
}

export interface SupervisorProposalValidation {
  valid: boolean;
  hasActionableChanges: boolean;
  validProposedChanges: SupervisorResponse['proposedChanges'];
  rejectedReason?: string;
}

/**
 * Validates a supervisor-proposed plan server-side. Every proposal must carry
 * at least one actionable change and satisfy the adaptive daily budget.
 */
export function validateSupervisorProposal(
  memory: StudentMemory,
  proposedChanges: SupervisorResponse['proposedChanges']
): SupervisorProposalValidation {
  if (
    !proposedChanges ||
    (proposedChanges.dailyMinutes === undefined && proposedChanges.weeklyPlan === undefined)
  ) {
    return { valid: true, hasActionableChanges: false, validProposedChanges: undefined };
  }

  if (proposedChanges.weeklyPlan?.some((w) => w.completed)) {
    return {
      valid: false,
      hasActionableChanges: true,
      validProposedChanges: undefined,
      rejectedReason: 'Proposed weeklyPlan cannot mark items as completed.',
    };
  }

  const targetMinutes = proposedChanges.dailyMinutes ?? memory.profile.dailyMinutes;
  const completedIds = new Set(memory.weeklyPlan.filter((w) => w.completed).map((w) => w.id));
  const pendingTargetPlan = (proposedChanges.weeklyPlan ?? memory.weeklyPlan).filter((w) => !w.completed);
  const check = validateAdaptiveSchedule(pendingTargetPlan, targetMinutes, completedIds);
  if (!check.valid) {
    return {
      valid: false,
      hasActionableChanges: true,
      validProposedChanges: undefined,
      rejectedReason: check.reason || 'Proposed schedule violates daily time budget.',
    };
  }

  return { valid: true, hasActionableChanges: true, validProposedChanges: proposedChanges };
}

/** Stages a proposal only when it is valid; otherwise invalidates prior ones. */
export function stageSupervisorProposalIfValid(
  saved: StudentMemory,
  proposedChanges: SupervisorResponse['proposedChanges']
): {
  proposalId?: string;
  expiresAt?: number;
  validProposedChanges: SupervisorResponse['proposedChanges'];
  rejectedReason?: string;
} {
  const validation = validateSupervisorProposal(saved, proposedChanges);
  if (!validation.valid || !validation.hasActionableChanges || !validation.validProposedChanges) {
    // A new turn advances the memory revision, so any previously staged
    // proposal is stale and must not remain advertised as active.
    invalidateSessionProposals(saved.sessionId);
    return {
      proposalId: undefined,
      validProposedChanges: undefined,
      rejectedReason: validation.rejectedReason,
    };
  }

  const prop = createProposal(saved.sessionId, saved.revision, validation.validProposedChanges);
  return {
    proposalId: prop.proposalId,
    expiresAt: prop.expiresAt,
    validProposedChanges: validation.validProposedChanges,
  };
}

/**
 * Applies a previously staged, server-owned proposal transactionally. Every
 * branch answers with an explicit outcome so the client never guesses.
 */
export function applyAuthorizedProposal(
  current: StudentMemory,
  prop: StoredProposal,
  expectedRevision: number,
  res: express.Response
): void {
  if (prop.sessionId !== current.sessionId) {
    res.status(404).json({ error: 'Proposal not found for this session.', outcome: { kind: 'apply_failed', reason: 'invalid' }, snapshot: planSnapshot(current) });
    return;
  }
  if (prop.pending) {
    const pending = prop.pending;
    if (expectedRevision !== prop.baseRevision) {
      res.status(409).json({ error: 'REVISION_CONFLICT', outcome: { kind: 'apply_failed', reason: 'stale' }, snapshot: planSnapshot(current) });
      return;
    }
    if (current.revision === pending.revision && normalizeMemoryGeneration(current.generation) === pending.generation && comparableMemory(current) === pending.expectedContent) {
      markProposalApplied(prop.proposalId, current.revision);
      res.json({ memory: current, alreadyApplied: true, outcome: { kind: 'apply_failed', reason: 'already_applied' }, snapshot: planSnapshot(current) });
      return;
    }
    if (current.revision === prop.baseRevision && normalizeMemoryGeneration(current.generation) === pending.generation) {
      delete prop.pending;
    } else {
      res.status(409).json({ error: 'REVISION_CONFLICT', outcome: { kind: 'apply_failed', reason: 'stale' }, snapshot: planSnapshot(current) });
      return;
    }
  }
  if (Date.now() > prop.expiresAt) {
    res.status(410).json({ error: 'Proposal expired. Ask AI Copilot to generate a fresh plan.', outcome: { kind: 'apply_failed', reason: 'expired' }, snapshot: planSnapshot(current) });
    return;
  }
  if (current.revision !== expectedRevision || current.revision !== prop.baseRevision) {
    res.status(409).json({ error: 'REVISION_CONFLICT', message: 'Student memory changed since proposal was generated.', currentRevision: current.revision, outcome: { kind: 'apply_failed', reason: 'stale' }, snapshot: planSnapshot(current) });
    return;
  }

  const nextMinutes = prop.dailyMinutes ?? current.profile.dailyMinutes;
  const completedItems = current.weeklyPlan.filter((w) => w.completed);
  const completedIds = new Set(completedItems.map((w) => w.id));
  const proposedItems = (prop.weeklyPlan ? prop.weeklyPlan : current.weeklyPlan).filter((w) => !w.completed);

  const check = validateAdaptiveSchedule(proposedItems, nextMinutes, completedIds);
  if (!check.valid) {
    res.status(400).json({ error: check.reason || 'Proposed schedule violates daily time budget.', outcome: { kind: 'apply_failed', reason: 'invalid' }, snapshot: planSnapshot(current) });
    return;
  }

  const expectedMemory = { ...current, profile: { ...current.profile, dailyMinutes: nextMinutes }, weeklyPlan: [...completedItems, ...proposedItems] };
  prop.pending = { revision: current.revision + 1, generation: normalizeMemoryGeneration(current.generation), expectedContent: comparableMemory({ ...expectedMemory, revision: current.revision + 1, generation: normalizeMemoryGeneration(current.generation) }) };
  const updated = saveMemory({ ...expectedMemory });
  const committed = getMemory(current.sessionId);
  if (committed.revision !== updated.revision || committed.generation !== updated.generation ||
      committed.profile.dailyMinutes !== updated.profile.dailyMinutes ||
      JSON.stringify(committed.weeklyPlan) !== JSON.stringify(updated.weeklyPlan)) {
    throw new Error('Committed plan could not be verified.');
  }
  markProposalApplied(prop.proposalId, updated.revision);
  res.json({
    memory: committed,
    outcome: { kind: 'applied' },
    snapshot: planSnapshot(committed),
    statusMessage: 'Proposed plan applied to shared state.',
  });
}
