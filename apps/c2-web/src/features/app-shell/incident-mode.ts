import { readConfig, type IncidentMode } from '../../shared/lib/config';

/**
 * Mode of the incident that is open. Until the incident state exists (S1-05) the mode comes from
 * configuration; S1-05 replaces this with a selector of the incident store.
 */
export function useIncidentMode(): IncidentMode {
  return readConfig().incidentMode;
}
