import type { IncidentSummary } from '@sar/contracts';
import type { IncidentState } from './create-incident-store';
import type { Participant } from './model/types';

export const selectIncident = (state: IncidentState): IncidentSummary | undefined => state.incident;

/** Whether the incident could not be loaded: the operations stream failed and no incident is held. */
export const selectIncidentLoadFailed = (state: IncidentState): boolean =>
  state.incident === undefined && state.streams.operations.status === 'failed';

export const selectParticipantIds = (state: IncidentState): readonly string[] =>
  state.participantIds;

/** A selector for one participant; it returns the same object until that participant changes. */
export const selectParticipant =
  (participationId: string) =>
  (state: IncidentState): Participant | undefined =>
    state.participants[participationId];
