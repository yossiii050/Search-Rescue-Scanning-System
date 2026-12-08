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
