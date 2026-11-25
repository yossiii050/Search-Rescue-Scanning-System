/** Runtime configuration from `VITE_` variables (public values, never secrets). */

export type IncidentMode = 'exercise' | 'real';

export interface AppConfig {
  /** Mode shown on incident screens until the incident state provides it (S1-05). */
  incidentMode: IncidentMode;
}

export function readConfig(
  env: Record<string, string | boolean | undefined> = import.meta.env,
): AppConfig {
  return { incidentMode: env.VITE_INCIDENT_MODE === 'real' ? 'real' : 'exercise' };
}
