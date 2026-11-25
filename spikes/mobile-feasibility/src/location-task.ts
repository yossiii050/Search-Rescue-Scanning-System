/**
 * Background location task registration and lifecycle helpers for the S1-13 spike.
 * Must be imported at top-level (index.ts) before registerRootComponent so iOS/Android
 * can invoke the task when the app wakes in the background.
 */

import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

import { DEFAULT_SAMPLING_INTERVAL_MS } from './gap-analysis.ts';
import { createRun, finishRun, getActiveRun, insertSamples } from './storage.ts';

export const BACKGROUND_LOCATION_TASK = 'sar-spike-background-location-v1';

interface LocationTaskData {
  locations?: Location.LocationObject[];
}

export async function readBatteryPercent(): Promise<number | null> {
  try {
    const level = await Battery.getBatteryLevelAsync();
    if (!Number.isFinite(level) || level < 0) {
      return null;
    }
    return Math.round(level * 1000) / 10;
  } catch {
    return null;
  }
}

TaskManager.defineTask<LocationTaskData>(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.error('[S1-13] Background location task error:', error.message);
    return;
  }

  const activeRun = getActiveRun();
  if (!activeRun) {
    const running = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    if (running) {
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    }
    return;
  }

  const nowMs = Date.now();
  const locations = data?.locations ?? [];

  if (locations.length > 0) {
    insertSamples(
      activeRun.id,
      locations.map((loc) => ({
        timestampMs: loc.timestamp,
        recordedAtMs: nowMs,
        accuracyM:
          typeof loc.coords.accuracy === 'number' && Number.isFinite(loc.coords.accuracy)
            ? Math.round(loc.coords.accuracy * 10) / 10
            : null,
      })),
    );
  }

  const targetEndMs = activeRun.startedAtMs + activeRun.targetDurationMin * 60_000;
  if (nowMs >= targetEndMs) {
    const endBatteryPct = await readBatteryPercent();
    finishRun({
      id: activeRun.id,
      endedAtMs: nowMs,
      endBatteryPct,
      status: 'completed',
    });
    const running = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    if (running) {
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    }
  }
});

export interface PermissionSummary {
  servicesEnabled: boolean;
  foregroundGranted: boolean;
  backgroundGranted: boolean;
}

export async function getPermissionSummary(): Promise<PermissionSummary> {
  const [servicesEnabled, fg, bg] = await Promise.all([
    Location.hasServicesEnabledAsync(),
    Location.getForegroundPermissionsAsync(),
    Location.getBackgroundPermissionsAsync(),
  ]);
  return {
    servicesEnabled,
    foregroundGranted: fg.granted,
    backgroundGranted: bg.granted,
  };
}

export async function requestLocationPermissions(): Promise<PermissionSummary> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) {
    return getPermissionSummary();
  }
  await Location.requestBackgroundPermissionsAsync();
  return getPermissionSummary();
}

export async function startSpikeRun(targetDurationMin: number): Promise<void> {
  if (!Number.isFinite(targetDurationMin) || targetDurationMin < 1) {
    throw new Error('Duration must be at least 1 minute.');
  }

  const perms = await getPermissionSummary();
  if (!perms.servicesEnabled) {
    throw new Error('Device location services are disabled. Enable GPS/Location in Settings.');
  }
  if (!perms.foregroundGranted || !perms.backgroundGranted) {
    throw new Error(
      'Background location permission ("Always" on iOS / "Allow all the time" on Android) is required.',
    );
  }

  const existing = getActiveRun();
  if (existing) {
    await stopSpikeRun();
  }

  const nowMs = Date.now();
  const startBatteryPct = await readBatteryPercent();
  const runId = `run-${new Date(nowMs).toISOString().replaceAll(/[:.]/g, '-')}`;

  createRun({
    id: runId,
    startedAtMs: nowMs,
    targetDurationMin: Math.round(targetDurationMin),
    samplingIntervalMs: DEFAULT_SAMPLING_INTERVAL_MS,
    startBatteryPct,
  });

  try {
    await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      timeInterval: DEFAULT_SAMPLING_INTERVAL_MS,
      distanceInterval: 0,
      deferredUpdatesInterval: 0,
      deferredUpdatesDistance: 0,
      activityType: Location.ActivityType.Fitness,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: 'SAR S1-13 Location Spike',
        notificationBody: `Recording background GPS every ${DEFAULT_SAMPLING_INTERVAL_MS / 1000} s (${Math.round(targetDurationMin)} min target).`,
        notificationColor: '#0EA5E9',
        killServiceOnDestroy: false,
      },
    });
  } catch (err) {
    finishRun({
      id: runId,
      endedAtMs: Date.now(),
      endBatteryPct: startBatteryPct,
      status: 'stopped',
    });
    throw err;
  }
}

export async function stopSpikeRun(): Promise<void> {
  const nowMs = Date.now();
  const endBatteryPct = await readBatteryPercent();

  const running = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  if (running) {
    await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  }

  const activeRun = getActiveRun();
  if (activeRun) {
    finishRun({
      id: activeRun.id,
      endedAtMs: nowMs,
      endBatteryPct,
      status: 'stopped',
    });
  }
}
