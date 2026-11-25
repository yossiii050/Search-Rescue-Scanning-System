/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatRunExportCsv, formatRunExportJson } from './export-format.ts';
import {
  computeBatteryDrainPerHour,
  computeGapReport,
  DEFAULT_GAP_THRESHOLD_MS,
  formatDurationMs,
} from './gap-analysis.ts';

describe('computeGapReport', () => {
  const baseStart = Date.parse('2026-11-25T10:00:00.000Z');

  it('passes when samples arrive steadily every 5 seconds', () => {
    const samples: number[] = [];
    for (let s = 5; s <= 600; s += 5) {
      samples.push(baseStart + s * 1_000);
    }

    const report = computeGapReport({
      runStartedAtMs: baseStart,
      runEndedAtMs: baseStart + 600_000,
      sampleTimestampsMs: samples,
    });

    assert.equal(report.elapsedMs, 600_000);
    assert.equal(report.sampleCount, 120);
    assert.equal(report.longestGapMs, 5_000);
    assert.equal(report.gapsOverThresholdCount, 0);
    assert.equal(report.gapsOverThreshold.length, 0);
    assert.equal(report.thresholdMs, DEFAULT_GAP_THRESHOLD_MS);
    assert.equal(report.passed, true);
  });

  it('treats a gap equal to exactly 120 s as passing (threshold is strictly > 120 s)', () => {
    const report = computeGapReport({
      runStartedAtMs: baseStart,
      runEndedAtMs: baseStart + 130_000,
      sampleTimestampsMs: [baseStart + 5_000, baseStart + 125_000],
    });

    assert.equal(report.longestGapMs, 120_000);
    assert.equal(report.gapsOverThresholdCount, 0);
    assert.equal(report.passed, true);
  });

  it('fails when an inter-sample gap exceeds 120 s', () => {
    const report = computeGapReport({
      runStartedAtMs: baseStart,
      runEndedAtMs: baseStart + 200_000,
      sampleTimestampsMs: [baseStart + 5_000, baseStart + 130_000, baseStart + 195_000],
    });

    assert.equal(report.longestGapMs, 125_000);
    assert.equal(report.gapsOverThresholdCount, 1);
    assert.equal(report.gapsOverThreshold[0].kind, 'between');
    assert.equal(report.gapsOverThreshold[0].durationMs, 125_000);
    assert.equal(report.passed, false);
  });

  it('detects a leading gap longer than 120 s before the first sample', () => {
    const report = computeGapReport({
      runStartedAtMs: baseStart,
      runEndedAtMs: baseStart + 180_000,
      sampleTimestampsMs: [baseStart + 150_000, baseStart + 155_000],
    });

    assert.equal(report.longestGapMs, 150_000);
    assert.equal(report.gapsOverThresholdCount, 1);
    assert.equal(report.gapsOverThreshold[0].kind, 'leading');
    assert.equal(report.passed, false);
  });

  it('detects a trailing gap longer than 120 s when background task stops early', () => {
    const report = computeGapReport({
      runStartedAtMs: baseStart,
      runEndedAtMs: baseStart + 3_600_000,
      sampleTimestampsMs: [baseStart + 5_000, baseStart + 10_000, baseStart + 15_000],
    });

    assert.equal(report.longestGapMs, 3_585_000);
    assert.equal(report.gapsOverThresholdCount, 1);
    assert.equal(report.gapsOverThreshold[0].kind, 'trailing');
    assert.equal(report.passed, false);
  });

  it('counts multiple gaps over threshold across leading, between, and trailing', () => {
    const report = computeGapReport({
      runStartedAtMs: baseStart,
      runEndedAtMs: baseStart + 600_000,
      sampleTimestampsMs: [baseStart + 130_000, baseStart + 300_000, baseStart + 450_000],
    });

    assert.equal(report.gapsOverThresholdCount, 4);
    assert.deepEqual(
      report.gapsOverThreshold.map((g) => g.kind),
      ['leading', 'between', 'between', 'trailing'],
    );
    assert.equal(report.longestGapMs, 170_000);
    assert.equal(report.passed, false);
  });

  it('fails when zero samples are recorded', () => {
    const report = computeGapReport({
      runStartedAtMs: baseStart,
      runEndedAtMs: baseStart + 180_000,
      sampleTimestampsMs: [],
    });

    assert.equal(report.sampleCount, 0);
    assert.equal(report.longestGapMs, 180_000);
    assert.equal(report.gapsOverThresholdCount, 1);
    assert.equal(report.passed, false);
  });

  it('sorts out-of-order sample timestamps and ignores duplicate timestamps', () => {
    const report = computeGapReport({
      runStartedAtMs: baseStart,
      runEndedAtMs: baseStart + 20_000,
      sampleTimestampsMs: [
        baseStart + 15_000,
        baseStart + 5_000,
        baseStart + 10_000,
        baseStart + 10_000,
      ],
    });

    assert.equal(report.sampleCount, 4);
    assert.equal(report.longestGapMs, 5_000);
    assert.equal(report.passed, true);
  });

  it('rejects negative or non-finite thresholds', () => {
    assert.throws(
      () =>
        computeGapReport({
          runStartedAtMs: baseStart,
          runEndedAtMs: baseStart + 10_000,
          sampleTimestampsMs: [],
          gapThresholdMs: -1,
        }),
      RangeError,
    );
  });
});

describe('computeBatteryDrainPerHour', () => {
  it('computes percentage per hour accurately', () => {
    // 4% drop in 30 minutes => 8%/hr
    assert.equal(computeBatteryDrainPerHour(90, 86, 30 * 60_000), 8);
  });

  it('returns null when inputs are missing or elapsed time is zero', () => {
    assert.equal(computeBatteryDrainPerHour(null, 80, 60_000), null);
    assert.equal(computeBatteryDrainPerHour(80, null, 60_000), null);
    assert.equal(computeBatteryDrainPerHour(80, 79, 0), null);
  });
});

describe('formatDurationMs', () => {
  it('formats milliseconds as HH:MM:SS', () => {
    assert.equal(formatDurationMs(0), '00:00:00');
    assert.equal(formatDurationMs(3_661_000), '01:01:01');
  });
});

describe('export formatters', () => {
  const start = Date.parse('2026-11-25T10:00:00.000Z');
  const end = start + 1_800_000;
  const run = {
    id: 'run-1',
    startedAtMs: start,
    endedAtMs: end,
    targetDurationMin: 30,
    samplingIntervalMs: 5_000,
    startBatteryPct: 95,
    endBatteryPct: 92,
    status: 'completed' as const,
  };
  const samples = [
    {
      id: 1,
      runId: 'run-1',
      timestampMs: start + 5_000,
      recordedAtMs: start + 5_100,
      accuracyM: 4.5,
    },
    {
      id: 2,
      runId: 'run-1',
      timestampMs: start + 10_000,
      recordedAtMs: start + 10_050,
      accuracyM: null,
    },
  ];

  it('formats JSON export with summary and samples', () => {
    const report = computeGapReport({
      runStartedAtMs: start,
      runEndedAtMs: end,
      sampleTimestampsMs: samples.map((s) => s.timestampMs),
    });
    const parsed = JSON.parse(
      formatRunExportJson(run, samples, report, {
        platform: 'ios',
        osVersion: '18.1',
        deviceModel: 'iPhone 16 Plus',
      }),
    );

    assert.equal(parsed.spikeTask, 'S1-13');
    assert.equal(parsed.run.batteryDrainPctPerHour, 6);
    assert.equal(parsed.summary.sampleCount, 2);
    assert.equal(parsed.samples.length, 2);
    assert.equal(parsed.samples[0].accuracyM, 4.5);
    assert.equal(parsed.samples[1].accuracyM, null);
  });

  it('formats CSV export with header and rows', () => {
    const csv = formatRunExportCsv(run, samples);
    const lines = csv.trim().split('\n');
    assert.equal(lines.length, 3);
    assert.equal(
      lines[0],
      'run_id,sample_id,timestamp_utc,timestamp_ms,recorded_at_utc,recorded_at_ms,accuracy_m',
    );
    assert.match(lines[1], /^run-1,1,2026-11-25T10:00:05\.000Z,/);
    assert.ok(lines[2].endsWith(','));
  });
});
