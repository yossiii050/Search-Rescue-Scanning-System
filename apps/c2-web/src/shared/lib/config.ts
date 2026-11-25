/** Runtime configuration from `VITE_` variables (public values, never secrets). */

export type IncidentMode = 'exercise' | 'real';

export interface AppConfig {
  /**
   * Mode shown on incident screens until the incident state provides it (S1-05, open question OQ-010).
   * It must be set explicitly: guessing would either show EXERCISE on a real incident or hide it.
   */
  incidentMode: IncidentMode;
}

export function readConfig(
  env: Record<string, string | boolean | undefined> = import.meta.env,
): AppConfig {
  const mode = env.VITE_INCIDENT_MODE;
  if (mode !== 'exercise' && mode !== 'real') {
    throw new Error(
      `VITE_INCIDENT_MODE must be "exercise" or "real" (see .env.example), got ${JSON.stringify(mode)}`,
    );
  }
  return { incidentMode: mode };
}
