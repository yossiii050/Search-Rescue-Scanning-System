/**
 * The only place that reads the system time or starts timers (conventions §3 rule 3, §9 rule 4).
 * Everything else receives a `Clock`, so playback and time-dependent logic are deterministic in tests.
 */

export type CancelTimer = () => void;

export interface Clock {
  /** Milliseconds since the Unix epoch, comparable with server times (a test clock starts wherever the test says). */
  now(): number;
  /** Run `callback` once after `ms` milliseconds. The returned function cancels it. */
  setTimeout(callback: () => void, ms: number): CancelTimer;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => {
    const handle = globalThis.setTimeout(callback, ms);
    return () => globalThis.clearTimeout(handle);
  },
};
