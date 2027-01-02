// End-to-end test of Sprint 16 (S16-07, #459) on the Compose stack, at the API level, with real Keycloak users through the edge gateway:
//  (a) FR-212 AC 3, FR-511 AC 2: the phone number given at registration reaches command;
//  (b) FR-806 AC 3: text added after an SOS reaches the existing alert, without a second one;
//  (c) FR-113 AC 4 and 5: a block ends the participation, which is listed as not checked out until marked; an unblock restores nothing.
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
let walker; // sends an SOS and adds text to it
let blockee; // blocked while in the field
let adminToken;
let incidentId;

const versionOf = async (userId) => {
  const profile = await apiAs(adminToken, 'GET', `/v1/users/${userId}`);
  ok(profile, 200, 'read the user');
  return profile.data.version;
};

const accountability = async () => {
  const result = await c2.call('GET', `/v1/incidents/${incidentId}/accountability`);
  ok(result, 200, 'accountability');
  return result.data.items;
};
const listed = async (user) =>
  (await accountability()).find((item) => item.participationId === user.participationId);

const sosAlerts = async () => {
  const result = await c2.call('GET', `/v1/incidents/${incidentId}/alerts?state=all&limit=200`);
  ok(result, 200, 'alerts');
  return result.data.items.filter((alert) => alert.type === 'sos');
};

/** `telemetry` learns a participation from the events of `operations`, so just after a join it can answer 404. */
async function priorityEvent(user, type, payload) {
  const event = {
    eventId: randomUUID(),
    participationId: user.participationId,
    sourceId: `e2e16-${unique}`,
    sourceType: 'phone',
    deviceTime: new Date().toISOString(),
    type,
    payload,
  };
  const result = await waitFor(
    `the ${type} to be accepted`,
    async () => {
      const answer = await user.call('POST', '/v1/telemetry/priority-events', event);
      return answer.reasonCode === 'participation.not-found' ? undefined : answer;
    },
    60_000,
    1000,
  );
  ok(result, 202, type);
  return event.eventId;
}

before(async () => {
  c2 = await createUser('incident-commander', 'e2e16-c2');
  walker = await createUser(null, 'e2e16-walker');
  blockee = await createUser(null, 'e2e16-blockee');

  const grant = await waitingOutSignInLimit(async () => {
    const result = await passwordGrant(seededAdmin.username, seededAdmin.password);
    if (result.status !== 200) throw new Error(`admin login answered ${result.status}`);
    return result;
  });
  adminToken = grant.body.access_token;
  for (const user of [walker, blockee])
    ok(
      await apiAs(adminToken, 'PUT', `/v1/users/${user.userId}/qualifications`, {
        codes: ['trained'],
        expectedVersion: await versionOf(user.userId),
      }),
      200,
      `qualifications of ${user.username}`,
    );
  // `operations` learns roles, qualifications, and phone numbers from identity events.
  await sleep(15_000);

  const opened = await c2.call('POST', '/v1/incidents', {
    name: `E2E Sprint 16 ${unique}`,
    mode: 'exercise',
    primaryReferencePoint: { lat: LAT, lon: LON },
  });
  ok(opened, 201, 'open incident');
  incidentId = opened.data.incidentId;
  for (const user of [walker, blockee]) {
    const joined = await user.call('POST', `/v1/incidents/${incidentId}/participations`, {
      requestId: randomUUID(),
      dataNoticeAcceptedAt: new Date().toISOString(),
    });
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

describe('Sprint 16: reaching the people', () => {
  it('FR-212 AC 3: command sees the phone number of each searcher who has not checked out', async () => {
    for (const user of [walker, blockee]) {
      const item = await listed(user);
      assert.match(item?.phone ?? '', /^\+97254\d{7}$/, `phone of ${user.username}`);
    }
  });

  it('FR-806 AC 3: text added after an SOS reaches the same alert', async () => {
    const sos = await priorityEvent(walker, 'sos', { text: 'Need help' });
    await waitFor('the SOS alert', async () => (await sosAlerts()).length === 1, 30_000, 500);
    await priorityEvent(walker, 'priority-event-details', {
      detailsForEventId: sos,
      text: 'Behind the ridge',
    });
    const alert = await waitFor(
      'the added text',
      async () => (await sosAlerts()).find((a) => a.addedTexts?.length),
      30_000,
      500,
    );
    assert.deepEqual(
      [alert.text, alert.addedTexts.map((t) => t.text)],
      ['Need help', ['Behind the ridge']],
    );
    assert.equal((await sosAlerts()).length, 1);
  });

  it('FR-113 AC 4 and 5: a block ends the participation until marked, and an unblock restores nothing', async () => {
    ok(
      await apiAs(adminToken, 'POST', `/v1/users/${blockee.userId}/block`, {
        expectedVersion: await versionOf(blockee.userId),
      }),
      200,
      'block',
    );
    const item = await waitFor(
      'the blocked entry',
      async () => {
        const found = await listed(blockee);
        return found?.blocked ? found : undefined;
      },
      30_000,
      500,
    );
    assert.deepEqual([item.state, item.endReason], ['removed', 'blocked']);
    await waitFor(
      'the refusal of the blocked user',
      async () => {
        const answer = await blockee.call(
          'GET',
          `/v1/field/participations/${blockee.participationId}`,
        );
        return answer.status === 403 && answer.reasonCode === 'auth.user-blocked';
      },
      30_000,
      500,
    );

    const snapshot = await c2.call('GET', `/v1/c2/incidents/${incidentId}/operations-snapshot`);
    const { version } = snapshot.data.participants.find(
      (p) => p.participationId === blockee.participationId,
    );
    ok(
      await c2.call('POST', `/v1/participations/${blockee.participationId}/accounted-for`, {
        note: 'Seen at the command post',
        expectedVersion: version,
      }),
      200,
      'accounted for',
    );
    assert.equal(await listed(blockee), undefined);

    ok(
      await apiAs(adminToken, 'POST', `/v1/users/${blockee.userId}/unblock`, {
        expectedVersion: await versionOf(blockee.userId),
      }),
      200,
      'unblock',
    );
    const view = await waitFor(
      'the unblocked user to be served again',
      async () => {
        const answer = await blockee.call(
          'GET',
          `/v1/field/participations/${blockee.participationId}`,
        );
        return answer.status === 200 ? answer.data : undefined;
      },
      30_000,
      500,
    );
    assert.equal(view.participation.state, 'removed');
    assert.equal(await listed(blockee), undefined);
    ok(
      await blockee.call('POST', `/v1/incidents/${incidentId}/participations`, {
        requestId: randomUUID(),
        dataNoticeAcceptedAt: new Date().toISOString(),
      }),
      201,
      'join again after the unblock',
    );
  });
});
