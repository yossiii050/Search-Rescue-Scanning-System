import type { Participant } from '../../incident-state';

/**
 * When the server last received data from a participant, in milliseconds, the basis of "time since
 * last update" (FR-511 AC 5, ICD-002 sections 5.1 and 5.2): the later of the position's receive
 * time and the last data time of the communication status. `undefined` until data arrived.
 */
export function lastUpdateMs(participant: Participant): number | undefined {
  const times = [participant.position?.receivedAt, participant.lastDataReceivedAt]
    .map((value) => (value === undefined ? Number.NaN : Date.parse(value)))
    .filter((value) => !Number.isNaN(value));
  return times.length === 0 ? undefined : Math.max(...times);
}
