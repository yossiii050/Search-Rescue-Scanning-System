import type { ParticipationView } from './types';

/**
 * FR-404: the own participation answers its own offered assignment; a team's assignment is answered
 * by its leader (ADR-0024 rule 15).
 */
export function mayAnswerAssignment(view: ParticipationView): boolean {
  const assignment = view.assignment;
  if (!assignment || assignment.state !== 'offered' || assignment.taskVersion === undefined)
    return false;
  if (assignment.assigneeKind === 'participation') return true;
  return assignment.assigneeKind === 'team' && view.team?.isLeader === true;
}

/** FR-408: an accepted assignment of the participation itself, or of the team for its leader, can be reported. */
export function mayReportOutcome(view: ParticipationView): boolean {
  const assignment = view.assignment;
  if (!assignment || assignment.state !== 'accepted' || assignment.taskVersion === undefined)
    return false;
  if (assignment.assigneeKind === 'participation') return true;
  return assignment.assigneeKind === 'team' && view.team?.isLeader === true;
}
