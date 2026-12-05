import type express from 'express';
import { z } from 'zod';
import { copilotStatus, type OperationOutcome } from '../../src/shared/copilotOutcome.js';
import type { StudentMemory } from '../../src/shared/types.js';
import { handleMemoryRouteError } from '../http/errors.js';
import { requireMemoryGeneration, requireTrustedOrigin, requireVerifiedSession } from '../http/guards.js';
import { aiRateLimitMiddleware } from '../http/rateLimit.js';
import type { VerifiedRequest } from '../http/types.js';
import { normalizeMemoryGeneration } from '../services/generations.js';
import { runWithAiDiagnostics } from '../services/gemini.js';
import {
  getMemory,
  MemoryConflictError,
  MemoryStorageReadError,
  saveMemory,
} from '../services/memoryStore.js';
import {
  applyAuthorizedProposal,
  comparableMemory,
  ensureMemoryMatchesSnapshot,
  planSnapshot,
  stageSupervisorProposalIfValid,
  validateSupervisorProposal,
} from '../services/planProposals.js';
import {
  getProposal,
  getReplayRecord,
  markProposalApplied,
  wasProposalExpired,
  type StoredProposal,
} from '../services/proposalStore.js';
import { runSupervisor } from '../services/supervisor.js';

const ApplyRequestSchema = z
  .object({
    proposalId: z.string().trim().min(1).max(128),
    expectedRevision: z.number().int().min(0),
    expectedGeneration: z.string().min(1).max(128).optional(),
  });

export function registerSupervisorRoutes(app: express.Express): void {
  // Module 8: Central AI Supervisor
  app.post(
    '/api/supervisor',
    requireTrustedOrigin,
    requireVerifiedSession,
    requireMemoryGeneration,
    aiRateLimitMiddleware,
    async (req: VerifiedRequest, res) => {
      try {
        const sid = req.verifiedSessionId!;
        const parsed = z.object({ message: z.string().trim().min(1).max(2000) }).safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid supervisor message' });
          return;
        }
        const { message } = parsed.data;
        const memory = getMemory(sid);
        const baseRev = memory.revision;
        const baseGen = memory.generation;

        const result = await runWithAiDiagnostics('/api/supervisor', () => runSupervisor(memory, message));
        const latest = getMemory(sid);
        if (
          !ensureMemoryMatchesSnapshot(
            latest,
            baseRev,
            baseGen,
            res,
            'Student memory changed while AI Supervisor was responding.'
          )
        ) {
          return;
        }

        const validation = validateSupervisorProposal(latest, result.proposedChanges);
        const detectedMinutes = result.detected?.studyMinutesPerDay;
        const willStage = Boolean(validation.valid && validation.hasActionableChanges && validation.validProposedChanges);
        const reply = !willStage && detectedMinutes != null && detectedMinutes !== latest.profile.dailyMinutes
          ? `I understood ${detectedMinutes} minutes per day. No change was applied; your saved budget is ${latest.profile.dailyMinutes} minutes per day. Ask for a proposal to review.`
          : result.reply;

        latest.recentInteractions = [
          ...latest.recentInteractions.slice(-8),
          { role: 'user', text: message, timestamp: new Date().toISOString() },
          { role: 'supervisor', text: reply, timestamp: new Date().toISOString() },
        ];
        const saved = saveMemory(latest);
        const { proposalId, expiresAt, validProposedChanges } = stageSupervisorProposalIfValid(
          saved,
          result.proposedChanges
        );
        const outcome: OperationOutcome = proposalId && expiresAt
          ? { kind: 'proposal_staged', proposalId, expiresAt, baseRevision: saved.revision }
          : { kind: 'none' };
        const snapshot = planSnapshot(saved);
        res.json({
          reply,
          commentary: { text: reply },
          detected: result.detected,
          outcome,
          snapshot,
          statusMessage: copilotStatus(outcome, snapshot),
          preserved: {
            milestones: saved.roadmap.filter((item) => item.completed),
            learningTasks: saved.learningTasks.filter((item) => item.completed),
            projects: saved.projects.filter((item) => item.status === 'Completed'),
            weeklyItems: saved.weeklyPlan.filter((item) => item.completed),
          },
          routedRole: result.routedRole,
          nextBestAction: result.nextBestAction,
          proposedChanges: validProposedChanges,
          proposalId,
          baseRevision: saved.revision,
          memory: saved,
        });
      } catch (err) {
        if (err instanceof MemoryStorageReadError || err instanceof MemoryConflictError) {
          handleMemoryRouteError(err, res);
          return;
        }
        try {
          const current = getMemory(req.verifiedSessionId!);
          res.status(502).json({ error: 'AI Supervisor is temporarily unavailable. Please try again.', outcome: { kind: 'none' }, snapshot: planSnapshot(current) });
        } catch (storageError) {
          handleMemoryRouteError(storageError, res);
        }
      }
    }
  );

  // Apply server-owned supervisor proposal transactionally
  app.post(
    '/api/supervisor/apply',
    requireTrustedOrigin,
    requireVerifiedSession,
    (req: VerifiedRequest, res) => {
      let current: StudentMemory | undefined;
      let proposal: StoredProposal | undefined;
      try {
        const sid = req.verifiedSessionId!;
        const parsed = ApplyRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          current = getMemory(sid);
          res.status(400).json({ error: 'Invalid apply payload', outcome: { kind: 'apply_failed', reason: 'invalid' }, snapshot: planSnapshot(current) });
          return;
        }

        current = getMemory(sid);
        if (parsed.data.expectedGeneration !== undefined && parsed.data.expectedGeneration !== normalizeMemoryGeneration(current.generation)) {
          res.status(409).json({ error: 'REVISION_CONFLICT', message: 'Student memory session generation mismatch. Refresh and retry.', currentRevision: current.revision, outcome: { kind: 'apply_failed', reason: 'stale' }, snapshot: planSnapshot(current) });
          return;
        }
        const prop = getProposal(parsed.data.proposalId);
        proposal = prop;
        if (!prop) {
          const replay = getReplayRecord(parsed.data.proposalId);
          if (replay && replay.sessionId === current.sessionId) {
            if (
              (parsed.data.expectedRevision === replay.baseRevision ||
                parsed.data.expectedRevision === replay.appliedRevision) &&
              current.revision === replay.appliedRevision
            ) {
              res.json({
                memory: current,
                alreadyApplied: true,
                outcome: { kind: 'apply_failed', reason: 'already_applied' },
                snapshot: planSnapshot(current),
                statusMessage: 'Proposed plan was already applied to shared state.',
              });
              return;
            }
            res.status(409).json({
              error: 'REVISION_CONFLICT',
              message: 'Student memory changed after proposal was applied.',
              currentRevision: current.revision,
              outcome: { kind: 'apply_failed', reason: 'stale' },
              snapshot: planSnapshot(current),
            });
            return;
          }
          if (wasProposalExpired(parsed.data.proposalId, current.sessionId)) {
            res.status(404).json({ error: 'Proposal expired. Ask AI Copilot to generate a fresh plan.', outcome: { kind: 'apply_failed', reason: 'expired' }, snapshot: planSnapshot(current) });
            return;
          }
          res.setHeader('X-Copilot-Outcome', 'apply_failed:invalid');
          res.setHeader('X-Copilot-Snapshot', JSON.stringify(planSnapshot(current)));
          if (req.header('X-Copilot-Contract') === '2') {
            res.status(404).json({ error: 'Proposal not found for this session.', outcome: { kind: 'apply_failed', reason: 'invalid' }, snapshot: planSnapshot(current) });
          } else {
            res.status(404).json({ error: 'Proposal not found for this session.' });
          }
          return;
        }

        applyAuthorizedProposal(current, prop, parsed.data.expectedRevision, res);
      } catch (err) {
        if (current) {
          try {
            const observed = getMemory(current.sessionId);
            if (proposal?.pending && observed.revision === proposal.pending.revision && normalizeMemoryGeneration(observed.generation) === proposal.pending.generation && comparableMemory(observed) === proposal.pending.expectedContent) {
              markProposalApplied(proposal.proposalId, observed.revision);
              res.json({ memory: observed, outcome: { kind: 'applied' }, snapshot: planSnapshot(observed), statusMessage: 'Proposed plan applied to shared state.' });
            } else if (observed.revision === current.revision && observed.generation === current.generation && JSON.stringify(observed) === JSON.stringify(current)) {
              if (proposal) delete proposal.pending;
              res.status(503).json({ error: 'Unable to apply proposal.', outcome: { kind: 'apply_failed', reason: 'storage_error' }, snapshot: planSnapshot(observed) });
            } else {
              if (proposal?.pending) res.status(503).json({ error: 'Unable to confirm the result. Refresh your session before retrying.', outcome: { kind: 'apply_unconfirmed', proposalId: proposal.proposalId, message: 'The result could not be confirmed. Refresh the saved plan.' } });
              else res.status(503).json({ error: 'Unable to read the saved plan.' });
            }
          } catch {
            if (proposal?.pending) res.status(503).json({ error: 'Unable to confirm the result. Refresh your session before retrying.', outcome: { kind: 'apply_unconfirmed', proposalId: proposal.proposalId, message: 'The result could not be confirmed. Refresh the saved plan.' } });
            else res.status(503).json({ error: 'Unable to read the saved plan.' });
          }
          return;
        }
        handleMemoryRouteError(err, res);
      }
    }
  );
}
