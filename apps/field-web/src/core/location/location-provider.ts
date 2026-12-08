import type { LocationStatus } from '../codes';
import type { LocationSample } from './location-feed';

/** A time the page was hidden while the provider ran (ADR-0026 rule 7): device times, ms since the epoch. */
export interface HiddenInterval {
  readonly start: number;
  readonly end: number;
}

export interface LocationListener {
  /** One fix per device timestamp, in ascending device time. */
  onSample(sample: LocationSample): void;
  onStatus(status: LocationStatus): void;
  /** The page was hidden from `start` to `end` while the provider ran (the hidden-time notice). */
  onHiddenInterval?(interval: HiddenInterval): void;
}

/**
 * The scanner abstraction of ADR-0011 §3 as ADR-0026 rule 3 adapts it to the web: the core reads fixes through this
 * interface only. Implementations: `BrowserGeolocationProvider` (the phone's GNSS through the browser) and
 * `ReplayLocationProvider` (recorded tracks, for tests and desk demos). Only the composition roots
 * (`default-core.ts`, `loopback-core.ts`) and tests construct an implementation (architecture test).
 */
export interface LocationProvider {
  /** Starts fixes; reports `waiting-for-fix` first, then `ok` with the first fix, or a failure status. */
  start(listener: LocationListener): void;
  /** Stops fixes and releases what `setCollecting(true)` holds. */
  stop(): void;
  /**
   * The core is collecting reports (scanning or safety tracking): the browser provider holds the screen wake lock
   * while this is true and reacquires it when the page is visible again.
   */
  setCollecting(collecting: boolean): void;
}
