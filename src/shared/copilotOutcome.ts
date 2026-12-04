export type PlanSnapshot = {
  revision: number;
  generation: string;
  studyMinutesPerDay: number;
};

export type OperationOutcome =
  | { kind: 'none' }
  | { kind: 'proposal_staged'; proposalId: string; expiresAt: number; baseRevision: number }
  | { kind: 'applied' }
  | { kind: 'apply_unconfirmed'; proposalId: string; message: string }
  | { kind: 'apply_failed'; reason: 'stale' | 'expired' | 'invalid' | 'already_applied' | 'storage_error' };

export interface CopilotResponse {
  outcome: OperationOutcome;
  snapshot: PlanSnapshot;
  commentary: { text: string };
  detected?: { studyMinutesPerDay?: number | null } | null;
}

export function copilotStatus(outcome: OperationOutcome, snapshot: PlanSnapshot | null): string {
  if (outcome.kind === 'apply_unconfirmed') return outcome.message;
  if (!snapshot) throw new Error('A confirmed outcome requires a saved snapshot.');
  switch (outcome.kind) {
    case 'proposal_staged': return `Proposal pending approval. Saved daily budget: ${snapshot.studyMinutesPerDay} minutes.`;
    case 'applied': return `Plan applied. Saved daily budget: ${snapshot.studyMinutesPerDay} minutes.`;
    case 'apply_failed': return outcome.reason === 'already_applied' ? `This proposal was already applied. Saved daily budget: ${snapshot.studyMinutesPerDay} minutes.` : `Plan was not applied (${outcome.reason}). Saved daily budget: ${snapshot.studyMinutesPerDay} minutes.`;
    case 'none': return `No plan change applied. Saved daily budget: ${snapshot.studyMinutesPerDay} minutes.`;
    default: { const exhaustive: never = outcome; return exhaustive; }
  }
}
