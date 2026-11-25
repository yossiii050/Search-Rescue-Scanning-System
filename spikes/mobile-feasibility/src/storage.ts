/**
 * SQLite persistence for the S1-13 mobile feasibility spike.
 * Stores runs and location sample metadata (timestamp, recorded_at, accuracy) only.
 */

import * as SQLite from 'expo-sqlite';

import type { SpikeRunRecord, SpikeSampleRecord } from './export-format.ts';

const DB_NAME = 'sar_spike_location.db';

let dbInstance: SQLite.SQLiteDatabase | null = null;

interface RawRunRow {
  id: string;
  started_at_ms: number;
  ended_at_ms: number | null;
  target_duration_min: number;
  sampling_interval_ms: number;
  start_battery_pct: number | null;
  end_battery_pct: number | null;
  status: 'running' | 'completed' | 'stopped';
}

interface RawSampleRow {
  id: number;
  run_id: string;
  timestamp_ms: number;
  recorded_at_ms: number;
  accuracy_m: number | null;
}

export function getDb(): SQLite.SQLiteDatabase {
  if (!dbInstance) {
    dbInstance = SQLite.openDatabaseSync(DB_NAME);
    dbInstance.execSync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY NOT NULL,
        started_at_ms INTEGER NOT NULL,
        ended_at_ms INTEGER,
        target_duration_min INTEGER NOT NULL,
        sampling_interval_ms INTEGER NOT NULL,
        start_battery_pct REAL,
        end_battery_pct REAL,
        status TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        timestamp_ms INTEGER NOT NULL,
        recorded_at_ms INTEGER NOT NULL,
        accuracy_m REAL,
        FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_samples_run_ts ON samples (run_id, timestamp_ms);
    `);
  }
  return dbInstance;
}

function mapRunRow(row: RawRunRow): SpikeRunRecord {
  return {
    id: row.id,
    startedAtMs: row.started_at_ms,
    endedAtMs: row.ended_at_ms,
    targetDurationMin: row.target_duration_min,
    samplingIntervalMs: row.sampling_interval_ms,
    startBatteryPct: row.start_battery_pct,
    endBatteryPct: row.end_battery_pct,
    status: row.status,
  };
}

function mapSampleRow(row: RawSampleRow): SpikeSampleRecord {
  return {
    id: row.id,
    runId: row.run_id,
    timestampMs: row.timestamp_ms,
    recordedAtMs: row.recorded_at_ms,
    accuracyM: row.accuracy_m,
  };
}

export function createRun(params: {
  id: string;
  startedAtMs: number;
  targetDurationMin: number;
  samplingIntervalMs: number;
  startBatteryPct: number | null;
}): SpikeRunRecord {
  const db = getDb();
  db.runSync(
    `INSERT INTO runs (
      id, started_at_ms, ended_at_ms, target_duration_min, sampling_interval_ms,
      start_battery_pct, end_battery_pct, status
    ) VALUES (?, ?, NULL, ?, ?, ?, NULL, 'running')`,
    params.id,
    params.startedAtMs,
    params.targetDurationMin,
    params.samplingIntervalMs,
    params.startBatteryPct,
  );
  return {
    id: params.id,
    startedAtMs: params.startedAtMs,
    endedAtMs: null,
    targetDurationMin: params.targetDurationMin,
    samplingIntervalMs: params.samplingIntervalMs,
    startBatteryPct: params.startBatteryPct,
    endBatteryPct: null,
    status: 'running',
  };
}

export function finishRun(params: {
  id: string;
  endedAtMs: number;
  endBatteryPct: number | null;
  status: 'completed' | 'stopped';
}): void {
  const db = getDb();
  db.runSync(
    `UPDATE runs
     SET ended_at_ms = ?, end_battery_pct = ?, status = ?
     WHERE id = ? AND status = 'running'`,
    params.endedAtMs,
    params.endBatteryPct,
    params.status,
    params.id,
  );
}

export function getActiveRun(): SpikeRunRecord | null {
  const db = getDb();
  const row = db.getFirstSync<RawRunRow>(
    `SELECT * FROM runs WHERE status = 'running' ORDER BY started_at_ms DESC LIMIT 1`,
  );
  return row ? mapRunRow(row) : null;
}

export function getLatestRun(): SpikeRunRecord | null {
  const db = getDb();
  const row = db.getFirstSync<RawRunRow>(`SELECT * FROM runs ORDER BY started_at_ms DESC LIMIT 1`);
  return row ? mapRunRow(row) : null;
}

export function insertSamples(
  runId: string,
  samples: readonly { timestampMs: number; recordedAtMs: number; accuracyM: number | null }[],
): void {
  if (samples.length === 0) {
    return;
  }
  const db = getDb();
  db.withTransactionSync(() => {
    for (const s of samples) {
      db.runSync(
        `INSERT INTO samples (run_id, timestamp_ms, recorded_at_ms, accuracy_m)
         VALUES (?, ?, ?, ?)`,
        runId,
        Math.round(s.timestampMs),
        Math.round(s.recordedAtMs),
        s.accuracyM,
      );
    }
  });
}

export function getSamplesForRun(runId: string): SpikeSampleRecord[] {
  const db = getDb();
  const rows = db.getAllSync<RawSampleRow>(
    `SELECT id, run_id, timestamp_ms, recorded_at_ms, accuracy_m
     FROM samples
     WHERE run_id = ?
     ORDER BY timestamp_ms ASC, id ASC`,
    runId,
  );
  return rows.map(mapSampleRow);
}

export function clearAllRuns(): void {
  const db = getDb();
  db.execSync(`DELETE FROM samples; DELETE FROM runs;`);
}
