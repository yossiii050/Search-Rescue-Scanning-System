import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  findOpenIncident,
  getFieldDemoPassword,
  makeSosEvent,
  summarizeLatencies,
} from './field-demo-lib.mjs';
import { loadComposeEnv, parseDotEnv } from './runtime-env.mjs';

test('loads a Compose env file without overriding set or empty values', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'sar-compose-env-'));
  const filePath = path.join(directory, '.env');
  try {
    await writeFile(filePath, 'EDGE_PUBLIC_ORIGIN=\nC2_PUBLIC_ORIGIN=https://c2\nKEEP=file\n');
    const env = { SAR_COMPOSE_ENV_FILE: filePath, KEEP: 'shell' };
    assert.equal(loadComposeEnv({ env }), filePath);
    assert.equal(env.EDGE_PUBLIC_ORIGIN, undefined);
    assert.equal(env.C2_PUBLIC_ORIGIN, 'https://c2');
    assert.equal(env.KEEP, 'shell');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('finds an open incident on a later page', async () => {
  const pages = {
    '/v1/incidents?state=open&limit=100': {
      items: [{ incident: { name: 'other' } }],
      nextCursor: 'c 2',
    },
    '/v1/incidents?state=open&limit=100&cursor=c%202': {
      items: [{ incident: { name: 'demo', incidentId: 'i-2' } }],
    },
  };
  const call = async (method, url) => ({ status: 200, data: pages[url] });
  assert.equal((await findOpenIncident(call, (item) => item.name === 'demo')).incidentId, 'i-2');
  assert.equal(await findOpenIncident(call, (item) => item.name === 'missing'), undefined);
});

test('parses Compose environment values without shell evaluation', () => {
  assert.deepEqual(
    parseDotEnv(
      '\uFEFF# comment\nKEYCLOAK_ADMIN_PASSWORD=admin secret\nQUOTED="two words"\nexport FLAG=true\n',
    ),
    {
      KEYCLOAK_ADMIN_PASSWORD: 'admin secret',
      QUOTED: 'two words',
      FLAG: 'true',
    },
  );
});

test('summarizes latency using nearest-rank p50 and p95', () => {
  assert.deepEqual(summarizeLatencies([50, 10, 40, 20, 30]), {
    count: 5,
    p50Ms: 30,
    p95Ms: 50,
    maxMs: 50,
  });
  assert.deepEqual(summarizeLatencies(Array.from({ length: 20 }, (_, index) => index + 1)), {
    count: 20,
    p50Ms: 10,
    p95Ms: 19,
    maxMs: 20,
  });
});

test('builds a schema-shaped SOS event', () => {
  const event = makeSosEvent({
    eventId: 'f513cd5d-7b52-4aae-bbc0-faa5fb35d7e3',
    participationId: 'b113cd5d-7b52-4aae-bbc0-faa5fb35d7e3',
    sourceId: 'field-demo-device',
    deviceTime: '2026-12-08T12:00:00.000Z',
  });
  assert.deepEqual(event, {
    eventId: 'f513cd5d-7b52-4aae-bbc0-faa5fb35d7e3',
    participationId: 'b113cd5d-7b52-4aae-bbc0-faa5fb35d7e3',
    sourceId: 'field-demo-device',
    sourceType: 'phone',
    deviceTime: '2026-12-08T12:00:00.000Z',
    type: 'sos',
  });
});

test('generates a reusable local demo password without printing it', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'sar-field-demo-'));
  const filePath = path.join(directory, 'password.txt');
  try {
    const first = await getFieldDemoPassword({ env: {}, filePath });
    const second = await getFieldDemoPassword({ env: {}, filePath });
    assert.equal(first.password.length >= 32, true);
    assert.equal(second.password, first.password);
    assert.match(first.source, /generated once and saved/);
    assert.equal((await readFile(filePath, 'utf8')).trim(), first.password);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('uses an explicitly supplied demo password from the environment', async () => {
  const value = await getFieldDemoPassword({
    env: { SAR_FIELD_DEMO_PASSWORD: 'test-only-value' },
    filePath: path.join(tmpdir(), 'unused-sar-field-demo-password'),
  });
  assert.equal(value.password, 'test-only-value');
  assert.equal(value.source, 'SAR_FIELD_DEMO_PASSWORD environment variable');
});

test('closeExerciseIncident ends the search, then closes with an override when people are still in', async () => {
  const { closeExerciseIncident, openSosAlerts } = await import('./field-demo-lib.mjs');
  const calls = [];
  let closes = 0;
  const call = async (method, path, body) => {
    calls.push([method, path, body]);
    if (method === 'GET') {
      return {
        status: 200,
        data: { incident: { state: 'open', subStatus: 'active', version: 4 } },
      };
    }
    if (path.endsWith('/end-search')) return { status: 200, data: { version: 5 } };
    closes += 1;
    return closes === 1
      ? { status: 409, reasonCode: 'incident.accountability-not-empty' }
      : { status: 200, data: {} };
  };
  assert.match(await closeExerciseIncident(call, 'i1', 'Field demo reset'), /override/);
  assert.deepEqual(calls.at(-1), [
    'POST',
    '/v1/incidents/i1/close',
    { outcome: 'exercise', override: { reason: 'Field demo reset' }, expectedVersion: 5 },
  ]);

  const closed = async () => ({ status: 200, data: { incident: { state: 'closed' } } });
  assert.equal(await closeExerciseIncident(closed, 'i1', 'x'), 'already closed');

  assert.deepEqual(
    openSosAlerts({
      alerts: [
        { alertId: 'a', type: 'sos', state: 'open' },
        { alertId: 'b', type: 'sos', state: 'resolved' },
        { alertId: 'c', type: 'battery-low', state: 'open' },
      ],
    }).map((alert) => alert.alertId),
    ['a'],
  );
});

test('the C2 demo account keeps its own password file and variable', async () => {
  const { FIELD_DEMO_C2_ACCOUNT, defaultFieldDemoPasswordPath } = await import(
    './field-demo-lib.mjs'
  );
  const env = { LOCALAPPDATA: path.join(tmpdir(), 'sar-local') };
  assert.equal(
    defaultFieldDemoPasswordPath(env, FIELD_DEMO_C2_ACCOUNT),
    path.join(env.LOCALAPPDATA, 'SAR', 'field-demo-c2-password.txt'),
  );
  const fromEnv = await getFieldDemoPassword({
    env: { SAR_FIELD_DEMO_PASSWORD: 'field-only', SAR_FIELD_DEMO_C2_PASSWORD: 'c2-only' },
    account: FIELD_DEMO_C2_ACCOUNT,
  });
  assert.deepEqual(fromEnv, {
    password: 'c2-only',
    source: 'SAR_FIELD_DEMO_C2_PASSWORD environment variable',
  });
});

test('sign-ins wait out the edge limit (429) and give up after the maximum wait', async () => {
  const { retryWhileRateLimited } = await import('./field-demo-lib.mjs');
  const answers = [{ status: 429 }, { status: 429 }, { status: 200, body: 'token' }];
  const slept = [];
  const logged = [];
  const result = await retryWhileRateLimited(async () => answers.shift(), {
    sleep: async (ms) => slept.push(ms),
    log: (line) => logged.push(line),
  });
  assert.equal(result.status, 200);
  assert.deepEqual(slept, [5_000, 5_000]);
  assert.equal(logged.length, 1);

  let calls = 0;
  const limited = await retryWhileRateLimited(
    async () => {
      calls += 1;
      return { status: 429 };
    },
    { stepMs: 10, maxWaitMs: 30, sleep: async () => {}, log: () => {} },
  );
  assert.equal(limited.status, 429);
  assert.equal(calls, 4);

  const unauthorized = await retryWhileRateLimited(async () => ({ status: 401 }), {
    sleep: async () => assert.fail('no wait on 401'),
  });
  assert.equal(unauthorized.status, 401);
});
