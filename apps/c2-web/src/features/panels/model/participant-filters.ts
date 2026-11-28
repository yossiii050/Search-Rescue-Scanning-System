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

const TERMINAL_PARTICIPANT_STATES = new Set<string>(['checked-out', 'removed', 'rejected']);

export function isTerminalParticipantState(state: string): boolean {
  return TERMINAL_PARTICIPANT_STATES.has(state);
}

/** Collects distinct sorted qualification codes present on participants in the incident (FR-308 AC 2). */
export function collectQualificationCodes(
  ids: readonly string[],
  participants: Readonly<Record<string, Participant>>,
): readonly string[] {
  const seen = new Set<string>();
  for (const id of ids) {
    const qualifications = participants[id]?.summary?.qualifications;
    if (!qualifications) continue;
    for (const code of qualifications) {
      if (code) seen.add(code);
    }
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

export function filterParticipantIdsByState(
  ids: readonly string[],
  participants: Readonly<Record<string, Participant>>,
  stateFilter: string,
): readonly string[] {
  if (!stateFilter) return ids;
  return ids.filter((id) => participants[id]?.summary?.state === stateFilter);
}

/** Filters participant ids by state and/or qualification tag (FR-308 AC 2). */
export function filterParticipantIds(
  ids: readonly string[],
  participants: Readonly<Record<string, Participant>>,
  filters: { readonly state?: string; readonly qualification?: string },
): readonly string[] {
  const byState = filters.state
    ? filterParticipantIdsByState(ids, participants, filters.state)
    : ids;
  if (!filters.qualification) return byState;
  const target = filters.qualification;
  return byState.filter((id) => participants[id]?.summary?.qualifications?.includes(target));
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
