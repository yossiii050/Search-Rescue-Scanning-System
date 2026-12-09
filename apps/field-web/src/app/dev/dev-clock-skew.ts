import {
  createClockSkewMonitor,
  type ClockSkewMonitor,
  type ClockSkewSnapshot,
  type FieldCore,
  type ReadableStore,
  type ReadinessSnapshot,
} from '../../core';

/** Simulated clock skew applied by the developer panel (+2 min ahead of the server). */
export const SIMULATED_CLOCK_SKEW_SEC = 120;

// Lazily created so importing this module has no top-level side effects and production builds
// tree-shake it completely when `import.meta.env.DEV` is false.
let monitor: ClockSkewMonitor | null = null;

function getMonitor(): ClockSkewMonitor {
  if (!monitor) {
    monitor = createClockSkewMonitor({ now: () => 0 });
  }
  return monitor;
}

/** Reactive snapshot of the developer panel's simulated clock skew (dev builds only). */
export function getDevClockSkewState(): ReadableStore<ClockSkewSnapshot> {
  return getMonitor().state;
}

/** Sets or clears the simulated clock skew (in seconds; null turns simulation off). */
export function setSimulatedClockSkewSec(skewSec: number | null): void {
  getMonitor().observe(0, skewSec === null ? 0 : skewSec * 1000);
}

/**
 * Wraps a loopback `FieldCore` so `stores.readiness.clockSkewSec` reflects the developer panel's
 * simulated clock skew while active, without editing `src/core/**` (S9-07b, OQ-180).
 * Non-loopback cores (`core.dev === null`) are returned unchanged.
 */
export function wrapCoreWithDevClockSkew(baseCore: FieldCore): FieldCore {
  if (!baseCore.dev) return baseCore;
  const skewState = getMonitor().state;
  const baseReadiness = baseCore.stores.readiness;
  let cachedBase: ReadinessSnapshot | null = null;
  let cachedSkew: number | null = null;
  let cachedSnapshot: ReadinessSnapshot | null = null;

  const readiness: ReadableStore<ReadinessSnapshot> = {
    getSnapshot() {
      const baseSnap = baseReadiness.getSnapshot();
      const simSkew = skewState.getSnapshot().skewSec;
      if (simSkew === null) return baseSnap;
      if (cachedSnapshot && cachedBase === baseSnap && cachedSkew === simSkew) {
        return cachedSnapshot;
      }
      cachedBase = baseSnap;
      cachedSkew = simSkew;
      cachedSnapshot = { ...baseSnap, clockSkewSec: simSkew };
      return cachedSnapshot;
    },
    subscribe(listener) {
      const unsubBase = baseReadiness.subscribe(listener);
      const unsubSkew = skewState.subscribe(listener);
      return () => {
        unsubBase();
        unsubSkew();
      };
    },
  };

  return {
    ...baseCore,
    stores: {
      ...baseCore.stores,
      readiness,
    },
  };
}
