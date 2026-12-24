import type { FetchLike } from '@sar/api-client';
import type { Clock } from './platform/clock';
import { createStore, type ReadableStore, readOnly } from './store';

/*
 * Clock skew warning (S9-07, Sprint 9 D4, OQ-158, ICD-001 v0.5 §5). The server rejects a report more than 60 s in its
 * future (`report.future-time`) and the phone cannot tell which clock is wrong, so the app compares server times with
 * the device clock and warns above 30 s. Server times come from the contract fields `serverTime` of `BatchResult`
 * (ICD-001 §2.4; not of a repeated batch, OQ-200) and of the `subscribeParticipation` result (§4.4), and from the HTTP `Date` header of any API answer
 * (`/v1/me` at sign-in, the downlink) when the browser can read it (same origin; the edge gateway does not expose
 * `Date` cross-origin). No contract field is added. Without any server time the skew is unknown, and unknown is not
 * a skew: no warning.
 */

/** Above this difference (either direction) the app warns; exactly 30 s does not (D4). */
export const CLOCK_SKEW_WARN_MS = 30_000;

/**
 * A server time in milliseconds: an RFC 3339 `serverTime` field or an HTTP `Date` header (RFC 9110 §5.6.7). Null when
 * it is missing or unreadable.
 */
export function parseServerTime(value: unknown): number | null {
  if (typeof value !== 'string' || value === '') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The device clock minus the server clock, milliseconds: positive when the phone is ahead, negative when it is
 * behind. Null without a server time.
 */
export function clockSkewMs(serverTimeMs: number | null, deviceTimeMs: number): number | null {
  return serverTimeMs === null ? null : deviceTimeMs - serverTimeMs;
}

/** True when the skew is known and its size is above `CLOCK_SKEW_WARN_MS`. */
export function isClockSkewed(skewMs: number | null): boolean {
  return skewMs !== null && Math.abs(skewMs) > CLOCK_SKEW_WARN_MS;
}

export interface ClockSkewSnapshot {
  /**
   * The skew in whole seconds (device minus server) while it is above the warning threshold; null while it is within
   * 30 s or no server time was seen yet. Screens show the warning when it is not null.
   */
  readonly skewSec: number | null;
}

export interface ClockSkewMonitor {
  readonly state: ReadableStore<ClockSkewSnapshot>;
  /** One server time, compared with the device time at which it was valid (default: the device clock now). */
  observe(serverTimeMs: number | null, deviceTimeMs?: number): void;
  /**
   * Runs one request and compares the server time it answered with (`serverTimeOf`, a `serverTime` field or a `Date`
   * header) with the middle of the request on the device clock, so a slow answer does not look like a skew. A failed
   * request or an answer without a server time changes nothing.
   */
  observeRequest<T>(request: () => Promise<T>, serverTimeOf: (result: T) => unknown): Promise<T>;
  /** `fetch` that reads the `Date` header of every answer (any status) when the browser lets it. */
  wrapFetch(fetch: FetchLike): FetchLike;
}

/**
 * The clock skew state of the device. `clock` is the real device clock (`systemClock`), never the developer's sped-up
 * clock; tests pass a fake one.
 */
export function createClockSkewMonitor(clock: Pick<Clock, 'now'>): ClockSkewMonitor {
  const state = createStore<ClockSkewSnapshot>({ skewSec: null });
  const observe = (serverTimeMs: number | null, deviceTimeMs = clock.now()) => {
    const skew = clockSkewMs(serverTimeMs, deviceTimeMs);
    if (skew === null) return;
    // Whole seconds away from zero, so a skew just above 30 s never reads as "30 s".
    const skewSec = isClockSkewed(skew) ? Math.sign(skew) * Math.ceil(Math.abs(skew) / 1000) : null;
    if (state.getSnapshot().skewSec !== skewSec) state.set({ skewSec });
  };
  const observeRequest = async <T>(
    request: () => Promise<T>,
    serverTimeOf: (result: T) => unknown,
  ): Promise<T> => {
    const sentAt = clock.now();
    const result = await request();
    observe(parseServerTime(serverTimeOf(result)), sentAt + (clock.now() - sentAt) / 2);
    return result;
  };
  return {
    state: readOnly(state),
    observe,
    observeRequest,
    wrapFetch: (fetch) => (input, init) =>
      observeRequest(
        () => fetch(input, init),
        (response) => response.headers.get('date'),
      ),
  };
}
