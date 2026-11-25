import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { checkClassification } from '../src/classification.js';
import { checkExamples, compileAll, contractsRoot, createAjv, listFiles } from '../src/schemas.js';

const registry = createAjv();

test('every shared schema compiles with all references resolved', () => {
  assert.ok(registry.ids.length >= 5);
  compileAll(registry);
});

test('every property in every contract file has x-classification', () => {
  const files = [
    ...listFiles('schemas', /\.json$/),
    ...listFiles('openapi', /\.ya?ml$/),
    ...listFiles('asyncapi', /\.ya?ml$/),
  ];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const doc = file.endsWith('.json') ? JSON.parse(text) : parse(text);
    assert.deepEqual(checkClassification(doc, file), []);
  }
});

test('all repository examples behave as named (valid, or *.invalid.json must fail)', () => {
  const examples = readdirSync(join(contractsRoot, 'examples'));
  assert.ok(examples.length >= 20);
  assert.ok(examples.some((n) => n.endsWith('.invalid.json')));
  assert.deepEqual(checkExamples(registry), []);
});

const withExamples = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'sar-examples-'));
  for (const [name, data] of Object.entries(files))
    writeFileSync(join(dir, name), JSON.stringify(data));
  return dir;
};

test('a broken valid example is reported', () => {
  const dir = withExamples({ 'location.LocationReport.broken.json': { seq: 0 } });
  const problems = checkExamples(registry, dir);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /must have required property/);
});

test('an *.invalid.json example that validates is reported', () => {
  const dir = withExamples({
    'location.LocationReport.fine.invalid.json': {
      seq: 0,
      deviceTime: '2026-11-25T08:15:30.125Z',
      lat: 31,
      lon: 35,
      horizontalAccuracyM: 5,
    },
  });
  assert.match(checkExamples(registry, dir)[0], /expected to be invalid but validates/);
});

test('an example naming an unknown definition is reported', () => {
  const dir = withExamples({ 'location.Nope.x.json': {} });
  assert.match(checkExamples(registry, dir)[0], /definition Nope not found/);
});

test('contract rules from the ICDs hold', () => {
  const validate = registry.ajv.getSchema(
    `${registry.ids.find((e) => e.file.endsWith('location.schema.json')).id}#/$defs/LocationBatch`,
  );
  const report = (seq) => ({
    seq,
    deviceTime: '2026-11-25T08:15:30.125Z',
    lat: 31,
    lon: 35,
    horizontalAccuracyM: 5,
  });
  const batch = (reports) => ({
    batchId: '3c9a1b7e-6d2f-4a8c-9e10-5b6c7d8e9f04',
    participationId: '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02',
    sourceId: 's1',
    sourceType: 'phone',
    precisionClass: 'consumer-gnss',
    sentAt: '2026-11-25T08:16:00.000Z',
    reports,
  });
  assert.equal(validate(batch([report(0)])), true);
  assert.equal(validate(batch([])), false, 'at least one report');
  assert.equal(
    validate(batch(Array.from({ length: 501 }, (_, i) => report(i)))),
    false,
    'at most 500 reports',
  );
  assert.equal(
    validate({ ...batch([report(0)]), sourceType: 'Phone' }),
    false,
    'open catalogs are kebab-case codes',
  );
  assert.equal(
    validate({ ...batch([report(0)]), sourceType: 'future-rtk-receiver' }),
    true,
    'unknown catalog values pass the schema',
  );
});
