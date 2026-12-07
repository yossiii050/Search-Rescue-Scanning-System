import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFakeBackend } from './field-demo-fake.mjs';
import { createHttpExecutor } from './field-demo-http.mjs';
import {
  DEMO_ACCOUNTS,
  describeRequest,
  FIELD_DEMO_DEFAULTS,
  FieldDemoError,
  generatePassword,
  parseArgs,
  prepare,
  reset,
  summary,
} from './field-demo-lib.mjs';

const admin = { username: 'sar-admin', password: 'Admin-Final-Pass-1' };
const edgeUrl = 'http://localhost:5000';
const options = { ...FIELD_DEMO_DEFAULTS };

function setup(fakeOptions = {}) {
  const fake = createFakeBackend({ admin, ...fakeOptions });
  let clock = 0;
  const deps = {
    http: fake.http,
    admin,
    edgeUrl,
    password: 'sar-test-pass',
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
  };
  return { fake, deps };
}

const posts = (calls, path) => calls.filter((c) => c.method === 'POST' && c.path === path);

test('parseArgs: defaults, values, and flags', () => {
  assert.deepEqual(parseArgs([]), {
    ...FIELD_DEMO_DEFAULTS,
    reset: false,
    dryRun: false,
    help: false,
  });
  const parsed = parseArgs([
    '--name',
    ' Exercise – Park ',
    '--lat',
    '32.1',
    '--lon',
    '34.8',
    '--radius',
    '400',
    '--reset',
    '--dry-run',
  ]);
  assert.equal(parsed.name, 'Exercise – Park');
  assert.deepEqual(
    [parsed.lat, parsed.lon, parsed.radiusM, parsed.reset, parsed.dryRun],
    [32.1, 34.8, 400, true, true],
  );
  assert.equal(parseArgs(['-h']).help, true);
});

test('parseArgs: rejects bad values and unknown options', () => {
  for (const argv of [
    ['--lat', '91'],
    ['--lon', 'east'],
    ['--radius', '0'],
    ['--radius'],
    ['--name', '--reset'],
    ['--name', ''],
    ['--force'],
  ]) {
    assert.throws(() => parseArgs(argv), FieldDemoError, argv.join(' '));
  }
});

test('generatePassword: easy to type and long enough for the realm policy', () => {
  for (let i = 0; i < 50; i += 1)
    assert.match(generatePassword(), /^sar-[a-km-np-z2-9]{4}-[a-km-np-z2-9]{4}$/);
});

test('first run: creates both accounts, grants the role and Trained, opens the Exercise incident with its search area', async () => {
  const { fake, deps } = setup();
  const state = await prepare(deps, options, undefined);

  const controller = fake.profiles.get(state.controller.userId);
  const field = fake.profiles.get(state.field.userId);
  assert.deepEqual(controller.globalRoles, ['exercise-controller']);
  assert.equal(field.trustLevel, 'trained');
  assert.deepEqual(field.globalRoles, []);

  const incident = fake.incidents.get(state.incident.incidentId);
  assert.equal(incident.mode, 'exercise');
  assert.equal(incident.name, FIELD_DEMO_DEFAULTS.name);
  assert.equal(incident.state, 'open');
  assert.deepEqual(incident.primaryReferencePoint, {
    lat: FIELD_DEMO_DEFAULTS.lat,
    lon: FIELD_DEMO_DEFAULTS.lon,
  });
  assert.deepEqual(incident.searchAreaShape, {
    type: 'circle',
    radiusM: FIELD_DEMO_DEFAULTS.radiusM,
  });

  assert.equal(state.password, 'sar-test-pass');
  assert.equal(state.edgeUrl, edgeUrl);
  assert.deepEqual(
    [
      state.incident.created,
      state.incident.reused,
      state.controller.createdAccount,
      state.controller.grantedRole,
      state.field.createdAccount,
      state.field.grantedTrained,
    ],
    [true, false, true, true, true, true],
  );
  // Only public APIs: the operations calls are made by the controller, the identity changes by the administrator.
  assert.ok(
    posts(fake.calls, '/v1/incidents').every((c) => c.as === DEMO_ACCOUNTS.controller.username),
  );
  assert.ok(
    fake.calls
      .filter((c) => /\/(roles|qualifications)$/.test(c.path ?? ''))
      .every((c) => c.as === admin.username),
  );

  const text = summary(state, { c2Url: 'http://localhost:5173' });
  assert.match(text, new RegExp(`http://localhost:5173/incidents/${state.incident.incidentId}`));
  assert.match(text, /field-demo \(Trained\), password sar-test-pass/);
  assert.match(text, /field-demo-controller \(Exercise Controller\)/);
});

test('second run: reuses accounts and incident, creates nothing, keeps the created flags', async () => {
  const { fake, deps } = setup();
  const first = await prepare(deps, options, undefined);
  const before = fake.calls.length;
  const second = await prepare(deps, options, first);
  const calls = fake.calls.slice(before);

  assert.equal(posts(calls, '/users').length, 0);
  assert.equal(posts(calls, '/v1/incidents').length, 0);
  assert.equal(
    calls.filter((c) => c.method === 'PUT' && /\/(roles|qualifications|search-area)$/.test(c.path))
      .length,
    0,
  );
  assert.equal(second.incident.incidentId, first.incident.incidentId);
  assert.equal(second.incident.reused, true);
  assert.equal(second.incident.created, true);
  assert.equal(second.controller.grantedRole, true);
  assert.equal(second.field.grantedTrained, true);
  assert.equal(fake.incidents.size, 1);
});

test('second run with another radius updates the search area of the reused incident', async () => {
  const { fake, deps } = setup();
  const first = await prepare(deps, options, undefined);
  const second = await prepare(deps, { ...options, radiusM: 300 }, first);
  assert.equal(second.incident.incidentId, first.incident.incidentId);
  assert.deepEqual(fake.incidents.get(first.incident.incidentId).searchAreaShape, {
    type: 'circle',
    radiusM: 300,
  });
});

test('a closed or demobilizing incident is not reused: a new one is opened', async () => {
  for (const change of [{ state: 'closed' }, { subStatus: 'demobilizing' }]) {
    const { fake, deps } = setup();
    const first = await prepare(deps, options, undefined);
    Object.assign(fake.incidents.get(first.incident.incidentId), change);
    const second = await prepare(deps, options, first);
    assert.notEqual(second.incident.incidentId, first.incident.incidentId);
    assert.equal(second.incident.reused, false);
    assert.equal(fake.incidents.size, 2);
  }
});

test('waits while the new role reaches operations (403), then opens the incident', async () => {
  const { fake, deps } = setup({ roleDelayCalls: 3 });
  const state = await prepare(deps, options, undefined);
  assert.equal(posts(fake.calls, '/v1/incidents').length, 4);
  assert.ok(fake.incidents.has(state.incident.incidentId));
});

test('gives up with a clear error when the role never reaches operations', async () => {
  const { deps } = setup({ roleDelayCalls: 1_000 });
  await assert.rejects(
    prepare({ ...deps, roleWaitMs: 2_000 }, options, undefined),
    /opening the incident: answered 403 auth.capability-missing/,
  );
});

test('completes the first login of a fresh seeded administrator through Keycloak admin', async () => {
  const { fake, deps } = setup();
  fake.accounts.get(admin.username).requiredActions = ['UPDATE_PASSWORD'];
  fake.accounts.get(admin.username).password = 'temporary';
  await prepare(deps, options, undefined);
  assert.deepEqual(fake.accounts.get(admin.username).requiredActions, []);
  assert.equal(fake.accounts.get(admin.username).password, admin.password);
});

test('an existing account gets the demo password again; an already Trained user is neither changed nor revoked', async () => {
  const { fake, deps } = setup();
  const first = await prepare(deps, options, undefined);
  await reset(deps, first);
  // Someone made the field user Trained in the C2 administration screen; the account password was changed.
  const field = fake.profiles.get(first.field.userId);
  field.qualifications = [{ code: 'trained', sensitive: false }];
  field.trustLevel = 'trained';
  fake.accounts.get(DEMO_ACCOUNTS.field.username).password = 'changed-elsewhere';

  const second = await prepare(deps, options, undefined);
  assert.equal(fake.accounts.get(DEMO_ACCOUNTS.field.username).password, 'sar-test-pass');
  assert.equal(second.field.createdAccount, false);
  assert.equal(second.field.grantedTrained, false);
  await reset(deps, second);
  assert.equal(fake.profiles.get(first.field.userId).trustLevel, 'trained');
});

test('reset: closes the incident with the override when a participant is active, and removes only what was granted', async () => {
  const { fake, deps } = setup();
  const state = await prepare(deps, options, undefined);
  fake.incidents.get(state.incident.incidentId).activeParticipantCount = 1;
  const keep = fake.profiles.get(state.controller.userId);
  keep.globalRoles = ['exercise-controller', 'auditor'];

  const after = await reset(deps, state);
  const closes = posts(fake.calls, `/v1/incidents/${state.incident.incidentId}/close`);
  assert.equal(closes.length, 2);
  assert.equal(closes[0].body.override, undefined);
  assert.ok(closes[1].body.override.reason);
  assert.equal(closes[1].body.outcome, 'exercise');
  assert.equal(fake.incidents.get(state.incident.incidentId).state, 'closed');
  assert.deepEqual(fake.profiles.get(state.controller.userId).globalRoles, ['auditor']);
  assert.equal(fake.profiles.get(state.field.userId).trustLevel, 'casual');
  assert.equal(after.incident, null);
  assert.equal(after.controller.grantedRole, false);
  assert.equal(after.field.grantedTrained, false);
  assert.equal(fake.accounts.has(DEMO_ACCOUNTS.field.username), true, 'accounts stay (OQ-134)');

  // A second reset has nothing left to do.
  const callsBefore = fake.calls.length;
  await reset(deps, after);
  assert.equal(
    fake.calls.slice(callsBefore).filter((c) => c.method === 'PUT' || c.method === 'POST').length,
    0,
  );
});

test('reset without a saved state is a no-op', async () => {
  const { fake, deps } = setup();
  assert.equal(await reset(deps, undefined), undefined);
  assert.equal(fake.calls.length, 0);
});

test('a state saved for another stack is not reused, except its password', async () => {
  const { fake, deps } = setup();
  const first = await prepare(deps, options, undefined);
  const foreign = { ...first, edgeUrl: 'http://other:5000', password: 'sar-kept-pass' };
  const second = await prepare({ ...deps, password: undefined }, options, foreign);
  assert.notEqual(second.incident.incidentId, first.incident.incidentId);
  assert.equal(second.password, 'sar-kept-pass');
  assert.equal(fake.incidents.size, 2);
});

test('dry-run lines never contain a password', async () => {
  const { fake, deps } = setup();
  await prepare({ ...deps, password: 'sar-secret-xyz' }, options, undefined);
  const lines = fake.calls.map((c) =>
    describeRequest(c, { edgeUrl, keycloakUrl: 'http://localhost:8081' }),
  );
  assert.ok(lines.length > 10);
  for (const line of lines) {
    assert.doesNotMatch(line, /sar-secret-xyz|Admin-Final-Pass-1/);
  }
  assert.ok(
    lines.some((l) =>
      l.startsWith('POST http://localhost:5000/v1/incidents  (as field-demo-controller)'),
    ),
  );
});

test('dry-run of --reset replays the calls for the saved ids', async () => {
  const { deps } = setup();
  const state = await prepare(deps, options, undefined);
  const replay = createFakeBackend({ admin, idPrefix: 'dry-run' });
  replay.seed(state);
  await reset({ ...deps, http: replay.http }, state);
  const close = posts(replay.calls, `/v1/incidents/${state.incident.incidentId}/close`);
  assert.ok(close.length >= 1);
});

test('http executor: logs in per user, sends the bearer token, logs in again once on 401', async () => {
  const sent = [];
  let tokens = 0;
  let rejectNext = true;
  const fetchImpl = async (url, init) => {
    sent.push({ url, init });
    const respond = (status, body) =>
      new Response(body === undefined ? '' : JSON.stringify(body), { status });
    if (url.endsWith('/protocol/openid-connect/token'))
      return respond(200, { access_token: `t${(tokens += 1)}` });
    if (url.endsWith('/v1/me')) {
      if (rejectNext) {
        rejectNext = false;
        return respond(401);
      }
      return respond(200, { user: { userId: 'u1' } });
    }
    return respond(404);
  };
  const http = createHttpExecutor({
    edgeUrl,
    keycloakUrl: 'http://localhost:8081',
    keycloakAdmin: { username: 'admin', password: 'x' },
    fetchImpl,
  });
  assert.equal(
    (await http({ target: 'login', username: 'field-demo', password: 'p' })).status,
    200,
  );
  const me = await http({ target: 'edge', method: 'GET', path: '/v1/me', as: 'field-demo' });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.userId, 'u1');
  const meCalls = sent.filter((s) => s.url.endsWith('/v1/me'));
  assert.deepEqual(
    meCalls.map((s) => s.init.headers.authorization),
    ['Bearer t1', 'Bearer t2'],
  );
  await assert.rejects(
    http({ target: 'edge', method: 'GET', path: '/v1/me', as: 'nobody' }),
    /no login for nobody/,
  );
});
