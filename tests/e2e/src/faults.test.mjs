// Restart and fault-isolation scenarios (S2-22) on the Compose environment started with
//   docker compose -f deploy/compose/compose.yaml --profile services up -d --build --wait
// Each scenario runs a seeded simulator run while a component is restarted or NATS is stopped, and asserts:
//  1. no acknowledged report is lost (NFR-801 AC 1, NFR-802 AC 1): every report the simulator got a 200 for is stored in telemetry, and the
//     stored sequence of each participation has no hole;
//  2. with NATS stopped, uploads are still acknowledged and the events wait in the outbox (NFR-803 AC 1, adapted: coverage and alerts are
//     not built yet), and the picture catches up after the recovery;
//  3. the C2 client recovers by itself within 30 s of each component's recovery (NFR-801).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import {
  getRun,
  openIncident,
  operationsSnapshot,
  startRun,
  stopRun,
  telemetrySnapshot,
  waitFor,
  sleep,
} from '@sar/demo/client';
import { C2Client } from './c2client.mjs';
import { compose, restart, sql, startService, stopService, waitHealthy } from './compose.mjs';

const SEARCHERS = Number(process.env.E2E_SEARCHERS ?? 8);
const RECOVERY_MS = 30_000; // NFR-801: the C2 recovers within 30 s of the component's recovery
const NATS_OUTAGE_MS = Number(process.env.E2E_NATS_OUTAGE_MS ?? 60_000);
const SERVICES = [
  'postgres',
  'nats',
  'operations',
  'telemetry',
  'realtime-gateway',
  'simulator',
  'edge-gateway',
];

const log = (message) => console.log(`[e2e] ${message}`);
const uploadedOf = (run) => run.searchers.reduce((sum, s) => sum + s.uploaded, 0);
/** Waits for a condition with ONE deadline of 30 s after the component's recovery (NFR-801), not 30 s per step. */
const withinRecovery = (what, recovered, condition) =>
  waitFor(
    `${what} within ${RECOVERY_MS} ms of the recovery`,
    condition,
    Math.max(1, recovered + RECOVERY_MS - Date.now()),
    250,
  );

/** Opens an incident, starts a run, connects a C2 client and waits until it shows every searcher. */
async function withRun(name, body) {
  const incident = await openIncident(`E2E ${name}`, 31.7683, 35.2137);
  const client = new C2Client(incident.incidentId);
  await client.start();
  const run = await startRun({
    incidentId: incident.incidentId,
    count: SEARCHERS,
    seed: 11,
    area: { lat: 31.7683, lon: 35.2137, radiusM: 400 },
    samplingIntervalSec: 0.5,
    uploadIntervalSec: 1,
  });
  const ids = run.searchers.map((s) => s.participationId);
  const context = { incidentId: incident.incidentId, runId: run.runId, ids, client };
  let failure;
  try {
    await waitFor(
      'the C2 client to show every searcher',
      () => client.shown().length >= ids.length,
      20_000,
    );
    await body(context);
  } catch (error) {
    failure = error;
    log(`client log (last 15): ${JSON.stringify(client.log.slice(-15))}`);
  }
  // Cleanup: bring back whatever the scenario stopped (start is idempotent), then check out and run the evidence check.
  try {
    for (const service of SERVICES) await compose('start', service);
    await Promise.all(SERVICES.map((service) => waitHealthy(service, 120_000)));
    const stopped = await stopRun(run.runId);
    assert.equal(stopped.checkOutFailures, undefined, 'the run checks out its participations');
    await assertNoAcknowledgedLoss(incident.incidentId, stopped);
  } catch (error) {
    failure ??= error;
  }
  await client.stop();
  if (failure) throw failure;
}

/** Every report the simulator got a 200 for is in telemetry's store, and each participation's sequence has no hole. */
async function assertNoAcknowledgedLoss(incidentId, stoppedRun) {
  const rows = await sql(
    'telemetry',
    `SELECT participation_id, count(*), min(seq), max(seq) FROM reports WHERE incident_id = '${incidentId}' GROUP BY participation_id`,
  );
  const stored = new Map(
    rows.map(([id, count, min, max]) => [
      id,
      { count: Number(count), min: Number(min), max: Number(max) },
    ]),
  );
  for (const searcher of stoppedRun.searchers) {
    assert.ok(
      searcher.uploaded > 0,
      `${searcher.displayName}: nothing was acknowledged, the check would prove nothing`,
    );
    const row = stored.get(searcher.participationId) ?? { count: 0, min: 0, max: -1 };
    assert.ok(
      row.count >= searcher.uploaded,
      `${searcher.displayName}: ${searcher.uploaded} reports acknowledged but ${row.count} stored`,
    );
    assert.equal(
      row.count,
      row.max - row.min + 1,
      `${searcher.displayName}: the stored sequence has a hole (${row.count} reports, ${row.min}..${row.max})`,
    );
  }
  log(
    `no acknowledged report lost: ${stoppedRun.searchers.reduce((n, s) => n + s.uploaded, 0)} acknowledged, ${[...stored.values()].reduce((n, r) => n + r.count, 0)} stored`,
  );
}

describe('restart and fault isolation (S2-22)', { concurrency: false }, () => {
  before(async () => {
    await Promise.all(SERVICES.map((service) => waitHealthy(service, 120_000)));
  });

  after(async () => {
    // Leave the environment as it was found.
    for (const service of SERVICES) await compose('start', service).catch(() => undefined);
  });

  test(
    'telemetry restarted mid-run: nothing acknowledged is lost and the C2 recovers',
    { timeout: 300_000 },
    () =>
      withRun('telemetry restart', async ({ ids, client, runId }) => {
        const uploadedBefore = uploadedOf(await getRun(runId));
        const recovered = await restart('telemetry');
        log(`telemetry healthy again after the restart`);
        await withinRecovery('the C2 to receive live positions of every searcher', recovered, () =>
          client.freshSince(ids, recovered),
        );
        log(`C2 recovered ${Date.now() - recovered} ms after telemetry`);
        assert.ok(
          uploadedOf(await getRun(runId)) > uploadedBefore,
          'uploads are acknowledged again',
        );
      }),
  );

  test(
    'realtime-gateway restarted mid-run: the C2 reconnects, resyncs and shows no duplicated or missing searcher',
    { timeout: 300_000 },
    () =>
      withRun('gateway restart', async ({ ids, client, incidentId }) => {
        const connectsBefore = client.connects;
        const recovered = await restart('realtime-gateway');
        await withinRecovery(
          'the C2 to reconnect and receive live positions of every searcher',
          recovered,
          () =>
            client.connected &&
            client.connects > connectsBefore &&
            client.freshSince(ids, recovered),
        );
        log(
          `C2 reconnected and recovered ${Date.now() - recovered} ms after the gateway (resyncs: ${client.resyncs})`,
        );
        const snapshot = await telemetrySnapshot(incidentId);
        assert.deepEqual(
          [...client.shown()].sort(),
          snapshot.participants
            .filter((p) => p.position)
            .map((p) => p.participationId)
            .sort(),
          'the C2 shows exactly the searchers of the snapshot',
        );
        assert.equal(new Set(client.shown()).size, ids.length);
      }),
  );

  test(
    'operations restarted mid-run: uploads and the live feed do not notice, and operations is consistent afterwards',
    { timeout: 300_000 },
    () =>
      withRun('operations restart', async ({ ids, client, runId, incidentId }) => {
        await stopService('operations');
        const down = Date.now();
        const uploadedBefore = uploadedOf(await getRun(runId));
        await sleep(8000);
        // NFR-803: the loss of one component does not stop the others.
        assert.ok(
          uploadedOf(await getRun(runId)) > uploadedBefore,
          'telemetry keeps acknowledging uploads while operations is down',
        );
        assert.ok(
          client.freshSince(ids, down),
          'the live feed keeps flowing while operations is down',
        );
        const recovered = await startService('operations');
        const snapshot = await waitFor(
          'the operations snapshot',
          () => operationsSnapshot(incidentId).catch(() => undefined),
          RECOVERY_MS,
          500,
        );
        assert.equal(snapshot.participants.length, ids.length);
        const fresh = await openIncident('E2E after operations restart', 31.7, 35.2);
        assert.equal(fresh.mode, 'exercise');
        await waitFor(
          'the operations outbox to drain',
          async () =>
            (
              await sql(
                'operations',
                'SELECT (SELECT count(*) FROM incident.outbox WHERE sent_at IS NULL) + (SELECT count(*) FROM participation.outbox WHERE sent_at IS NULL)',
              )
            )[0][0] === '0',
          RECOVERY_MS,
          500,
        );
        log(`operations recovered; consistent ${Date.now() - recovered} ms later`);
      }),
  );

  test(
    `NATS stopped for ${NATS_OUTAGE_MS / 1000} s: uploads are acknowledged, events wait in the outbox, the map catches up afterwards`,
    { timeout: 600_000 },
    () =>
      withRun('NATS outage', async ({ ids, client, runId, incidentId }) => {
        await stopService('nats');
        const down = Date.now();
        const uploadedBefore = uploadedOf(await getRun(runId));
        const storedBefore = Number(
          (
            await sql(
              'telemetry',
              `SELECT count(*) FROM reports WHERE incident_id = '${incidentId}'`,
            )
          )[0][0],
        );
        await sleep(NATS_OUTAGE_MS);
        const during = await getRun(runId);
        // NFR-803 AC 1 (adapted): ingestion goes on without the bus.
        assert.ok(
          uploadedOf(during) > uploadedBefore + ids.length,
          'uploads are still acknowledged while NATS is down',
        );
        assert.ok(
          during.searchers.every((s) => s.state === 'running' && s.consecutiveFailures === 0),
          'no searcher saw an error: persist-before-ack does not need the bus (NFR-802)',
        );
        const storedDuring = Number(
          (
            await sql(
              'telemetry',
              `SELECT count(*) FROM reports WHERE incident_id = '${incidentId}'`,
            )
          )[0][0],
        );
        assert.ok(
          storedDuring > storedBefore + ids.length,
          'the acknowledged reports are stored while NATS is down (persist before ack)',
        );
        const waiting = Number(
          (await sql('telemetry', 'SELECT count(*) FROM outbox WHERE sent_at IS NULL'))[0][0],
        );
        assert.ok(waiting > 0, 'the events wait in the transactional outbox');
        log(
          `NATS down ${Math.round((Date.now() - down) / 1000)} s: ${waiting} events waiting in the telemetry outbox`,
        );

        const resyncsBefore = client.resyncs;
        const recovered = await startService('nats');
        await withinRecovery(
          'the C2 to receive live positions of every searcher again',
          recovered,
          () => client.freshSince(ids, recovered),
        );
        log(
          `C2 caught up ${Date.now() - recovered} ms after NATS (resyncs: ${client.resyncs - resyncsBefore})`,
        );
        await waitFor(
          'the telemetry outbox to drain',
          async () =>
            (await sql('telemetry', 'SELECT count(*) FROM outbox WHERE sent_at IS NULL'))[0][0] ===
            '0',
          60_000,
          1000,
        );
        // The picture is complete: the client is at (or past) the sequence of the snapshot and shows the same searchers.
        const snapshot = await telemetrySnapshot(client.incidentId);
        assert.equal(snapshot.participants.filter((p) => p.position).length, ids.length);
        await waitFor(
          'the C2 sequence to reach the snapshot sequence',
          () => client.streams.telemetry.lastSeq >= snapshot.asOfSeq,
          10_000,
          250,
        );
        assert.equal(client.streams.telemetry.failed, false);
      }),
  );
});
