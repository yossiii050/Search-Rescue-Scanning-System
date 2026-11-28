import type { IncidentTask, Team } from '@sar/contracts';
import type { Participant } from '../../incident-state';

const TERMINAL_STATES = new Set<string>(['checked-out', 'removed', 'rejected']);

/** Non-terminal participants eligible to be appointed Team Leader for `team` (FR-309 AC 1, ICD-004 §1.15). */
export function eligibleLeadersForTeam(
  participantIds: readonly string[],
  participants: Readonly<Record<string, Participant>>,
  team: Team,
): readonly Participant[] {
  const result: Participant[] = [];
  for (const id of participantIds) {
    const participant = participants[id];
    const summary = participant?.summary;
    if (!participant || !summary) continue;
    if (TERMINAL_STATES.has(summary.state)) continue;
    if (summary.trustLevel !== 'tl-qualified') continue;
    if (summary.teamId && summary.teamId !== team.teamId) continue;
    if (participant.participationId === team.leaderParticipationId) continue;
    result.push(participant);
  }
  return result;
}

/**
 * Approved non-terminal participants not currently in any team and without an existing pending
 * invitation on `team` (FR-310 AC 4, ICD-004 §1.15).
 */
export function eligibleInviteesForTeam(
  participantIds: readonly string[],
  participants: Readonly<Record<string, Participant>>,
  team: Team,
): readonly Participant[] {
  const pendingIds = new Set(team.invitations.map((inv) => inv.participationId));
  const result: Participant[] = [];
  for (const id of participantIds) {
    const participant = participants[id];
    const summary = participant?.summary;
    if (!participant || !summary) continue;
    if (TERMINAL_STATES.has(summary.state)) continue;
    if (summary.state === 'pending-approval') continue;
    if (summary.teamId) continue;
    if (pendingIds.has(participant.participationId)) continue;
    result.push(participant);
  }
  return result;
}

/** Approved non-terminal participants not currently in `team` who can be directly moved in (FR-313). */
export function movableParticipantsIntoTeam(
  participantIds: readonly string[],
  participants: Readonly<Record<string, Participant>>,
  team: Team,
): readonly Participant[] {
  const result: Participant[] = [];
  for (const id of participantIds) {
    const participant = participants[id];
    const summary = participant?.summary;
    if (!participant || !summary) continue;
    if (TERMINAL_STATES.has(summary.state)) continue;
    if (summary.state === 'pending-approval') continue;
    if (summary.teamId === team.teamId) continue;
    result.push(participant);
  }
  return result;
}

/**
 * Whether `participant` may be moved out of a team (`teamId: null`, FR-311 AC 3).
 * Casual participants in `scanning` or `paused` cannot be removed from a team (only moved to another team).
 */
export function canMoveOutOfTeam(participant: Participant): boolean {
  const summary = participant.summary;
  if (!summary) return true;
  if (summary.trustLevel !== 'casual') return true;
  return summary.state !== 'scanning' && summary.state !== 'paused';
}

/** Finds the active task currently assigned to `teamId` (FR-315), preferring `accepted` over `offered`. */
export function currentTaskForTeam(
  teamId: string,
  tasks: Readonly<Record<string, IncidentTask>>,
  taskIds: readonly string[],
): IncidentTask | undefined {
  let offeredFallback: IncidentTask | undefined;
  for (const id of taskIds) {
    const task = tasks[id];
    if (!task || task.state === 'closed' || task.state === 'suspended') continue;
    for (const assignment of task.assignments) {
      if (assignment.assignee.kind !== 'team' || assignment.assignee.id !== teamId) continue;
      if (assignment.state === 'accepted') return task;
      if (assignment.state === 'offered' && !offeredFallback) offeredFallback = task;
    }
  }
  return offeredFallback;
}
