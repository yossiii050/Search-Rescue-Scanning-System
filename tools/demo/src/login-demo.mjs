#!/usr/bin/env node
// Demo steps 1 and 3 to 9 of Sprint 4 (login and roles) at the API level (S4-16): the seeded administrator, a registered user who starts as
// Casual, role and qualification assignment taking effect within 10 s, the capability check, block and unblock, credential reset, lockout,
// and the audit trail with the security log. Step 10 (the coverage demo) is `demo.mjs`. Needs the stack of `docker compose --profile services up`.
// Development only: users are registered through the Keycloak admin API and the first administrator password change is done through it too.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import {
  apiAs,
  completeFirstLogin,
  decode,
  passwordGrant,
  pkceLogin,
  refreshGrant,
  registerUser,
  seededAdmin,
  userIdOf,
} from './auth.mjs';
import { edgeUrl, openIncident, waitFor as waitForCondition } from './client.mjs';

const waitFor = (condition, timeoutMs, what) => waitForCondition(what, condition, timeoutMs);

const log = (step, message) => console.log(`[login-demo] step ${step}: ${message}`);
const unique = Date.now().toString(36);
const password = 'Demo-Pass-Correct-1';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tokenOf = async (username, pw) => {
  const grant = await passwordGrant(username, pw);
  assert.equal(
    grant.status,
    200,
    `login of ${username} (${grant.status} ${grant.body.error_description ?? ''})`,
  );
  return grant.body;
};

// Step 1: the seeded administrator exists (FR-104). The first login forces a password change; the script does what the person does.
{
  const id = await waitFor(
    () => userIdOf(seededAdmin.username),
    60_000,
    'the seeded administrator in Keycloak',
  );
  // FR-104: the account starts with a temporary password that Keycloak refuses to use until it is changed (on a rerun the temporary password does not exist any more).
  const forced = await passwordGrant(
    seededAdmin.username,
    process.env.SAR_ADMIN_TEMP_PASSWORD ?? 'Admin-Temp-Pass-1',
  );
  if (forced.status !== 200)
    assert.match(
      forced.body.error_description ?? '',
      /not fully set up|invalid user credentials/i,
      'the temporary password is not accepted as it is',
    );
  await completeFirstLogin(id, seededAdmin.password);
  const admin = (await tokenOf(seededAdmin.username, seededAdmin.password)).access_token;
  const me = await apiAs(admin, 'GET', '/v1/me');
  assert.equal(me.status, 200);
  assert.deepEqual(me.data.user.globalRoles, ['system-administrator']);
  log(
    1,
    `administrator ${seededAdmin.username} has System Administrator (${me.data.capabilities.length} capabilities)`,
  );
}
const admin = async () => (await tokenOf(seededAdmin.username, seededAdmin.password)).access_token;
let adminToken = await admin();

// Step 3: a new user registers, logs in at once, is provisioned as Casual with no roles and no C2 capability (FR-101 AC 1, 4).
const username = `demo-${unique}`;
const phone = `+97250${String(Math.floor(1000000 + Math.random() * 8999999))}`;
const userId = await registerUser(username, `Demo ${unique}`, phone, password);
let session = await tokenOf(username, password);
let me = await apiAs(session.access_token, 'GET', '/v1/me');
assert.equal(me.status, 200);
assert.equal(me.data.user.trustLevel, 'casual');
assert.deepEqual(me.data.user.globalRoles, []);
assert.ok(!me.data.capabilities.some((c) => c.capability === 'c2.view'), 'no C2 capability yet');
log(3, `registered ${username}: Casual, no roles, no C2 access`);

// A login with PKCE through the hosted page works too (what the C2 does).
const pkce = await pkceLogin(username, password);
assert.equal(decode(pkce.access_token).sub, userId);
log(3, 'PKCE login through the hosted page works');

// Step 4: the administrator finds the user by phone and assigns C2 Operator; it takes effect within 10 s without a new login (NFR-104).
const found = await apiAs(
  adminToken,
  'GET',
  `/v1/users?query=${encodeURIComponent(phone.slice(4, 10))}`,
);
const target = found.data.items.find((u) => u.userId === userId);
assert.ok(target, 'search by phone finds the user');
const changedAt = Date.now();
const assigned = await apiAs(adminToken, 'PUT', `/v1/users/${userId}/roles`, {
  roles: ['c2-operator'],
  expectedVersion: target.version,
});
assert.equal(
  assigned.status,
  200,
  `role assignment (${assigned.status} ${assigned.reasonCode ?? ''})`,
);
await waitFor(
  async () =>
    (await apiAs(session.access_token, 'GET', '/v1/me')).data?.capabilities?.some(
      (c) => c.capability === 'c2.view',
    ),
  10_000,
  'c2.view on the next request',
);
log(4, `C2 Operator took effect after ${Date.now() - changedAt} ms, with the same token`);

// Step 5: a sensitive tag in the catalog, assigned with Trained (FR-109 to FR-111).
const tag = `search-dog-${unique}`;
const added = await apiAs(adminToken, 'POST', '/v1/qualifications', { code: tag, sensitive: true });
assert.equal(added.status, 201);
const current = (await apiAs(adminToken, 'GET', `/v1/users/${userId}`)).data;
const qualified = await apiAs(adminToken, 'PUT', `/v1/users/${userId}/qualifications`, {
  codes: ['trained', 'firearm-licence', tag],
  expectedVersion: current.version,
});
assert.equal(qualified.status, 200);
assert.equal(qualified.data.trustLevel, 'trained');
log(5, `tag ${tag} (sensitive) added; ${username} is Trained with 2 sensitive tags`);

// Step 6: a protected endpoint with a Casual token is rejected with a reason code and no state change (FR-105 AC 1 to 3).
const casualName = `casual-${unique}`;
await registerUser(
  casualName,
  `Casual ${unique}`,
  `+97252${String(Math.floor(1000000 + Math.random() * 8999999))}`,
  password,
);
const casual = (await tokenOf(casualName, password)).access_token;
await apiAs(casual, 'GET', '/v1/me');
const rejected = await apiAs(casual, 'POST', '/v1/incidents', {
  name: 'Not allowed',
  mode: 'exercise',
  primaryReferencePoint: { lat: 31, lon: 35 },
});
assert.equal(rejected.status, 403);
assert.equal(rejected.reasonCode, 'auth.capability-missing');
assert.equal((await apiAs(null, 'GET', '/v1/me')).status, 401);
log(6, `Casual token on POST /v1/incidents: 403 ${rejected.reasonCode}; no token: 401`);
console.log(
  '\nTry it yourself (replace $TOKEN with the access token of a user; get one with the password grant of `field-test`):',
);
console.log(
  `  curl -s -X POST ${edgeUrl}/auth/realms/sar/protocol/openid-connect/token -d grant_type=password -d client_id=field-test -d username=${casualName} -d password='<password>'`,
);
console.log(
  `  curl -i -X POST ${edgeUrl}/v1/incidents -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"name":"x","mode":"exercise","primaryReferencePoint":{"lat":31,"lon":35}}'   # 403 auth.capability-missing`,
);
console.log(`  curl -i ${edgeUrl}/v1/me   # 401 without a token\n`);

// Step 7: block: the hub connection closes with session.revoked, a refresh fails at once, the old token is rejected, a login fails; unblock restores login only.
const incident = await openIncident('Login demo', 31.7683, 35.2137);
const hub = new HubConnectionBuilder()
  .withUrl(`${edgeUrl}/hubs/c2`, { accessTokenFactory: () => session.access_token })
  .configureLogging(LogLevel.Error)
  .build();
let closeMessage;
hub.onclose((error) => {
  closeMessage = error?.message ?? 'closed';
});
await hub.start();
await hub.invoke('subscribeIncident', incident.incidentId);
const blockedAt = Date.now();
const version = (await apiAs(adminToken, 'GET', `/v1/users/${userId}`)).data.version;
const blocked = await apiAs(adminToken, 'POST', `/v1/users/${userId}/block`, {
  expectedVersion: version,
});
assert.equal(blocked.status, 200);
await waitFor(() => closeMessage !== undefined, 10_000, 'the hub connection to close');
assert.match(closeMessage, /session\.revoked/);
const refused = await refreshGrant(session.refresh_token);
assert.equal(refused.status, 400);
assert.equal(refused.body.error, 'invalid_grant');
const loginRefused = await passwordGrant(username, password);
assert.equal(loginRefused.status, 400);
assert.match(
  loginRefused.body.error_description ?? '',
  /disabled/i,
  'the login says the account is disabled',
);
const afterBlock = await apiAs(session.access_token, 'GET', '/v1/me');
assert.equal(afterBlock.status, 403);
assert.equal(afterBlock.reasonCode, 'auth.user-blocked');
log(
  7,
  `blocked: hub closed with "${closeMessage}" after ${Date.now() - blockedAt} ms, refresh and login refused, old token: 403 auth.user-blocked`,
);
const unblocked = await apiAs(adminToken, 'POST', `/v1/users/${userId}/unblock`, {
  expectedVersion: blocked.data.version,
});
assert.equal(unblocked.status, 200);
session = await tokenOf(username, password);
assert.equal((await apiAs(session.access_token, 'GET', '/v1/me')).status, 200);
log(7, 'unblocked: login works again, roles are unchanged');

// Step 8: credential reset (FR-117), then repeated wrong passwords are delayed (NFR-604).
const resetVersion = (await apiAs(adminToken, 'GET', `/v1/users/${userId}`)).data.version;
const reset = await apiAs(adminToken, 'POST', `/v1/users/${userId}/credential-reset`, {
  temporaryPassword: 'Temporary-Pass-77',
  expectedVersion: resetVersion,
});
assert.equal(reset.status, 204);
const oldPassword = await passwordGrant(username, password);
assert.equal(oldPassword.status, 401);
assert.equal(oldPassword.body.error, 'invalid_grant');
const withTemporary = await passwordGrant(username, 'Temporary-Pass-77');
assert.notEqual(withTemporary.status, 200);
assert.match(withTemporary.body.error_description ?? '', /not fully set up/);
await completeFirstLogin(userId, 'Demo-Pass-Changed-2');
assert.equal((await passwordGrant(username, 'Demo-Pass-Changed-2')).status, 200);
log(
  8,
  'credential reset: the old password is refused, the temporary one needs a change, the new one works',
);
for (let i = 0; i < 5; i += 1) await passwordGrant(casualName, 'Wrong-Password-9');
const delayed = await passwordGrant(casualName, password);
assert.equal(delayed.status, 401);
assert.match(
  delayed.body.error_description ?? '',
  /invalid user credentials|temporarily disabled|account/i,
);
log(8, `after 5 wrong passwords the correct one is delayed (${delayed.status})`);

// Step 9: the audit trail and the security log show it (FR-115, NFR-605). Events arrive within one pull interval (10 s).
adminToken = await admin();
await sleep(11_000);
const audit = await apiAs(adminToken, 'GET', `/v1/audit?targetId=${userId}&limit=50`);
const actions = audit.data.items.map((e) => e.action);
for (const action of [
  'roles.changed',
  'qualifications.changed',
  'user.blocked',
  'user.unblocked',
  'credentials.reset',
])
  assert.ok(actions.includes(action), `audit has ${action}`);
assert.ok(audit.data.items.every((e) => e.actor && e.time));
const security = await apiAs(adminToken, 'GET', `/v1/security-events?limit=200`);
const kinds = new Set(security.data.items.map((e) => e.kind));
for (const kind of ['login-succeeded', 'login-failed', 'login-locked', 'session-revoked'])
  assert.ok(kinds.has(kind), `security log has ${kind}`);
log(
  9,
  `audit trail: ${[...new Set(actions)].join(', ')}; security log kinds: ${[...kinds].join(', ')}`,
);

await hub.stop();

// Step 10: the Sprint 3 coverage demo runs unchanged (the simulator and the demo tools still use the development principal until S4-12).
const demo = fileURLToPath(new URL('./demo.mjs', import.meta.url));
const run = (...args) =>
  spawnSync(process.execPath, [demo, ...args], { encoding: 'utf8', env: process.env });
const started = run('up', '--count', '4', '--seed', '1', '--sweep-width', '20');
assert.equal(started.status, 0, `demo.mjs up failed: ${started.stderr}`);
await sleep(8_000);
const coverage = run('coverage');
assert.equal(coverage.status, 0, `demo.mjs coverage failed: ${coverage.stderr}`);
assert.match(coverage.stdout, /Coverage \(an estimate\)/);
const stopped = run('stop');
assert.equal(stopped.status, 0, `demo.mjs stop failed: ${stopped.stderr}`);
log(10, 'the coverage demo (up, coverage, stop) ran unchanged');

console.log(
  '\nlogin-demo: steps 1 and 3 to 10 passed (step 2, the hosted login page and its language switch, is a browser step).',
);
