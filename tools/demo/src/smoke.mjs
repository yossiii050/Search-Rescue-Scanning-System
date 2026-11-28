#!/usr/bin/env node
// End-to-end smoke test (S2-20 AC 2, S3-16 AC 2): simulator -> telemetry -> bus -> realtime-gateway -> C2 hub, the snapshots, and
// the coverage path simulator -> telemetry -> coverage -> bus -> realtime-gateway -> hub (coverage snapshot and `coverage.updated.v1`).
// Needs the stack of `docker compose --profile services up`. Exits non-zero with the reason when something is missing.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  api,
  connectHub,
  coverageSnapshot,
  getRun,
  openIncident,
  operationsSnapshot,
  startRun,
  stopRun,
  telemetrySnapshot,
  waitFor,
} from './client.mjs';
import { apiAs, decode, pkceLogin, registerUser } from './auth.mjs';

const count = Number(process.env.SMOKE_COUNT ?? 5);
const within = Number(process.env.SMOKE_TIMEOUT_MS ?? 10_000);
const log = (message) => console.log(`[smoke] ${message}`);

// Login (S4-16 AC 2): a registered user logs in with PKCE (`field-test`) through the hosted page, `/v1/me` provisions the profile as Casual, and
// calls without a token or with a token the services do not accept are rejected.
{
  const name = `smoke-${Date.now().toString(36)}`;
  const id = await registerUser(
    name,
    'Smoke User',
    `+97253${String(Math.floor(1000000 + Math.random() * 8999999))}`,
    'Smoke-Pass-Correct-1',
  );
  const tokens = await pkceLogin(name, 'Smoke-Pass-Correct-1');
  assert.equal(
    decode(tokens.access_token).sub,
    id,
    'the token is the token of the registered user',
  );
  const me = await apiAs(tokens.access_token, 'GET', '/v1/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.trustLevel, 'casual');
  assert.equal(
    (await apiAs(null, 'GET', '/v1/me')).status,
    401,
    'an unauthenticated call is rejected',
  );
  assert.equal(
    (await apiAs('not-a-token', 'GET', '/v1/me')).status,
    401,
    'a malformed token is rejected',
  );
  const denied = await apiAs(tokens.access_token, 'POST', '/v1/incidents', {
    name: 'x',
    mode: 'exercise',
    primaryReferencePoint: { lat: 31, lon: 35 },
  });
  assert.equal(denied.status, 403, 'a Casual user may not open an incident');
  log(`login: PKCE login, /v1/me (Casual), unauthenticated 401, Casual 403 ${denied.reasonCode}`);
}

const incident = await openIncident('Smoke test', 31.7683, 35.2137);
log(`incident ${incident.incidentId} opened (${incident.mode})`);

// Incident management (S5-19 AC 2): the incident is in the log, a subject with sensitive fields is stored in the vault (the 404 right after creating
// the subject is the catch-up of ADR-0022 rule 5), and the log names the changed fields and nothing else. The development principal is the Exercise Controller.
{
  const subject = await api('POST', `/v1/incidents/${incident.incidentId}/subjects`, {
    displayLabel: 'Smoke subject',
    requestId: randomUUID(),
  });
  const stored = await waitFor(
    'the vault to accept the sensitive fields',
    () =>
      api('PUT', `/v1/subjects/${subject.subjectId}/sensitive`, {
        sensitiveBackground: 'Fictional smoke background',
        contacts: [{ name: 'Fictional contact', phone: '+972500000009' }],
        expectedVersion: 0,
      }).catch((error) => {
        if (error.status === 404) return undefined;
        throw error;
      }),
    within,
  );
  assert.equal(stored.version, 1);
  const read = await api('GET', `/v1/subjects/${subject.subjectId}/sensitive`);
  assert.equal(read.sensitiveBackground, 'Fictional smoke background');
  const entries = await waitFor(
    'the log with the incident, the subject, and the sensitive change',
    async () => {
      const page = await api('GET', `/v1/incidents/${incident.incidentId}/log?limit=100`);
      const types = new Set(page.items.map((e) => e.type));
      return ['incident-opened', 'subject-added', 'subject-sensitive-fields-changed'].every((t) =>
        types.has(t),
      )
        ? page.items
        : undefined;
    },
    within,
  );
  assert.ok(
    !JSON.stringify(entries).includes('Fictional smoke background'),
    'no sensitive value in the log',
  );
  log(
    `incident management: subject with sensitive fields in the vault, log has ${entries.length} entries, none with a value`,
  );
}

const heard = new Map(); // participationId -> number of position messages
let resync = 0;
let coverageUpdated = 0;
let coverageSeq = 0; // the coverage messages arrive in ascending sequence (ICD-002 section 1)
let coverageOutOfOrder = false;
const { connection, subscribed } = await connectHub(incident.incidentId, (message) => {
  if (message.type === 'participant.positions.v1') {
    for (const item of message.data.items)
      heard.set(item.participationId, (heard.get(item.participationId) ?? 0) + 1);
  } else if (message.type === 'coverage.updated.v1' || message.type === 'coverage.gaps.v1') {
    if (message.type === 'coverage.updated.v1') coverageUpdated += 1;
    if (message.seq <= coverageSeq) coverageOutOfOrder = true;
    coverageSeq = message.seq;
  } else if (message.type === 'stream.resync-required.v1') {
    resync += 1;
  }
});
assert.ok(subscribed.serverTime, 'subscribeIncident returns serverTime');
log('hub connected and subscribed');

let runId;
let failure;
try {
  const run = await startRun({
    incidentId: incident.incidentId,
    count,
    seed: 7,
    area: { lat: 31.7683, lon: 35.2137, radiusM: 400 },
    samplingIntervalSec: 0.5,
    uploadIntervalSec: 1,
  });
  runId = run.runId;
  assert.equal(run.searchers.length, count, 'the run has the requested searchers');
  const ids = new Set(run.searchers.map((s) => s.participationId));
  const started = Date.now();
  const left = () => Math.max(0, within - (Date.now() - started)); // one deadline for both checks (AC 2: within 10 s)

  const participants = await waitFor(
    `${count} simulated participants with a position in the telemetry snapshot`,
    async () => {
      // The read model of telemetry learns about the incident from the bus: a 404 right after opening it is eventual consistency.
      const snapshot = await telemetrySnapshot(incident.incidentId).catch((error) => {
        if (error.status === 404) return { participants: [] };
        throw error;
      });
      const positioned = snapshot.participants.filter((p) => p.position !== undefined);
      return positioned.length >= count ? snapshot.participants : undefined;
    },
    left(),
  );
  log(
    `telemetry snapshot: ${participants.length} participants with positions after ${Date.now() - started} ms`,
  );

  await waitFor(
    `position messages on the hub for ${count} participants`,
    () => [...ids].every((id) => heard.has(id)),
    left(),
  );
  log(`hub: positions received for ${heard.size} participants after ${Date.now() - started} ms`);

  // Coverage (S3-16 AC 2): a non-empty snapshot and a coverage.updated.v1 on the hub, within the same deadline of the first reports.
  const coverage = await waitFor(
    'a non-empty coverage snapshot',
    async () => {
      const snapshot = await coverageSnapshot(incident.incidentId).catch((error) => {
        if (error.status === 404) return undefined; // the read model learns about the incident from the bus
        throw error;
      });
      return snapshot && snapshot.items.length > 0 ? snapshot : undefined;
    },
    left(),
  );
  assert.ok(coverage.stats.isEstimate, 'coverage is an estimate (FR-610)');
  assert.ok(coverage.stats.searchArea.coveredPct > 0, 'the coverage percentage is positive');
  log(
    `coverage snapshot: ${coverage.items.length} items, ${coverage.stats.searchArea.coveredPct.toFixed(2)} % after ${Date.now() - started} ms`,
  );
  await waitFor('coverage.updated.v1 on the hub', () => coverageUpdated > 0, left());
  log(`hub: coverage.updated.v1 received after ${Date.now() - started} ms`);

  const operations = await operationsSnapshot(incident.incidentId);
  assert.equal(operations.incident.mode, 'exercise');
  assert.equal(
    operations.participants.filter((p) => p.isSimulated && p.state === 'scanning').length,
    count,
  );
  log(`operations snapshot: ${operations.participants.length} simulated participants scanning`);
} catch (error) {
  failure = error;
}

// Cleanup never hides the first failure and always closes the hub, so the process can end.
try {
  if (runId) {
    const stopped = await stopRun(runId);
    log(`run stopped: ${stopped.state}`);
    const after = await operationsSnapshot(incident.incidentId);
    assert.ok(
      after.participants.every((p) => p.state === 'checked-out'),
      'stopping checks out the participations',
    );
    log('all participations checked out');
    assert.equal((await getRun(runId)).checkOutFailures, undefined);
  }
} catch (error) {
  failure ??= error;
}
await connection.stop().catch(() => undefined);

if (failure === undefined && coverageOutOfOrder)
  failure = new Error('coverage messages did not arrive in ascending sequence');
if (failure === undefined && resync !== 0)
  failure = new Error('stream.resync-required.v1 was sent in a calm run');
if (failure) {
  console.error(`[smoke] FAILED: ${failure.message}`);
  process.exit(1);
}
log('OK');
