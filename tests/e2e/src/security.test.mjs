// Security end-to-end tests of Sprint 4 (S4-17) on the stack of `docker compose --profile services up`, tokens through the edge gateway origin:
//  (a) every operation of every OpenAPI spec without a token and with an under-privileged token is rejected and changes no state;
//  (b) how long a role assignment, a revocation, and a block take to reach a second session over REST and over the hub (NFR-104, p95 <= 10 s);
//  (c) the logs of the services and the databases hold no credential and no token (NFR-602).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { before, describe, it } from 'node:test';
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import {
  apiAs,
  completeFirstLogin,
  passwordGrant,
  refreshGrant,
  registerUser,
  seededAdmin,
  userIdOf,
} from '@sar/demo/auth';
import { api, edgeUrl, openIncident, sleep } from '@sar/demo/client';
import {
  databaseDumps,
  instantiate,
  SecretSet,
  serviceLogs,
  specOperationCount,
  specOperations,
  statistics,
  stateOfDatabases,
} from './security-lib.mjs';

const repetitions = Number(process.env.E2E_SECURITY_REPETITIONS ?? 50);
const budgetMs = 10_000;
const secrets = new SecretSet();
const unique = Date.now().toString(36);
const phone = () => `+97254${String(Math.floor(1000000 + Math.random() * 8999999))}`;
const password = `Security-Pass-${unique}-1`;

/** A password login through the edge gateway; a 429 of the login rate limit (NFR-604) is waited out. */
async function login(username, pw) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const grant = await passwordGrant(username, pw);
    if (grant.status === 429) {
      await sleep(5_000);
      continue;
    }
    assert.equal(grant.status, 200, `login of ${username} answered ${grant.status}`);
    secrets.addToken(`access token of ${username}`, grant.body.access_token);
    secrets.addToken(`refresh token of ${username}`, grant.body.refresh_token);
    return grant.body;
  }
  throw new Error(`login of ${username} stayed rate limited`);
}

let adminToken;
let adminTokenAt = 0;

/** The administrator's access token lives 5 minutes: it is renewed when it is older than 3. */
async function renewAdminToken() {
  if (Date.now() - adminTokenAt < 180_000) return;
  adminToken = (await login(seededAdmin.username, seededAdmin.password)).access_token;
  adminTokenAt = Date.now();
}
let incident;
let participation;

before(async () => {
  const id = await userIdOf(seededAdmin.username);
  assert.ok(id, 'the seeded administrator exists (run the stack first)');
  secrets.add('administrator password', seededAdmin.password);
  await completeFirstLogin(id, seededAdmin.password);
  await renewAdminToken();
  incident = (await openIncident(`Security ${unique}`, 31.7683, 35.2137)).incidentId;
  secrets.add('registered user password', password);
  // A real participation, so that a request that wrongly passed authorization would find its target and change something.
  const created = await api('POST', `/v1/incidents/${incident}/simulated-participations`, {
    requestId: crypto.randomUUID(),
    displayName: 'Security target',
  });
  participation = created.participationId ?? created.id;
  assert.ok(participation, 'a participation to aim at');
});

describe('(a) every endpoint of every spec', () => {
  // Operations a Casual user may reach (authenticated only, or a capability of the Casual bundle). The body is empty, so nothing is written.
  const allowedForCasual = new Set([
    'GET /v1/me',
    'POST /v1/telemetry/batches',
    // Casual holds subjects.view.basic (the non-sensitive subject data, FR-1006).
    'GET /v1/incidents/{incidentId}/subjects',
    'GET /v1/subjects/{subjectId}/photo',
    // Sprint 8 field flow (ICD-004 section 1.21): Casual holds incidents.join and scan.operate. With the empty body the POSTs answer 400,
    // and a participation the caller does not own answers 404, so nothing is written or revealed (S9-01).
    'GET /v1/field/incidents',
    'POST /v1/incidents/{incidentId}/participations',
    'GET /v1/field/participations/{participationId}',
    'POST /v1/participations/{participationId}/state',
    // Sprint 12 (FR-310): the invited participant answers; the empty body answers 400 before anything is read.
    'POST /v1/team-invitations/{invitationId}/response',
  ]);
  // The Team Leader's operations (ICD-004 section 1.22, Sprint 11): held by appointment, not by a bundle. For a participation the caller does not
  // own, the case tried here, they answer exactly 404 participation.not-found, so that existence is not revealed.
  const leaderOnly = new Set([
    'GET /v1/field/participations/{participationId}/roster',
    'GET /v1/field/participations/{participationId}/join-requests',
    'POST /v1/field/participations/{participationId}/join-requests/{requestParticipationId}/approve',
    'POST /v1/field/participations/{participationId}/join-requests/{requestParticipationId}/reject',
    'PUT /v1/field/participations/{participationId}/task-distribution',
    'GET /v1/field/participations/{participationId}/invitable-participants',
    'POST /v1/field/participations/{participationId}/invitations',
  ]);
  // Operations of later sprints that no service serves yet (priority events and the downlink): they answer 404 and never 2xx.
  const notYetServed = new Set([
    'POST /v1/telemetry/priority-events',
    'GET /v1/telemetry/downlink',
    'POST /v1/telemetry/downlink/ack',
  ]);

  it('rejects a missing, a malformed, and an under-privileged token for 100% of the operations and changes no state', async () => {
    const casualName = `casual-${unique}`;
    await registerUser(casualName, 'Security Casual', phone(), password);
    const casual = (await login(casualName, password)).access_token;
    await apiAs(casual, 'GET', '/v1/me'); // provisions the profile before the state is measured
    const operations = specOperations();
    assert.equal(
      operations.length,
      specOperationCount(),
      'every operationId of the specs was parsed',
    );
    const ids = {
      incidentId: incident,
      participationId: participation,
      userId: await userIdOf(casualName),
    };

    const before = await stateOfDatabases();
    const failures = [];
    for (const { method, path } of operations) {
      const key = `${method} ${path}`;
      const body = ['POST', 'PUT', 'PATCH'].includes(method) ? {} : undefined;
      const url = instantiate(path, ids);
      const none = await apiAs(null, method, url, body);
      const malformed = await apiAs('not-a-token', method, url, body);
      const under = await apiAs(casual, method, url, body);
      if (notYetServed.has(key)) {
        for (const r of [none, malformed, under])
          if (r.status >= 200 && r.status < 300) failures.push(`${key}: served with ${r.status}`);
        continue;
      }
      if (none.status !== 401) failures.push(`${key} without a token: ${none.status}`);
      if (malformed.status !== 401)
        failures.push(`${key} with a malformed token: ${malformed.status}`);
      if (leaderOnly.has(key)) {
        if (under.status !== 404 || under.reasonCode !== 'participation.not-found')
          failures.push(`${key} with a Casual token: ${under.status} ${under.reasonCode ?? ''}`);
      } else if (allowedForCasual.has(key)) {
        if (under.status === 401 || under.status === 403)
          failures.push(`${key} with a Casual token: ${under.status}`);
      } else if (under.status !== 403 || under.reasonCode !== 'auth.capability-missing') {
        failures.push(`${key} with a Casual token: ${under.status} ${under.reasonCode ?? ''}`);
      }
    }

    assert.deepEqual(failures, []);
    assert.deepEqual(
      await stateOfDatabases(),
      before,
      'a rejected request changed a table (its fingerprint differs)',
    );
    console.log(
      `[security] (a) ${operations.length} operations of ${new Set(operations.map((o) => o.spec)).size} specs rejected without a token and with a Casual token; state unchanged`,
    );
  });
});

describe('(b) permission propagation (NFR-104)', () => {
  const timeout = 15_000;
  const roleOf = async (userId, roles) => {
    const user = (await apiAs(adminToken, 'GET', `/v1/users/${userId}`)).data;
    return apiAs(adminToken, 'PUT', `/v1/users/${userId}/roles`, {
      roles,
      expectedVersion: user.version,
    });
  };

  /** The time until `probe` returns true, polled every 50 ms from `started`. */
  async function until(started, probe) {
    while (Date.now() - started < timeout) {
      if (await probe()) return Date.now() - started;
      await sleep(50);
    }
    return timeout;
  }

  /** Connects to the hub; a refusal (a block or an unblock that has not reached the gateway yet) is retried for up to 10 s. */
  async function connect(token) {
    const connection = new HubConnectionBuilder()
      .withUrl(`${edgeUrl}/hubs/c2`, { accessTokenFactory: () => token })
      .configureLogging(LogLevel.None)
      .build();
    const state = { closed: false, reason: '' };
    connection.onclose((error) => {
      state.closed = true;
      state.reason = error?.message ?? '';
    });
    for (const deadline = Date.now() + 10_000; ; ) {
      try {
        await connection.start();
        return { connection, state };
      } catch (error) {
        if (Date.now() > deadline) throw error;
        await sleep(100);
      }
    }
  }

  const subscribes = async (connection) => {
    try {
      await connection.invoke('subscribeIncident', incident);
      return true;
    } catch {
      return false;
    }
  };

  it(`measures ${repetitions} repetitions of assignment, block, and revocation on REST and the hub`, async () => {
    const username = `propagation-${unique}`;
    const userId = await registerUser(username, `Propagation ${unique}`, phone(), password);
    const results = {
      assign: { rest: [], hub: [] },
      revoke: { rest: [], hub: [] },
      block: { rest: [], hub: [] },
    };
    const snapshot = `/v1/c2/incidents/${incident}/operations-snapshot`;
    await apiAs((await login(username, password)).access_token, 'GET', '/v1/me'); // provisions the profile

    for (let i = 0; i < repetitions; i += 1) {
      const iterationStart = Date.now();
      await renewAdminToken();
      // Assignment: a user without a role has a hub connection (it may connect, not subscribe) and a token.
      let session = await login(username, password);
      let hub = await connect(session.access_token);
      assert.equal(await subscribes(hub.connection), false, 'a Casual user cannot subscribe');
      assert.equal((await apiAs(session.access_token, 'GET', snapshot)).status, 403);
      let t0 = Date.now();
      assert.equal((await roleOf(userId, ['c2-operator'])).status, 200);
      const [assignRest, assignHub] = await Promise.all([
        until(t0, async () => (await apiAs(session.access_token, 'GET', snapshot)).status === 200),
        until(t0, () => subscribes(hub.connection)),
      ]);
      results.assign.rest.push(assignRest);
      results.assign.hub.push(assignHub);

      // Block: the same session is thrown out of REST and the hub.
      t0 = Date.now();
      const version = (await apiAs(adminToken, 'GET', `/v1/users/${userId}`)).data.version;
      assert.equal(
        (await apiAs(adminToken, 'POST', `/v1/users/${userId}/block`, { expectedVersion: version }))
          .status,
        200,
      );
      const [blockRest, blockHub] = await Promise.all([
        until(
          t0,
          async () =>
            (await apiAs(session.access_token, 'GET', snapshot)).reasonCode === 'auth.user-blocked',
        ),
        until(t0, () => hub.state.closed),
      ]);
      results.block.rest.push(blockRest);
      results.block.hub.push(blockHub);
      assert.match(hub.state.reason, /session\.revoked/, 'the hub closes with session.revoked');
      await hub.connection.stop();
      const unblockVersion = (await apiAs(adminToken, 'GET', `/v1/users/${userId}`)).data.version;
      assert.equal(
        (
          await apiAs(adminToken, 'POST', `/v1/users/${userId}/unblock`, {
            expectedVersion: unblockVersion,
          })
        ).status,
        200,
      );

      // Revocation: a fresh session of the operator loses the role.
      session = await login(username, password);
      hub = await connect(session.access_token);
      assert.equal(await subscribes(hub.connection), true, 'the operator subscribes');
      t0 = Date.now();
      assert.equal((await roleOf(userId, [])).status, 200);
      const [revokeRest, revokeHub] = await Promise.all([
        until(
          t0,
          async () =>
            (await apiAs(session.access_token, 'GET', snapshot)).reasonCode ===
            'auth.capability-missing',
        ),
        until(t0, () => hub.state.closed),
      ]);
      results.revoke.rest.push(revokeRest);
      results.revoke.hub.push(revokeHub);
      await hub.connection.stop();
      await refreshGrant(session.refresh_token); // tidy: the token is not used again

      // Pace the logins (the login rate limit of the edge gateway is 30 per minute and source, NFR-604).
      await sleep(Math.max(0, 4_500 - (Date.now() - iterationStart)));
    }

    const summary = Object.fromEntries(
      Object.entries(results).map(([change, channels]) => [
        change,
        Object.fromEntries(
          Object.entries(channels).map(([channel, values]) => [channel, statistics(values)]),
        ),
      ]),
    );
    console.log(
      `[security] (b) propagation in ms (n = ${repetitions}): ${JSON.stringify(summary)}`,
    );
    if (process.env.E2E_WRITE_RESULTS === '1')
      writeFileSync(
        fileURLToPath(
          new URL('../../../docs/performance/permission-propagation.json', import.meta.url),
        ),
        `${JSON.stringify(
          {
            measuredAt: new Date().toISOString(),
            commit: execFileSync('git', ['rev-parse', '--short', 'HEAD']).toString().trim(),
            environment: process.env.E2E_ENVIRONMENT ?? 'unspecified',
            repetitions,
            budgetMs,
            summary,
          },
          null,
          2,
        )}\n`,
      );
    for (const [change, channels] of Object.entries(summary))
      for (const [channel, stats] of Object.entries(channels))
        assert.ok(
          stats.p95 <= budgetMs,
          `${change} on ${channel}: p95 ${stats.p95} ms exceeds ${budgetMs} ms`,
        );
  });
});

describe('(c) no credential or token in logs and databases (NFR-602)', () => {
  it('finds none in the logs of the services and in the data of the service databases', async () => {
    assert.ok(secrets.size > 20, `the scan knows ${secrets.size} secrets`);
    // Positive control: the scan finds a planted secret, and the dump it reads really holds the data of this run.
    const planted = new SecretSet();
    const canary = `canary-${crypto.randomUUID()}`;
    planted.add('planted', canary);
    assert.deepEqual(
      planted.findIn(`a log line with ${canary} inside`),
      ['planted'],
      'the scan finds a planted secret',
    );
    assert.deepEqual(planted.findIn('a clean log line'), [], 'no false positive');
    const sources = [...(await serviceLogs()), ...(await databaseDumps())];
    assert.ok(
      sources.find((s) => s.source === 'database identity')?.text.includes(`Propagation ${unique}`),
      "the identity dump holds this run's data",
    );
    const findings = [];
    for (const { source, text } of sources) {
      assert.ok(text.length > 0, `${source} is empty`);
      for (const label of secrets.findIn(text)) findings.push(`${label} in ${source}`);
    }
    assert.deepEqual(findings, []);
    console.log(
      `[security] (c) ${secrets.size} credentials and token parts searched in the logs and databases: none found`,
    );
  });
});
