// Coverage resilience scenarios (S3-17, #104) on the Compose environment started with
//   docker compose -f deploy/compose/compose.yaml --profile services up -d --build --wait
//  (a) one searcher loses the uplink for 3 minutes and resumes: the outage period is covered, and the stored items equal the items that a new,
//      empty coverage database computes from the retained events of the same tracks;
//  (b) `coverage` is restarted mid-run and (c) NATS is stopped for 60 s: every report that telemetry accepted reaches coverage, and a C2
//      that follows the coverage stream (ICD-002 section 1.1) ends in the state of the snapshot (NFR-801, NFR-803 AC 1).
// Scenario (a) drops and recreates the `coverage` database of the environment. Never run this against data that matters.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import {
  connectHub,
  coverageSnapshot,
  openIncident,
  pauseSearcher,
  resumeSearcher,
  startRun,
  stopRun,
  getRun,
  waitFor,
  sleep,
} from '@sar/demo/client';
import { compose, restart, sql, startService, stopService, waitHealthy } from './compose.mjs';

const SEARCHERS = Number(process.env.E2E_SEARCHERS ?? 4);
const OUTAGE_MS = Number(process.env.E2E_UPLINK_OUTAGE_MS ?? 180_000);
const NATS_OUTAGE_MS = Number(process.env.E2E_NATS_OUTAGE_MS ?? 60_000);
const SERVICES = [
  'postgres',
  'nats',
  'operations',
  'telemetry',
  'coverage',
  'realtime-gateway',
  'simulator',
  'edge-gateway',
];
const log = (message) => console.log(`[e2e] ${message}`);

async function begin(name) {
  const incident = await openIncident(`E2E ${name}`, 31.7683, 35.2137);
  const run = await startRun({
    incidentId: incident.incidentId,
    count: SEARCHERS,
    seed: 11,
    area: { lat: 31.7683, lon: 35.2137, radiusM: 400 },
    samplingIntervalSec: 0.5,
    uploadIntervalSec: 1,
  });
  return {
    incidentId: incident.incidentId,
    runId: run.runId,
    ids: run.searchers.map((s) => s.participationId),
  };
}

const keysOf = async (database, table, incidentId) =>
  new Set(
    (
      await sql(database, `SELECT source_id, seq FROM ${table} WHERE incident_id = '${incidentId}'`)
    ).map((row) => row.join(':')),
  );

/**
 * Every report telemetry accepted is a track point of coverage: nothing was lost on the way. A new database replays every retained
 * event of the environment, so the wait fails when coverage stops advancing for 60 s, not after a fixed time.
 */
async function assertEveryReportReachedCoverage(incidentId) {
  let missing = [];
  let tracked = -1;
  let advancedAt = Date.now();
  await waitFor(
    'every accepted report to reach coverage',
    async () => {
      const accepted = await keysOf('telemetry', 'reports', incidentId);
      const points = await keysOf('coverage', 'track_points', incidentId);
      missing = [...accepted].filter((key) => !points.has(key));
      if (accepted.size > 0 && missing.length === 0) return true;
      const [[total]] = await sql('coverage', 'SELECT count(*) FROM track_points');
      if (Number(total) > tracked) {
        tracked = Number(total);
        advancedAt = Date.now();
      }
      assert.ok(
        Date.now() - advancedAt < 60_000,
        `coverage stopped advancing with ${missing.length} reports missing, e.g. ${missing.slice(0, 5)}`,
      );
      return false;
    },
    600_000,
    2000,
  );
}

/** The snapshot once the cycle has nothing left to do: no dirty bucket and the same sequence for 5 s. */
async function settled(incidentId) {
  let previous;
  let since = 0;
  return waitFor(
    'the coverage to settle',
    async () => {
      const [[dirty]] = await sql(
        'coverage',
        `SELECT count(*) FROM dirty_buckets WHERE incident_id = '${incidentId}'`,
      );
      const snapshot = await coverageSnapshot(incidentId).catch(() => undefined);
      if (snapshot === undefined || dirty !== '0' || snapshot.asOfSeq !== previous?.asOfSeq) {
        previous = snapshot;
        since = Date.now();
        return false;
      }
      return Date.now() - since >= 5000 ? snapshot : false;
    },
    180_000,
    1000,
  );
}

const rounded = (stats) =>
  JSON.parse(JSON.stringify(stats, (_, v) => (typeof v === 'number' ? Number(v.toFixed(9)) : v)));

const byId = (items) => new Map([...items].map((item) => [item.itemId, item]));

/** The coverage part of a C2 (ICD-002 sections 1 and 1.1): snapshot, then live messages in sequence, a new snapshot on a gap. */
async function followCoverage(incidentId) {
  let items = new Map();
  let lastSeq = 0;
  let queue = [];
  let lastLiveUpdateAt = 0;
  let loading;
  const apply = (message) => {
    if (message.seq <= lastSeq) return;
    if ((message.fromSeq ?? message.seq) > lastSeq + 1) return void reload(message);
    lastSeq = message.seq;
    if (message.type !== 'coverage.updated.v1') return;
    lastLiveUpdateAt = Date.now();
    for (const id of message.data.removedItemIds ?? []) items.delete(id);
    for (const item of message.data.upserted) items.set(item.itemId, item);
  };
  const reload = (pending) => {
    if (pending) queue.push(pending);
    loading ??= (async () => {
      const snapshot = await waitFor(
        'a coverage snapshot',
        () => coverageSnapshot(incidentId).catch(() => undefined),
        60_000,
        1000,
      );
      items = byId(snapshot.items);
      lastSeq = snapshot.asOfSeq;
      loading = undefined;
      for (const message of queue.splice(0).sort((a, b) => a.seq - b.seq)) apply(message);
    })();
    return loading;
  };
  let stopped = false;
  let connection;
  const connect = async () => {
    const hub = await connectHub(incidentId, (message) => {
      if (message.type === 'stream.resync-required.v1') {
        if (message.data.stream === 'coverage')
          void reload().catch((e) => log(`resync failed: ${e.message}`));
      } else if (message.stream === 'coverage') {
        if (loading) queue.push(message);
        else apply(message);
      }
    });
    connection = hub.connection;
    connection.onclose(() => {
      if (stopped) return;
      void waitFor(
        'the hub',
        () =>
          connect()
            .then(() => true)
            .catch(() => false),
        60_000,
        1000,
      )
        .then(() => reload())
        .catch((e) => log(`reconnect failed: ${e.message}`));
    });
  };
  await connect();
  await reload();
  return {
    state: () => ({ items, lastSeq, lastLiveUpdateAt }),
    stop: async () => {
      stopped = true;
      await connection?.stop();
    },
  };
}

async function assertC2MatchesSnapshot(c2, incidentId) {
  const snapshot = await settled(incidentId);
  await waitFor(
    'the C2 to reach the snapshot sequence',
    () => c2.state().lastSeq >= snapshot.asOfSeq,
    30_000,
    250,
  );
  assert.deepEqual(c2.state().items, byId(snapshot.items), 'the C2 coverage equals the snapshot');
  assert.ok(snapshot.items.length > 0, 'there is coverage to compare');
}

/** A new, empty coverage database replays the retained events; it must compute what the running service had computed. */
async function assertEqualsRecomputation(incidentId, incremental) {
  await stopService('coverage');
  await sql('postgres', 'DROP DATABASE coverage WITH (FORCE)');
  await sql('postgres', 'CREATE DATABASE coverage');
  await startService('coverage');
  await assertEveryReportReachedCoverage(incidentId);
  const recomputed = await settled(incidentId);
  const before = byId(incremental.items);
  const after = byId(recomputed.items);
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const [a, b] = [before.get(id), after.get(id)];
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      const fields = Object.keys({ ...a, ...b }).filter(
        (k) => JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k]),
      );
      log(`differs ${id} [${fields}] of participation ${(a ?? b).participationId}`);
    }
  }
  assert.ok(incremental.items.length > 0, 'there is coverage to compare');
  assert.deepEqual(after, before, 'the items equal the recomputation');
  // The percentages are sums of floating-point areas in a different order, so they may differ in the last bits.
  assert.deepEqual(
    rounded(recomputed.stats),
    rounded(incremental.stats),
    'the statistics equal the recomputation',
  );
}

/** Every searcher had reports accepted by telemetry that the server received after `since`: collection did not stop at the fault. */
async function assertEverySearcherReportedAfter(incidentId, ids, since) {
  const rows = await sql(
    'telemetry',
    `SELECT DISTINCT participation_id FROM reports WHERE incident_id = '${incidentId}' AND received_at > to_timestamp(${since / 1000})`,
  );
  assert.deepEqual(
    rows.map(([id]) => id).sort(),
    [...ids].sort(),
    'every searcher reported after the recovery',
  );
}

/** Stops the run, brings back anything the scenario stopped, and frees the simulator. */
async function finish(runId) {
  for (const service of SERVICES) await compose('start', service);
  await Promise.all(SERVICES.map((service) => waitHealthy(service, 120_000)));
  await stopRun(runId);
}

describe('coverage resilience (S3-17)', { concurrency: false }, () => {
  before(async () => {
    await Promise.all(SERVICES.map((service) => waitHealthy(service, 120_000)));
  });

  after(async () => {
    for (const service of SERVICES) await compose('start', service).catch(() => undefined);
  });

  test(
    `(a) ${OUTAGE_MS / 1000} s uplink outage of one searcher: the period is covered and equals a recomputation`,
    { timeout: OUTAGE_MS + 1_800_000 },
    async () => {
      const { incidentId, runId, ids } = await begin('uplink outage');
      const lost = ids[0];
      let from;
      let to;
      try {
        await sleep(20_000);
        await pauseSearcher(runId, lost);
        from = Date.now();
        await sleep(OUTAGE_MS);
        const held = (await getRun(runId)).searchers.find(
          (s) => s.participationId === lost,
        ).bufferedReports;
        to = Date.now();
        // One report every 500 ms stays on the device during the outage.
        assert.ok(
          held >= (OUTAGE_MS / 500) * 0.8,
          `the outage held the reports back (${held} buffered)`,
        );
        await resumeSearcher(runId, lost);
        await waitFor(
          'the buffered reports to be uploaded',
          async () =>
            (await getRun(runId)).searchers.find((s) => s.participationId === lost)
              .bufferedReports <= 5,
          60_000,
          1000,
        );
        await sleep(10_000);
      } finally {
        await finish(runId);
      }
      await assertEveryReportReachedCoverage(incidentId);
      const incremental = await settled(incidentId);
      const [[late]] = await sql(
        'telemetry',
        `SELECT count(*) FROM reports WHERE participation_id = '${lost}' AND device_time BETWEEN to_timestamp(${from / 1000}) AND to_timestamp(${to / 1000}) AND received_at >= to_timestamp(${to / 1000})`,
      );
      assert.ok(
        Number(late) >= (OUTAGE_MS / 500) * 0.8,
        `the reports of the outage arrived after it (${late})`,
      );

      // The track itself has no hole across the outage: items alone would hide one that is shorter than a time bucket.
      const times = await sql(
        'coverage',
        `SELECT extract(epoch FROM device_time) * 1000 FROM track_points WHERE participation_id = '${lost}' AND device_time BETWEEN to_timestamp(${from / 1000}) AND to_timestamp(${to / 1000}) ORDER BY device_time`,
      );
      const points = [from, ...times.map(([t]) => Number(t)), to];
      const largestStep = Math.max(...points.slice(1).map((t, i) => t - points[i]));
      assert.ok(
        largestStep <= 5000,
        `the track covers the outage (largest step ${largestStep} ms)`,
      );

      const covered = incremental.items
        .filter((item) => item.participationId === lost)
        .map((item) => [Date.parse(item.fromTime), Date.parse(item.toTime)])
        .sort((a, b) => a[0] - b[0]);
      let reached = from;
      let largestHole = 0;
      for (const [start, end] of covered) {
        if (end <= reached || start >= to) continue;
        largestHole = Math.max(largestHole, start - reached);
        reached = end;
      }
      largestHole = Math.max(largestHole, to - reached);
      log(
        `outage ${Math.round((to - from) / 1000)} s; largest hole in the covered time ${largestHole} ms`,
      );
      assert.ok(
        largestHole <= 5000,
        `the outage period is covered (largest hole ${largestHole} ms)`,
      );

      await assertEqualsRecomputation(incidentId, incremental);
    },
  );

  test(
    '(b) coverage restarted mid-run: nothing is missing and the C2 matches the snapshot',
    { timeout: 1_800_000 },
    async () => {
      const { incidentId, runId, ids } = await begin('coverage restart');
      let recovered;
      const c2 = await followCoverage(incidentId);
      try {
        try {
          await sleep(20_000);
          recovered = await restart('coverage');
          await sleep(20_000);
        } finally {
          await finish(runId);
        }
        await assertEveryReportReachedCoverage(incidentId);
        await assertEverySearcherReportedAfter(incidentId, ids, recovered);
        assert.ok(
          c2.state().lastLiveUpdateAt > recovered,
          'the C2 received live coverage after the recovery',
        );
        await assertC2MatchesSnapshot(c2, incidentId);
        await c2.stop();
        await assertEqualsRecomputation(incidentId, await settled(incidentId));
      } finally {
        await c2.stop();
      }
    },
  );

  test(
    `(c) NATS stopped for ${NATS_OUTAGE_MS / 1000} s: nothing is missing and the C2 matches the snapshot`,
    { timeout: NATS_OUTAGE_MS + 1_800_000 },
    async () => {
      const { incidentId, runId, ids } = await begin('coverage NATS outage');
      let recovered;
      const c2 = await followCoverage(incidentId);
      try {
        try {
          await sleep(20_000);
          await stopService('nats');
          await sleep(NATS_OUTAGE_MS);
          recovered = await startService('nats');
          await sleep(20_000);
        } finally {
          await finish(runId);
        }
        await assertEveryReportReachedCoverage(incidentId);
        await assertEverySearcherReportedAfter(incidentId, ids, recovered);
        assert.ok(
          c2.state().lastLiveUpdateAt > recovered,
          'the C2 received live coverage after the recovery',
        );
        await assertC2MatchesSnapshot(c2, incidentId);
        await c2.stop();
        await assertEqualsRecomputation(incidentId, await settled(incidentId));
      } finally {
        await c2.stop();
      }
    },
  );
});
