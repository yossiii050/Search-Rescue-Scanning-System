// End-to-end test of Sprint 15 (S15-05, #451) on the Compose stack, at the API level, with real Keycloak users through the edge gateway:
//  (a) FR-613, FR-406: a scanning searcher reads their own coverage, marked as an estimate;
//  (b) FR-1002: nobody else can read it, and a searcher sees none of another's;
//  (c) FR-1008, FR-1009: a removal, a check-out, and the incident-wide disconnect end the read.
// The `it` blocks build on each other and run in order.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { apiAs, passwordGrant, provisionUser, seededAdmin } from '@sar/demo/auth';
import { sleep, waitFor } from '@sar/demo/client';

const unique = Date.now().toString(36);
const LAT = 31.7683;
const LON = 35.2137;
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
let walker; // scans and reads their own coverage
let other; // in the same incident, walks nowhere, then checks out
let leaver; // removed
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

const ownCoverage = (user, participationId = user.participationId) =>
  user.call('GET', `/v1/field/participations/${participationId}/coverage`);

/** `coverage` learns a participation and its owner from the events of `operations`, so just after a join it can answer 404. */
const coverageOf = (user, what, done, timeoutMs = 60_000) =>
  waitFor(
    what,
    async () => {
      const result = await ownCoverage(user);
      return done(result) ? result : undefined;
    },
    timeoutMs,
    1000,
  );
const refusedWith = (user, reasonCode) =>
  coverageOf(user, `the refusal ${reasonCode}`, (r) => r.reasonCode === reasonCode, 30_000);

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
    sourceId: `e2e15-${unique}`,
    sourceType: 'phone',
    precisionClass: 'consumer-gnss',
    sentAt: new Date().toISOString(),
    reports,
  });
  ok(result, 200, `batch of ${user.username}`);
  assert.deepEqual([result.data.acceptedCount, result.data.rejected], [count, []]);
  return result.data;
}

before(async () => {
  c2 = await createUser('incident-commander', 'e2e15-c2');
  walker = await createUser(null, 'e2e15-walker');
  other = await createUser(null, 'e2e15-other');
  leaver = await createUser(null, 'e2e15-leaver');

  const grant = await waitingOutSignInLimit(async () => {
    const result = await passwordGrant(seededAdmin.username, seededAdmin.password);
    if (result.status !== 200) throw new Error(`admin login answered ${result.status}`);
    return result;
  });
  for (const user of [walker, other, leaver]) {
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
    name: `E2E Sprint 15 ${unique}`,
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
  for (const user of [walker, other, leaver]) {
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

describe("Sprint 15: the searcher's map", () => {
  it('FR-613 AC 1: a scanning searcher reads their own coverage, marked as an estimate', async () => {
    await changeState(walker, 'scanning');
    await collecting(walker, 'scanning');
    await walk(walker, 0);
    const answer = await coverageOf(
      walker,
      'the own coverage of the walk',
      (r) => r.status === 200 && r.data.items.length > 0,
    );
    assert.equal(answer.data.isEstimate, true);
    assert.deepEqual(
      [...new Set(answer.data.items.map((item) => item.participationId))],
      [walker.participationId],
    );
  });

  it('FR-1002: nobody else reads it, and another searcher sees none of it', async () => {
    for (const user of [other, c2]) {
      const stolen = await ownCoverage(user, walker.participationId);
      assert.deepEqual(
        [stolen.status, stolen.reasonCode],
        [404, 'participation.not-found'],
        `the walker's coverage asked by ${user.username}`,
      );
    }
    const own = await coverageOf(other, 'the own answer', (r) => r.status === 200);
    assert.deepEqual(own.data.items, []);
  });

  it('FR-1009: a removal ends the read', async () => {
    const { participation } = await fieldViewOf(leaver);
    ok(
      await c2.call('POST', `/v1/participations/${leaver.participationId}/remove`, {
        expectedVersion: participation.version,
      }),
      200,
      'remove',
    );
    await refusedWith(leaver, 'participation.terminal');
  });

  it('FR-1009: a check-out ends the read', async () => {
    await changeState(other, 'checked-out');
    await refusedWith(other, 'participation.terminal');
  });

  it('FR-1008: the incident-wide disconnect ends the read', async () => {
    const current = (await c2.call('GET', `/v1/incidents/${incidentId}`)).data.incident;
    ok(
      await c2.call('POST', `/v1/incidents/${incidentId}/disconnect`, {
        expectedVersion: current.version,
      }),
      200,
      'disconnect',
    );
    const refused = await refusedWith(walker, 'incident.disconnected');
    assert.equal(refused.status, 422);
  });
});

/**
 * Waits until `telemetry` answers with the collection mode, then long enough that a whole walk (4 s back from now) lies inside the
 * window: a report from before the window is rejected, or belongs to the window before it.
 */
async function collecting(user, mode) {
  await waitFor(
    `the ${mode} collection mode`,
    async () => (await downlinkOf(user)).collection.mode === mode,
    30_000,
    500,
  );
  await sleep(6000);
}
