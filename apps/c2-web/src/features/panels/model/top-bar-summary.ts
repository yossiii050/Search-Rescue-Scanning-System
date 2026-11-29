import type { Subject } from '@sar/contracts';
import type { Participant } from '../../incident-state';
import { isTerminalParticipantState } from './participant-filters';

export interface SubjectSummary {
  /** Display label of the first unresolved subject: the only subject field every viewer sees (FR-1001). */
  readonly label: string;
  /** Other unresolved subjects, the "+N". */
  readonly more: number;
}

/**
 * The first unresolved subject of the incident (and how many others are unresolved), in the order
 * the subjects arrived. `undefined` when there is none: either no subject yet or all are resolved.
 */
export function summarizeSubjects(
  ids: readonly string[],
  subjects: Readonly<Record<string, Subject>>,
): SubjectSummary | undefined {
  let first: Subject | undefined;
  let unresolved = 0;
  for (const id of ids) {
    const subject = subjects[id];
    if (!subject || subject.resolution) continue;
    unresolved += 1;
    first ??= subject;
  }
  return first ? { label: first.displayLabel, more: unresolved - 1 } : undefined;
}

/** Whether the incident has subjects at all, and all of them are resolved (shown as "resolved"). */
export function allSubjectsResolved(
  ids: readonly string[],
  subjects: Readonly<Record<string, Subject>>,
): boolean {
  const known = ids.filter((id) => subjects[id] !== undefined);
  return known.length > 0 && known.every((id) => Boolean(subjects[id]?.resolution));
}

/** Participations that are not in a terminal state (FR-216): the active searchers of the top bar. */
export function countActiveSearchers(
  ids: readonly string[],
  participants: Readonly<Record<string, Participant>>,
): number {
  let count = 0;
  for (const id of ids) {
    const state = participants[id]?.summary?.state;
    if (state !== undefined && !isTerminalParticipantState(state)) count += 1;
  }
  return count;
}
