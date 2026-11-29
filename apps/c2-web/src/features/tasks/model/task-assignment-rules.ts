import type { Assignment, IncidentTask, ParticipantSummary } from '@sar/contracts';

/** Assignment states that can still be cancelled by C2 (ICD-004 §1.17, FR-410). */
const CANCELLABLE_ASSIGNMENT_STATES: ReadonlySet<string> = new Set([
  'waiting',
  'offered',
  'accepted',
]);

/** Participation states that can never receive a task (ICD-004 §1.17 `assignment.assignee-invalid`). */
const INELIGIBLE_PARTICIPATION_STATES: ReadonlySet<string> = new Set([
  'pending-approval',
  'awaiting-team',
  'checked-out',
  'removed',
  'rejected',
]);

const TRUST_LEVEL_CASUAL = 'casual';

/** A closed or suspended task accepts no new assignments (FR-412 AC 1). */
function isTaskTerminal(task: IncidentTask): boolean {
  return task.state === 'closed' || task.state === 'suspended';
}

/**
 * Participations C2 may offer as independent assignees (FR-403): Casual participants are never
 * offered (AC 1; they work through their Team Leader, FR-405), nor ended, pending-approval or
 * awaiting-team ones. The server stays the authority and its rejections are mapped for display.
 */
export function eligibleIndependentAssignees(
  participantIds: readonly string[],
  participants: Readonly<Record<string, { readonly summary?: ParticipantSummary } | undefined>>,
): readonly ParticipantSummary[] {
  const eligible: ParticipantSummary[] = [];
  for (const id of participantIds) {
    const summary = participants[id]?.summary;
    if (!summary) continue;
    if (summary.trustLevel === TRUST_LEVEL_CASUAL) continue;
    if (INELIGIBLE_PARTICIPATION_STATES.has(summary.state)) continue;
    eligible.push(summary);
  }
  return eligible;
}

/** FR-403, FR-412 AC 1: a task that is not closed or suspended can be assigned. */
export function canAssignTask(task: IncidentTask): boolean {
  return !isTaskTerminal(task);
}

/** FR-410: waiting, offered and accepted assignments can be cancelled while the task is active. */
export function canCancelAssignment(task: IncidentTask, assignment: Assignment): boolean {
  return !isTaskTerminal(task) && CANCELLABLE_ASSIGNMENT_STATES.has(assignment.state);
}

/** FR-412: only a reported task can be closed (`422 task.not-reported` otherwise). */
export function canCloseTask(task: IncidentTask): boolean {
  return task.state === 'reported';
}

/** FR-412: any task that is not already closed or suspended can be suspended. */
export function canSuspendTask(task: IncidentTask): boolean {
  return !isTaskTerminal(task);
}
