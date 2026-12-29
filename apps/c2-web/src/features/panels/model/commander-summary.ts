import type { Subject } from '@sar/contracts';
import type { Participant } from '../../incident-state';
import { isTerminalParticipantState } from './participant-filters';

/** The order of the participation states in the summary (FR-307): at work first, ended last. Unknown codes go to the end. */
const STATE_ORDER = [
  'scanning',
  'paused',
  'joined',
  'awaiting-team',
  'pending-approval',
  'checked-out',
  'removed',
  'rejected',
];

/** Participants per state (FR-706), only the states that occur. */
export function countByState(
  ids: readonly string[],
  participants: Readonly<Record<string, Participant>>,
): readonly (readonly [string, number])[] {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const state = participants[id]?.summary?.state;
    if (state !== undefined) counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  const rank = (state: string) => {
    const index = STATE_ORDER.indexOf(state);
    return index === -1 ? STATE_ORDER.length : index;
  };
  return [...counts].sort(([a], [b]) => rank(a) - rank(b));
}

/** The display labels of the subjects without a resolution, the only subject field every viewer sees (FR-1001). */
export function unresolvedLabels(
  ids: readonly string[],
  subjects: Readonly<Record<string, Subject>>,
): readonly { readonly id: string; readonly label: string }[] {
  return ids.flatMap((id) => {
    const subject = subjects[id];
    return subject && !subject.resolution ? [{ id, label: subject.displayLabel }] : [];
  });
}

/** Participants still in the incident whose device is not heard from (FR-511): no communication or lost contact. */
export function countOutOfContact(
  ids: readonly string[],
  participants: Readonly<Record<string, Participant>>,
): number {
  return ids.filter((id) => {
    const participant = participants[id];
    const state = participant?.summary?.state;
    if (state === undefined || isTerminalParticipantState(state)) return false;
    return participant?.commStatus === 'no-comms' || participant?.commStatus === 'lost-contact';
  }).length;
}
