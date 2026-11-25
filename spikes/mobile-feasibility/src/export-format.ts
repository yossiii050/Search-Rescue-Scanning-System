/**
 * Pure JSON and CSV export formatters for the S1-13 mobile feasibility spike.
 * Exports timestamps and accuracy only (no raw coordinates) to avoid accidental PII/location leakage.
 */

import { computeBatteryDrainPerHour, type GapReport } from './gap-analysis.ts';

export interface SpikeRunRecord {
  readonly id: string;
  readonly startedAtMs: number;
  readonly endedAtMs: number | null;
  readonly targetDurationMin: number;
  readonly samplingIntervalMs: number;
  readonly startBatteryPct: number | null;
  readonly endBatteryPct: number | null;
  readonly status: 'running' | 'completed' | 'stopped';
}

export interface SpikeSampleRecord {
  readonly id: number;
  readonly runId: string;
  readonly timestampMs: number;
  readonly recordedAtMs: number;
  readonly accuracyM: number | null;
}

export interface DeviceMeta {
  readonly platform: string;
  readonly osVersion: string;
  readonly deviceModel: string;
}

export function formatRunExportJson(
  run: SpikeRunRecord,
  samples: readonly SpikeSampleRecord[],
  report: GapReport,
  device: DeviceMeta,
): string {
  const effectiveEndMs = run.endedAtMs ?? run.startedAtMs + report.elapsedMs;
  const batteryDrainPctPerHour = computeBatteryDrainPerHour(
    run.startBatteryPct,
    run.endBatteryPct,
    report.elapsedMs,
  );

  const payload = {
    schemaVersion: 1,
    spikeTask: 'S1-13',
    device,
    run: {
      id: run.id,
      status: run.status,
      startedAtUtc: new Date(run.startedAtMs).toISOString(),
      endedAtUtc: new Date(effectiveEndMs).toISOString(),
      targetDurationMin: run.targetDurationMin,
      samplingIntervalMs: run.samplingIntervalMs,
      startBatteryPct: run.startBatteryPct,
      endBatteryPct: run.endBatteryPct,
      batteryDrainPctPerHour,
    },
    summary: {
      elapsedMs: report.elapsedMs,
      elapsedSeconds: Number((report.elapsedMs / 1_000).toFixed(1)),
      sampleCount: report.sampleCount,
      longestGapMs: report.longestGapMs,
      longestGapSeconds: Number((report.longestGapMs / 1_000).toFixed(1)),
      gapThresholdSeconds: report.thresholdMs / 1_000,
      gapsOverThresholdCount: report.gapsOverThresholdCount,
      gapsOverThreshold: report.gapsOverThreshold.map((g) => ({
        kind: g.kind,
        startUtc: new Date(g.startMs).toISOString(),
        endUtc: new Date(g.endMs).toISOString(),
        durationSeconds: Number((g.durationMs / 1_000).toFixed(1)),
      })),
      passed: report.passed,
    },
    samples: samples.map((s) => ({
      id: s.id,
      timestampUtc: new Date(s.timestampMs).toISOString(),
      timestampMs: s.timestampMs,
      recordedAtUtc: new Date(s.recordedAtMs).toISOString(),
      recordedAtMs: s.recordedAtMs,
      accuracyM: s.accuracyM,
    })),
  };

  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function formatRunExportCsv(
  run: SpikeRunRecord,
  samples: readonly SpikeSampleRecord[],
): string {
  const lines: string[] = [
    'run_id,sample_id,timestamp_utc,timestamp_ms,recorded_at_utc,recorded_at_ms,accuracy_m',
  ];
  for (const s of samples) {
    const accuracyStr = s.accuracyM === null ? '' : String(s.accuracyM);
    lines.push(
      [
        escapeCsvCell(run.id),
        String(s.id),
        new Date(s.timestampMs).toISOString(),
        String(s.timestampMs),
        new Date(s.recordedAtMs).toISOString(),
        String(s.recordedAtMs),
        accuracyStr,
      ].join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}
