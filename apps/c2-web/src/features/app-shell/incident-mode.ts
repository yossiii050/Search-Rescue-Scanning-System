import { selectIncident, selectIncidentLoadFailed, useIncidentSelector } from '../incident-state';

/**
 * What the app knows about the mode of the incident that is open (FR-217, OQ-010):
 * - `exercise` and `real` come from the incident in the incident state, never from configuration;
 * - `loading` and `unavailable` are neutral: no banner is guessed while the mode is unknown.
 */
export type IncidentModeStatus = 'exercise' | 'real' | 'loading' | 'unavailable';

export function useIncidentMode(incidentId: string): IncidentModeStatus {
  const incident = useIncidentSelector(selectIncident);
  const failed = useIncidentSelector(selectIncidentLoadFailed);
  if (failed) return 'unavailable';
  if (!incident) return 'loading';
  if (incident.incidentId !== incidentId) return 'unavailable';
  return incident.mode === 'exercise' || incident.mode === 'real' ? incident.mode : 'unavailable';
}
