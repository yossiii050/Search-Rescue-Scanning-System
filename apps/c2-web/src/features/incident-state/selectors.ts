import type { IncidentSummary } from '@sar/contracts';
import type { IncidentState } from './create-incident-store';

export const selectIncident = (state: IncidentState): IncidentSummary | undefined => state.incident;

/** Whether the incident could not be loaded: the operations stream failed and no incident is held. */
export const selectIncidentLoadFailed = (state: IncidentState): boolean =>
  state.incident === undefined && state.streams.operations.status === 'failed';
