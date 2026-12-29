// End-to-end test of Sprint 13 (S13-07) on the Compose stack, at the API level, with real Keycloak users through the edge gateway:
//  (a) FR-515, FR-211 AC 4 (S13-03): after the disconnect the searcher's reports are still accepted and add no coverage;
//  (b) FR-1008 (S13-02): the disconnect reaches the device's downlink (time recorded against NFR-103), joins are refused, field data is
//      withheld, and check-out keeps working;
//  (c) FR-319 AC 1, FR-1009 (S13-04): a removed participant's device is told to purge.
// The `it` blocks build on each other and run in order.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { apiAs, passwordGrant, provisionUser, seededAdmin } from '@sar/demo/auth';
import { sleep, waitFor } from '@sar/demo/client';

const unique = Date.now().toString(36);
const LAT = 31.7683;
const LON = 35.2137;
/** NFR-103: a critical C2-to-field message reaches a connected device within 5 seconds (95th percentile). */
const NFR_103_MS = 5000;

const ok = (result, status, what) =>
  assert.equal(result.status, status, `${what}: ${result.status} ${result.reasonCode ?? ''}`);

/** The edge allows 30 sign-ins per minute, and the suites before this one in the same stack use some of them. */
async function waitingOutSignInLimit(action) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (attempt >= 5 || !/answered 429/.test(error.message)) throw error;
      await sleep(15_000);
    }
  }
}

async function createUser(role, label) {
  const user = await waitingOutSignInLimit(() => provisionUser(role, label));
  const token = await waitingOutSignInLimit(() => user.token());
  return { ...user, call: (method, path, body) => apiAs(token, method, path, body) };
}

let c2; // incident commander
let searcher; // trained, scans, and is disconnected
let leaver; // trained, removed before the disconnect
let latecomer; // never joins
let incidentId;

const join = (user) =>
  user.call('POST', `/v1/incidents/${incidentId}/participations`, {
    requestId: randomUUID(),
    dataNoticeAcceptedAt: new Date().toISOString(),
  });
const fieldViewOf = async (user) => {
  const result = await user.call('GET', `/v1/field/participations/${user.participationId}`);
  ok(result, 200, `field view of ${user.username}`);
  return result.data;
};
const changeState = async (user, targetState) => {
  const { participation } = await fieldViewOf(user);
  ok(
    await user.call('POST', `/v1/participations/${user.participationId}/state`, {
      targetState,
      expectedVersion: participation.version,
    }),
    200,
    `${targetState} by ${user.username}`,
  );
};

/**
 * The queue of a participation. `telemetry` learns a participation from the events of `operations`, so just after a join it
 * can still answer 404: that reads as an empty queue, and the caller keeps waiting.
 */
const downlinkOf = async (user) => {
  const result = await user.call(
    'GET',
    `/v1/telemetry/downlink?participationId=${user.participationId}&afterSeq=0`,
  );
  if (result.status === 404 && result.reasonCode === 'participation.not-found')
    return { messages: [], collection: {} };
  ok(result, 200, `downlink of ${user.username}`);
  return result.data;
};
/** Polls like a connected device, fast enough for the latency figure to mean something. */
const received = (user, type, timeoutMs = 30_000) =>
  waitFor(
    `the ${type} message`,
    async () => (await downlinkOf(user)).messages.find((m) => m.type === type),
    timeoutMs,
    250,
  );

let reportSeq = 0;
/** A walk of a few reports ending now, 2 m and 1 s apart: faster than 10 km/h is not counted as searching (ADR-0018). */
async function walk(user, northFromM) {
  const count = 5;
  const reports = Array.from({ length: count }, (_, i) => ({
    seq: ++reportSeq,
    deviceTime: new Date(Date.now() - (count - 1 - i) * 1000).toISOString(),
    lat: LAT + (northFromM + i * 2) / 111_320,
    lon: LON,
    horizontalAccuracyM: 5,
  }));
  const result = await user.call('POST', '/v1/telemetry/batches', {
    batchId: randomUUID(),
    participationId: user.participationId,
    sourceId: `e2e13-${unique}`,
    sourceType: 'phone',
    precisionClass: 'consumer-gnss',
    sentAt: new Date().toISOString(),
    reports,
  });
  ok(result, 200, `batch of ${user.username}`);
  assert.deepEqual([result.data.acceptedCount, result.data.rejected], [count, []]);
  return result.data;
}

const coverageItems = async () => {
  const result = await c2.call('GET', `/v1/c2/incidents/${incidentId}/coverage-snapshot`);
  ok(result, 200, 'coverage snapshot');
  return result.data.items.filter((item) => item.participationId === searcher.participationId);
};

before(async () => {
  c2 = await createUser('incident-commander', 'e2e13-c2');
  searcher = await createUser(null, 'e2e13-searcher');
  leaver = await createUser(null, 'e2e13-leaver');
  latecomer = await createUser(null, 'e2e13-latecomer');

  const grant = await waitingOutSignInLimit(async () => {
    const result = await passwordGrant(seededAdmin.username, seededAdmin.password);
    if (result.status !== 200) throw new Error(`admin login answered ${result.status}`);
    return result;
  });
  for (const user of [searcher, leaver]) {
    const profile = await apiAs(grant.body.access_token, 'GET', `/v1/users/${user.userId}`);
    ok(profile, 200, `read ${user.username}`);
    ok(
      await apiAs(grant.body.access_token, 'PUT', `/v1/users/${user.userId}/qualifications`, {
        codes: ['trained'],
        expectedVersion: profile.data.version,
      }),
      200,
      `qualifications of ${user.username}`,
    );
  }
  // `operations` learns roles and qualifications from identity events, and a join cannot be repeated.
  await sleep(15_000);

  const opened = await c2.call('POST', '/v1/incidents', {
    name: `E2E Sprint 13 ${unique}`,
    mode: 'exercise',
    primaryReferencePoint: { lat: LAT, lon: LON },
  });
  ok(opened, 201, 'open incident');
  incidentId = opened.data.incidentId;
  ok(
    await c2.call('PUT', `/v1/incidents/${incidentId}/search-area`, {
      shape: { type: 'circle', radiusM: 500 },
      expectedVersion: opened.data.version,
    }),
    200,
    'set the search area',
  );
  for (const user of [searcher, leaver]) {
    const joined = await join(user);
    ok(joined, 201, `join of ${user.username}`);
    user.participationId = joined.data.participationId;
  }
});

after(async () => {
  if (!incidentId) return;
  const current = (await c2.call('GET', `/v1/incidents/${incidentId}`)).data.incident;
  const ended = await c2.call('POST', `/v1/incidents/${incidentId}/end-search`, {
    expectedVersion: current.version,
  });
  await c2.call('POST', `/v1/incidents/${incidentId}/close`, {
    outcome: 'exercise',
    override: { reason: 'End of the end-to-end test' },
    expectedVersion: ended.data.version,
  });
});

describe("Sprint 13: command's safety controls", () => {
  it('FR-319 AC 1: a removed participant’s device is told to purge', async () => {
    // The removal is timed from a device that `telemetry` already serves.
    await waitFor(
      'the downlink of the leaver',
      async () => (await downlinkOf(leaver)).collection.mode,
      30_000,
      500,
    );
    const { participation } = await fieldViewOf(leaver);
    const started = Date.now();
    ok(
      await c2.call('POST', `/v1/participations/${leaver.participationId}/remove`, {
        expectedVersion: participation.version,
      }),
      200,
      'remove',
    );
    await received(leaver, 'participation-removed');
    console.log(`removal to device: ${Date.now() - started} ms (NFR-103: ${NFR_103_MS} ms)`);
  });

  it('FR-608: a scanning searcher adds coverage', async () => {
    await changeState(searcher, 'scanning');
    await collecting('scanning');
    await walk(searcher, 0);
    await waitFor(
      'the coverage of the walk',
      async () => (await coverageItems()).length > 0,
      60_000,
    );
  });

  it('FR-1008: the disconnect reaches the device and closes the field', async (t) => {
    const current = (await c2.call('GET', `/v1/incidents/${incidentId}`)).data.incident;
    const started = Date.now();
    const disconnected = await c2.call('POST', `/v1/incidents/${incidentId}/disconnect`, {
      expectedVersion: current.version,
    });
    ok(disconnected, 200, 'disconnect');
    await received(searcher, 'incident-disconnect');
    const elapsed = Date.now() - started;
    t.diagnostic(`disconnect to device: ${elapsed} ms (NFR-103: ${NFR_103_MS} ms)`);
    console.log(`disconnect to device: ${elapsed} ms (NFR-103: ${NFR_103_MS} ms)`);
    assert.ok(elapsed <= NFR_103_MS, `the disconnect took ${elapsed} ms (NFR-103)`);

    const refused = await join(latecomer);
    assert.deepEqual(
      [refused.status, refused.reasonCode],
      [422, 'incident.not-accepting-joins'],
      'join after the disconnect',
    );
    const view = await fieldViewOf(searcher);
    assert.deepEqual(
      [view.fieldDataAvailable, 'searchArea' in view.incident, view.team],
      [false, false, undefined],
    );
  });

  it('FR-515: safety tracking takes reports and adds no coverage', async () => {
    await collecting('safety');
    await walk(searcher, 200);
    await sleep(15_000); // several times the coverage latency of NFR-105
    const items = await coverageItems();
    assert.ok(items.length > 0, 'the coverage of the scanning walk stays');
    const north = LAT + 150 / 111_320; // between the two walks
    assert.equal(
      items.some((item) => maxLat(item) > north),
      false,
      'the safety walk is not covered',
    );
  });

  it('FR-1008 AC 3: check-out ends the safety tracking', async () => {
    await changeState(searcher, 'checked-out');
    await waitFor(
      'the collection to stop',
      async () => (await downlinkOf(searcher)).collection.mode !== 'safety',
      30_000,
      500,
    );
  });
});

/**
 * Waits until `telemetry` answers with the collection mode, then long enough that a whole walk (4 s back from now) lies inside the
 * window: a report from before the window is rejected, or belongs to the window before it.
 */
async function collecting(mode) {
  await waitFor(
    `the ${mode} collection mode`,
    async () => (await downlinkOf(searcher)).collection.mode === mode,
    30_000,
    500,
  );
  await sleep(6000);
}

/** The northernmost latitude of a coverage polygon or multipolygon. */
function maxLat(item) {
  return Math.max(...item.geometry.coordinates.flat(Infinity).filter((_, i) => i % 2 === 1));
}
