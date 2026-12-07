import type { LocationStatus } from '../codes';

/**
 * One position fix as the core consumes it. S8-03 formalizes the scanner abstraction (ADR-0011 §3, ADR-0026
 * rule 3) as `LocationProvider` with `BrowserGeolocationProvider` and `ReplayLocationProvider`; until then the
 * core reads fixes through this small internal interface, and nothing outside `core/location` knows which feed is
 * active.
 */
export interface LocationSample {
  /** Device time of the fix, milliseconds since the epoch. */
  readonly deviceTime: number;
  readonly lat: number;
  readonly lon: number;
  readonly accuracyM: number;
  readonly speedMps?: number;
  readonly headingDeg?: number;
  readonly altitudeM?: number;
}

export interface LocationFeedListener {
  onSample(sample: LocationSample): void;
  onStatus(status: LocationStatus): void;
}

/** A source of fixes (internal; replaced by `LocationProvider` in S8-03). */
export interface LocationFeed {
  start(listener: LocationFeedListener): void;
  stop(): void;
}
