/**
 * Time for the core (docs/conventions/field-web.md §3): the core never calls `Date.now` or `setTimeout` itself, so
 * tests drive it with fake timers and the developer panel can speed it up.
 */
export type TimerHandle = unknown;

export interface Clock {
  /** Milliseconds since the epoch (UTC). */
  now(): number;
  setTimeout(callback: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

/** The real clock. Globals are read at call time, so test fake timers apply. */
export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** A clock that runs `speed` times faster than its base (developer panel, desk demos). */
export interface ScaledClock extends Clock {
  readonly speed: number;
  setSpeed(speed: number): void;
}

export function createScaledClock(base: Clock = systemClock, initialSpeed = 1): ScaledClock {
  let speed = initialSpeed;
  // now = anchorVirtual + (base.now() - anchorReal) * speed; re-anchored on every speed change.
  let anchorReal = base.now();
  let anchorVirtual = anchorReal;
  const now = () => anchorVirtual + (base.now() - anchorReal) * speed;
  return {
    get speed() {
      return speed;
    },
    now: () => Math.round(now()),
    setTimeout: (callback, ms) => base.setTimeout(callback, ms / speed),
    clearTimeout: (handle) => base.clearTimeout(handle),
    setSpeed(next) {
      if (!(next > 0)) throw new RangeError('speed must be positive');
      anchorVirtual = now();
      anchorReal = base.now();
      speed = next;
    },
  };
}

/** RFC 3339 UTC with milliseconds, the strict form of the contracts (ICD-001 §2.3 rule 8). */
export function toIso(ms: number): string {
  return new Date(ms).toISOString();
}
