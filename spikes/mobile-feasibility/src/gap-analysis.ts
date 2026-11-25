/**
 * Pure gap analysis and battery drain calculations for the S1-13 mobile feasibility spike.
 * Throwaway spike code: never reuse in product code (ADR-0010, spikes/README.md).
 */

export const DEFAULT_GAP_THRESHOLD_MS = 120_000; // NFR-402 gap time threshold (120 s)
export const DEFAULT_SAMPLING_INTERVAL_MS = 5_000; // S1-13 sampling interval (5 s)

export type GapKind = 'leading' | 'between' | 'trailing';

export interface GapSegment {
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly kind: GapKind;
}

export interface GapAnalysisInput {
  readonly runStartedAtMs: number;
  readonly runEndedAtMs: number;
  readonly sampleTimestampsMs: readonly number[];
  readonly gapThresholdMs?: number;
}

export interface GapReport {
  readonly elapsedMs: number;
  readonly sampleCount: number;
  readonly longestGapMs: number;
  readonly gapsOverThresholdCount: number;
  readonly gapsOverThreshold: readonly GapSegment[];
  readonly thresholdMs: number;
  /**
   * Matches S1-13 AC 2 and NFR-502:
   * passes only if at least one sample was recorded and no gap exceeds the threshold (> 120 s).
   */
  readonly passed: boolean;
}

/**
 * Computes gap statistics across a recording window [runStartedAtMs, runEndedAtMs].
 *
 * Includes:
 * - Leading gap: from run start to the first sample.
 * - Inter-sample gaps: between each consecutive pair of sorted sample timestamps.
 * - Trailing gap: from the last sample to run end (critical to catch OS termination mid-run).
 * - Zero-sample window: if no samples exist, the entire elapsed window is one gap.
 *
 * A gap exceeds the threshold when `durationMs > thresholdMs` (strictly greater than 120 s).
 */
export function computeGapReport(input: GapAnalysisInput): GapReport {
  const thresholdMs = input.gapThresholdMs ?? DEFAULT_GAP_THRESHOLD_MS;
  if (!Number.isFinite(thresholdMs) || thresholdMs < 0) {
    throw new RangeError('gapThresholdMs must be a non-negative finite number.');
  }

  const startMs = input.runStartedAtMs;
  const endMs = Math.max(startMs, input.runEndedAtMs);
  const elapsedMs = endMs - startMs;

  const sorted = [...input.sampleTimestampsMs]
    .filter((ts) => Number.isFinite(ts))
    .sort((a, b) => a - b);

  const sampleCount = sorted.length;

  if (sampleCount === 0) {
    const segments: GapSegment[] =
      elapsedMs > 0 ? [{ startMs, endMs, durationMs: elapsedMs, kind: 'trailing' }] : [];
    const gapsOverThreshold = segments.filter((g) => g.durationMs > thresholdMs);
    return {
      elapsedMs,
      sampleCount: 0,
      longestGapMs: elapsedMs,
      gapsOverThresholdCount: gapsOverThreshold.length,
      gapsOverThreshold,
      thresholdMs,
      passed: false,
    };
  }

  const segments: GapSegment[] = [];

  const firstTs = sorted[0];
  if (firstTs > startMs) {
    segments.push({
      startMs,
      endMs: firstTs,
      durationMs: firstTs - startMs,
      kind: 'leading',
    });
  }

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr > prev) {
      segments.push({
        startMs: prev,
        endMs: curr,
        durationMs: curr - prev,
        kind: 'between',
      });
    }
  }

  const lastTs = sorted[sorted.length - 1];
  if (endMs > lastTs) {
    segments.push({
      startMs: lastTs,
      endMs,
      durationMs: endMs - lastTs,
      kind: 'trailing',
    });
  }

  let longestGapMs = 0;
  const gapsOverThreshold: GapSegment[] = [];

  for (const segment of segments) {
    if (segment.durationMs > longestGapMs) {
      longestGapMs = segment.durationMs;
    }
    if (segment.durationMs > thresholdMs) {
      gapsOverThreshold.push(segment);
    }
  }

  return {
    elapsedMs,
    sampleCount,
    longestGapMs,
    gapsOverThresholdCount: gapsOverThreshold.length,
    gapsOverThreshold,
    thresholdMs,
    passed: gapsOverThreshold.length === 0,
  };
}

/**
 * Estimates battery drain rate in percentage points per hour.
 * Returns null if readings are missing or elapsed duration is not positive.
 */
export function computeBatteryDrainPerHour(
  startBatteryPct: number | null,
  endBatteryPct: number | null,
  elapsedMs: number,
): number | null {
  if (
    startBatteryPct === null ||
    endBatteryPct === null ||
    !Number.isFinite(startBatteryPct) ||
    !Number.isFinite(endBatteryPct) ||
    !Number.isFinite(elapsedMs) ||
    elapsedMs <= 0
  ) {
    return null;
  }

  const hours = elapsedMs / 3_600_000;
  const deltaPct = startBatteryPct - endBatteryPct;
  return Number((deltaPct / hours).toFixed(2));
}

export function formatDurationMs(ms: number): string {
  const safeSeconds = Math.max(0, Math.floor(ms / 1_000));
  const hours = Math.floor(safeSeconds / 3_600);
  const minutes = Math.floor((safeSeconds % 3_600) / 60);
  const seconds = safeSeconds % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}
