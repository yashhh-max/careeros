import { describe, expect, it } from 'vitest';
import { copilotStatus, type OperationOutcome, type PlanSnapshot } from '../src/shared/copilotOutcome';

describe('server-owned Copilot status', () => {
  const snapshot: PlanSnapshot = { revision: 4, generation: 'test-generation', studyMinutesPerDay: 90 };

  it('reports committed state independently of arbitrary model commentary', () => {
    const examples = ['', 'Your new 30-minute routine is in effect.', '<script>alert(1)</script>', '🙂'.repeat(50)];
    for (const commentary of examples) {
      const response = { outcome: { kind: 'none' } as const, snapshot, commentary: { text: commentary } };
      expect(copilotStatus(response.outcome, response.snapshot)).toBe('No plan change applied. Saved daily budget: 90 minutes.');
    }
  });

  it('distinguishes a proposal from a committed or failed application', () => {
    const staged: OperationOutcome = { kind: 'proposal_staged', proposalId: 'test-id', baseRevision: 4, expiresAt: 1234 };
    expect(copilotStatus(staged, snapshot)).toContain('pending approval');
    expect(copilotStatus({ kind: 'applied' }, { ...snapshot, studyMinutesPerDay: 30 })).toContain('Plan applied');
    expect(copilotStatus({ kind: 'apply_failed', reason: 'already_applied' }, snapshot)).toContain('already applied');
    for (const reason of ['stale', 'expired', 'invalid', 'storage_error'] as const) {
      expect(copilotStatus({ kind: 'apply_failed', reason }, snapshot)).toContain('not applied');
    }
  });
});
