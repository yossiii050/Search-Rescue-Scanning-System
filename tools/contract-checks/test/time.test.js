import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeTime } from '../src/time.js';
import { contractsRoot, createAjv } from '../src/schemas.js';

const registry = createAjv();
const validator = (file, def) =>
  registry.ajv.getSchema(
    `${registry.ids.find((e) => e.file.endsWith(`${file}.schema.json`)).id}#/$defs/${def}`,
  );

test('normalizeTime converts any offset and precision to strict UTC milliseconds', () => {
  assert.equal(normalizeTime('2026-11-25T08:15:30.1234567+00:00'), '2026-11-25T08:15:30.123Z');
  assert.equal(normalizeTime('2026-11-25T10:15:30.1234567+02:00'), '2026-11-25T08:15:30.123Z');
  assert.equal(normalizeTime('2026-11-25T08:15:30Z'), '2026-11-25T08:15:30.000Z');
  assert.equal(normalizeTime('2026-11-25T03:45:30.9996-04:30'), '2026-11-25T08:15:30.999Z');
  assert.equal(normalizeTime('2026-11-25T08:15:30.5z'), '2026-11-25T08:15:30.500Z');
  assert.throws(() => normalizeTime('2026-11-25 08:15:30'), /not an RFC 3339/);
});

test('a batch with 7-digit fractional seconds and a +00:00 offset is accepted and normalizes to strict Time', () => {
  const batch = JSON.parse(
    readFileSync(
      join(contractsRoot, 'examples', 'location.LocationBatch.lenient-time.json'),
      'utf8',
    ),
  );
  assert.match(batch.sentAt, /\.1234567\+00:00$/);
  assert.equal(validator('location', 'LocationBatch')(batch), true, 'client input is lenient');

  const strict = validator('common', 'Time');
  const times = [batch.sentAt, ...batch.reports.map((r) => r.deviceTime)];
  for (const t of times) {
    assert.equal(strict(t), false, `${t} is not valid server output`);
    assert.equal(strict(normalizeTime(t)), true, `${t} normalizes to strict Time`);
  }
  assert.equal(normalizeTime(batch.sentAt), '2026-11-25T08:15:40.123Z');
});

test('responses, live messages and events stay strict', () => {
  const offset = '2026-11-25T10:15:41.000+02:00';
  const batchResult = {
    batchId: '3c9a1b7e-6d2f-4a8c-9e10-5b6c7d8e9f04',
    acceptedCount: 0,
    duplicateCount: 0,
    rejected: [],
    serverTime: offset,
    downlink: { messages: [], collection: { mode: 'scanning' }, configVersion: 1 },
  };
  assert.equal(validator('location', 'BatchResult')(batchResult), false);
  assert.equal(
    validator('location', 'BatchResult')({ ...batchResult, serverTime: normalizeTime(offset) }),
    true,
  );
});

test('normalizeTime rejects invalid values instead of rolling them over', () => {
  for (const bad of [
    '2026-13-01T00:00:00Z',
    '2026-02-30T00:00:00Z',
    '2026-00-10T00:00:00Z',
    '2026-11-25T24:00:00Z',
    '2026-11-25T25:61:61Z',
    '2026-11-25T08:60:00Z',
    '2026-11-25T08:15:61Z',
    '2026-11-25T08:15:30+99:99',
    '2026-11-25T08:15:30+02:60',
    '2025-02-29T00:00:00Z',
  ]) {
    assert.throws(() => normalizeTime(bad), /out of range/, bad);
  }
});

test('normalizeTime handles leap days, early years and leap seconds', () => {
  assert.equal(normalizeTime('2024-02-29T23:59:59.9999Z'), '2024-02-29T23:59:59.999Z');
  assert.equal(normalizeTime('0050-01-01T00:00:00Z'), '0050-01-01T00:00:00.000Z');
  assert.equal(normalizeTime('2016-12-31T23:59:60Z'), '2017-01-01T00:00:00.000Z');
  assert.equal(normalizeTime('2026-03-01T00:30:00+01:00'), '2026-02-28T23:30:00.000Z');
});
