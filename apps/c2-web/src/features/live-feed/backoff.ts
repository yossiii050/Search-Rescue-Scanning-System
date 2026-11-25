/**
 * Exponential backoff with jitter for hub reconnection and failed-stream retries
 * (ICD-002 section 1.1 rules 2 and 3, Sprint 2 decision D4, NFR-801):
 * first retry after 1 s, doubling each attempt, capped at 30 s, with ±20% jitter.
 */

const BASE_BACKOFF_MS = 1_000;
export const MAX_BACKOFF_MS = 30_000;
const JITTER_RATIO = 0.2;

/**
 * Compute retry delay in milliseconds for zero-based `attempt`.
 * `randomValue` is drawn from the injected clock in `[0, 1)` (defaults to `0.5` = zero jitter).
 * The final delay is capped at `MAX_BACKOFF_MS` (30 s) so recovery stays within NFR-801.
 */
export function backoffDelayMs(attempt: number, randomValue = 0.5): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const clampedRandom = Math.min(1, Math.max(0, randomValue));
  const base = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** safeAttempt);
  const factor = 1 - JITTER_RATIO + 2 * JITTER_RATIO * clampedRandom;
  return Math.min(MAX_BACKOFF_MS, Math.round(base * factor));
}
