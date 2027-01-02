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

// Product Owner resolutions of OQ-003 to OQ-005 (docs/open-questions.md).
const schemaDefs = (name) =>
  JSON.parse(readFileSync(join(contractsRoot, 'schemas', `${name}.schema.json`), 'utf8')).$defs;
const cls = (def, prop) => def.properties[prop]['x-classification'];

test('classification of payload text depends on the event type (OQ-003)', () => {
  const location = schemaDefs('location');
  assert.equal(cls(location.SosPayload, 'text'), 'Personal');
  assert.equal(cls(location.CriticalFindingPayload, 'text'), 'Personal');
  assert.equal(cls(location.SubjectFoundPayload, 'text'), 'Sensitive');
  assert.equal(cls(schemaDefs('downlink').CriticalBroadcastPayload, 'text'), 'Personal');
  assert.equal(cls(location.EventDetailsPayload, 'text'), 'Sensitive'); // it may follow subject-found
  assert.equal(location.PriorityEvent.oneOf.length, 7); // Sprint 16 adds priority-event-details
  assert.equal(schemaDefs('downlink').DownlinkMessage.oneOf.length, 9); // v0.3 adds alert, field-notification
  // v0.6 (ADR-0025 rule 6): the Subject found report text is Sensitive and outside Alert.
  const operations = schemaDefs('operations');
  assert.equal(cls(operations.AlertReportText, 'text'), 'Sensitive');
  assert.equal(operations.Alert.properties.text['x-classification'], 'Personal');
  assert.equal(cls(operations.AlertAddedText, 'text'), 'Personal');
  assert.equal(cls(operations.AlertReportAddedText, 'text'), 'Sensitive');
});

test('time fields are Internal everywhere and identifiers are Internal (OQ-003)', () => {
  const location = schemaDefs('location');
  const c2 = schemaDefs('c2');
  assert.equal(cls(location.LocationReport, 'deviceTime'), 'Internal');
  assert.equal(cls(location.PriorityEventCommon, 'deviceTime'), 'Internal');
  assert.equal(cls(c2.ParticipantPosition, 'deviceTime'), 'Internal');
  assert.equal(cls(c2.CoverageItem, 'fromTime'), 'Internal');
  assert.equal(cls(c2.CoverageItem, 'toTime'), 'Internal');
  assert.equal(cls(c2.CoverageItem, 'itemId'), 'Internal');
  assert.equal(cls(location.LocationBatch, 'batchId'), 'Internal');
  assert.equal(cls(location.LocationBatch, 'sourceId'), 'Internal');
});

test('IncidentSummary classes and the required search-area shape (OQ-003, OQ-004)', () => {
  const c2 = schemaDefs('c2');
  const incident = c2.IncidentSummary;
  for (const p of ['name', 'primaryReferencePoint', 'searchArea']) {
    assert.equal(cls(incident, p), 'Personal', p);
  }
  for (const p of ['incidentId', 'mode', 'state', 'subStatus', 'searchAreaShape', 'version']) {
    assert.equal(cls(incident, p), 'Internal', p);
  }
  assert.ok(incident.required.includes('searchAreaShape'));
  assert.deepEqual(c2.SearchAreaShape.required, ['type']);
});

test('a telemetry snapshot item may omit the position and flat items are gone (OQ-005)', () => {
  const c2 = schemaDefs('c2');
  assert.deepEqual(c2.TelemetrySnapshotItem.required, ['participationId', 'commStatus']);
  assert.equal(c2.ParticipantTelemetryState, undefined);
  assert.equal(cls(c2.TelemetrySnapshotItem, 'position'), 'Personal');
});

test('provider specs expose the snapshot endpoints and afterSeq is optional (OQ-001, OQ-006)', () => {
  const spec = (name) =>
    parse(readFileSync(join(contractsRoot, 'openapi', `${name}.v1.yaml`), 'utf8'));
  for (const [name, stream, schema] of [
    ['coverage', 'coverage', 'CoverageSnapshot'],
    ['operations', 'operations', 'OperationsSnapshot'],
    ['telemetry', 'telemetry', 'TelemetrySnapshot'],
  ]) {
    const path = `/v1/c2/incidents/{incidentId}/${stream}-snapshot`;
    const op = spec(name).paths[path]?.get;
    assert.ok(op, `${name}.v1.yaml must define GET ${path}`);
    assert.equal(
      op.responses['200'].content['application/json'].schema.$ref,
      `../schemas/c2.schema.json#/$defs/${schema}`,
    );
  }
  // Sprint 3 adds the raw-track endpoint (ICD-002 section 4.2), Sprint 15 the field device's own coverage (4.3).
  assert.deepEqual(Object.keys(spec('coverage').paths), [
    '/v1/c2/incidents/{incidentId}/coverage-snapshot',
    '/v1/c2/incidents/{incidentId}/tracks',
    '/v1/field/participations/{participationId}/coverage',
  ]);
  // Sprint 2 adds the minimal operations API (ICD-004) next to the snapshot.
  // Sprint 5 (ICD-004 v0.4) adds paths; the Sprint 2 and 3 paths stay (additive changes only).
  const operationsPaths = Object.keys(spec('operations').paths);
  for (const path of [
    '/v1/c2/incidents/{incidentId}/operations-snapshot',
    '/v1/incidents',
    '/v1/incidents/{incidentId}/coverage-settings',
    '/v1/incidents/{incidentId}/simulated-participations',
    '/v1/participations/{participationId}/state',
  ]) {
    assert.ok(operationsPaths.includes(path), `${path} must stay`);
  }
  const pull = spec('telemetry').paths['/v1/telemetry/downlink'].get.parameters;
  assert.equal(pull.find((p) => p.name === 'afterSeq').required, false);
  assert.equal(pull.find((p) => p.name === 'participationId').required, true);
});
