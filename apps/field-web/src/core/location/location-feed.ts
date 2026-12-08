/**
 * One position fix as the core consumes it (from a `LocationProvider`, `location-provider.ts`). Field names follow
 * the ICD-001 `LocationReport`; the uplink adds `altitudeReference = unknown` and `positionSource = gnss`.
 */
export interface LocationSample {
  /** Device time of the fix (the position's own timestamp, not its arrival), milliseconds since the epoch. */
  readonly deviceTime: number;
  readonly lat: number;
  readonly lon: number;
  readonly accuracyM: number;
  readonly speedMps?: number;
  readonly headingDeg?: number;
  readonly altitudeM?: number;
}
