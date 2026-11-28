import type { Participant } from '../../incident-state';

/** FR-307 participation state codes in operational order. */
export const PARTICIPANT_STATES = [
  'pending-approval',
  'awaiting-team',
  'joined',
  'scanning',
  'paused',
  'checked-out',
  'removed',
  'rejected',
] as const;

export const CRITICAL_BATTERY_PCT = 10;

export function filterParticipantIdsByState(
  ids: readonly string[],
  participants: Readonly<Record<string, Participant>>,
  stateFilter: string,
): readonly string[] {
  if (!stateFilter) return ids;
  return ids.filter((id) => participants[id]?.summary?.state === stateFilter);
}

export interface ParticipantGroups {
  readonly awaitingTeam: readonly string[];
  readonly others: readonly string[];
}

/**
 * Separates participants in state `awaiting-team` into a distinct group (FR-306 AC 3, S6-21 AC 3)
 * while preserving the relative order of both groups.
 */
export function splitAwaitingTeam(
  ids: readonly string[],
  participants: Readonly<Record<string, Participant>>,
): ParticipantGroups {
  const awaitingTeam: string[] = [];
  const others: string[] = [];
  for (const id of ids) {
    if (participants[id]?.summary?.state === 'awaiting-team') {
      awaitingTeam.push(id);
    } else {
      others.push(id);
    }
  }
  return { awaitingTeam, others };
}
