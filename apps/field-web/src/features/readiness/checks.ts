import type { CollectionSnapshot, ReadinessSnapshot } from '../../core';

/** One evaluated row of the readiness checklist (`field-web-direction.md` §5). */
export interface ReadinessCheck {
  id:
    | 'location'
    | 'positionFix'
    | 'keepOpen'
    | 'standalone'
    | 'accuracy'
    | 'sound'
    | 'battery'
    | 'clock';
  kind: 'blocking' | 'warning';
  /** `unknown`: the platform cannot tell (battery on iOS); shown as "not available", never failed. */
  state: 'pass' | 'fail' | 'checking' | 'unknown';
}

/**
 * The checklist of FR-304 evaluated against the readiness store (plus the thresholds that come
 * with the downlink config). Pure: screens and tests feed snapshots in.
 */
export function evaluateReadiness(
  readiness: ReadinessSnapshot,
  collection: CollectionSnapshot,
): ReadinessCheck[] {
  // The fixture feed reports `granted` only with the first fix; while the source waits for one,
  // both location items show progress rather than a failure (S8-03 brings the Permissions API).
  const waitingForFix = collection.location === 'waiting-for-fix';
  const accuracyThresholdM = collection.config?.lowAccuracyThresholdM ?? null;
  const lowBatteryPct = collection.config?.lowBatteryPct ?? null;
  return [
    {
      id: 'location',
      kind: 'blocking',
      state:
        readiness.locationPermission === 'granted'
          ? 'pass'
          : waitingForFix && readiness.locationPermission !== 'denied'
            ? 'checking'
            : 'fail',
    },
    {
      id: 'positionFix',
      kind: 'blocking',
      state: readiness.positionFix
        ? 'pass'
        : waitingForFix || readiness.locationPermission === 'granted'
          ? 'checking'
          : 'fail',
    },
    {
      id: 'keepOpen',
      kind: 'blocking',
      state: readiness.appKeepOpenAcknowledged ? 'pass' : 'fail',
    },
    { id: 'standalone', kind: 'warning', state: readiness.standalone ? 'pass' : 'fail' },
    {
      id: 'accuracy',
      kind: 'warning',
      // "Settling…" with the live value until the accuracy reaches the threshold; before the
      // downlink config brings a threshold, a received fix is enough (no value is invented).
      state:
        readiness.accuracyM === null
          ? 'checking'
          : accuracyThresholdM !== null && readiness.accuracyM > accuracyThresholdM
            ? 'fail'
            : 'pass',
    },
    { id: 'sound', kind: 'warning', state: readiness.soundEnabled ? 'pass' : 'fail' },
    {
      id: 'battery',
      kind: 'warning',
      // iOS exposes no battery level: "not available", never a fake value (AC 3).
      state:
        readiness.batteryLevel === null
          ? 'unknown'
          : lowBatteryPct !== null && readiness.batteryLevel <= lowBatteryPct
            ? 'fail'
            : 'pass',
    },
    // The clock warning appears only while the phone clock is more than 30 s off the server (S9-07, OQ-158).
    ...(readiness.clockSkewSec === null
      ? []
      : [{ id: 'clock', kind: 'warning', state: 'fail' } satisfies ReadinessCheck]),
  ];
}

/** The blocking items that still prevent join / Start scan (FR-304 AC 1; nothing is sent, AC 3). */
export function readinessBlockers(
  readiness: ReadinessSnapshot,
  collection: CollectionSnapshot,
): ReadinessCheck[] {
  return evaluateReadiness(readiness, collection).filter(
    (check) => check.kind === 'blocking' && check.state !== 'pass',
  );
}
