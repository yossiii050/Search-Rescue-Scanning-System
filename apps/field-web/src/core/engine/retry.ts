/** Exponential backoff with jitter (ICD-001 §2.6, NFR-304): half the step plus a random half, capped. */
export function backoffMs(
  attempt: number,
  baseMs: number,
  random: () => number = Math.random,
  maxMs = 60_000,
): number {
  const step = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.round(step / 2 + (random() * step) / 2);
}
