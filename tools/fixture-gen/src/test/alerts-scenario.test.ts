import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { formatIssues, validateFixture, type Alert, type MockFixture } from '@sar/contracts';
import { ALERTS_SCENARIO_STEPS, generateAlertsFixture } from '../index.js';

const samplePath = fileURLToPath(new URL('../../samples/alerts.fixture.json', import.meta.url));

test('alerts scenario validates against the ICD-002 contracts (S7-02 AC 1)', () => {
  const result = validateFixture(generateAlertsFixture());
  assert.ok(result.ok, result.ok ? '' : formatIssues(result.issues));
});

test('committed alerts sample stays in sync with the generator', () => {
  const parsed = JSON.parse(readFileSync(samplePath, 'utf8')) as MockFixture;
  assert.deepEqual(parsed, generateAlertsFixture());
});

test('generation is deterministic', () => {
  assert.equal(
    JSON.stringify(generateAlertsFixture({ seed: 'x' })),
    JSON.stringify(generateAlertsFixture({ seed: 'x' })),
  );
});

test('snapshot holds the content required by the task', () => {
  const ops = generateAlertsFixture().snapshots.operations;
  const alerts = ops.alerts ?? [];
  const open = alerts.filter((a) => a.state === 'open');
  const acknowledgedSos = open.filter((a) => a.type === 'sos' && a.acknowledgement);
  const warnings = open.filter((a) => a.level === 'warning');
  const info = alerts.filter((a) => a.level === 'info' && a.state === 'resolved');
  assert.equal(acknowledgedSos.length, 1);
  assert.equal(warnings.length, 2);
  assert.equal(info.length, 1);
  assert.equal(ops.broadcasts?.length, 1);
  assert.equal(
    ops.participants.filter((p) => p.appointments?.includes('incident-commander')).length,
    1,
  );
});

test('live messages cover every path of the task and each is documented', () => {
  const fixture = generateAlertsFixture();
  const messages = fixture.messages.map((m) => m.message);
  const alerts = messages.filter((m) => m.type === 'alert.upserted.v1').map((m) => m.data as Alert);
  const first = alerts.filter((a) => a.level === 'critical' && a.version === 1).slice(0, 3);
  const times = first.map((a) => Date.parse(a.raisedAt));
  assert.equal(first.length, 3);
  assert.ok(Math.max(...times) - Math.min(...times) < 1000, 'three Critical alerts within 1 s');
  const has = (pred: (a: Alert) => boolean) => assert.ok(alerts.some(pred));
  has((a) => a.type === 'sos' && a.acknowledgement !== undefined && a.state === 'open');
  has((a) => a.type === 'sos' && a.resolution?.cause === 'resolved');
  has((a) => a.type === 'sos' && a.resolution?.cause === 'false-alarm');
  has((a) => a.type === 'subject-found' && a.hasReportText === true);
  has((a) => a.type === 'critical-finding');
  has((a) => a.type === 'lost-contact' && a.resolution?.cause === 'auto-cleared');
  has((a) => a.level === 'info' && a.state === 'resolved');
  assert.equal(messages.filter((m) => m.type === 'broadcast.upserted.v1').length, 4);
  const hints = messages.filter((m) => m.type === 'alerts.summary-changed.v1');
  assert.ok(hints.length >= 1);
  assert.ok(hints.every((m) => m.seq === undefined && m.stream === 'control'));
  // README table: one row per scenario message, same offsets and types.
  const scenario = fixture.messages
    .filter((m) => /^(alert|broadcast|alerts)\./.test(m.message.type))
    .map((m) => `${m.offsetMs}:${m.message.type}`);
  assert.deepEqual(
    scenario,
    ALERTS_SCENARIO_STEPS.map((s) => `${s.offsetMs}:${s.type}`),
  );
});

test('operations sequence is contiguous after the snapshot', () => {
  const fixture = generateAlertsFixture();
  const seqs = fixture.messages
    .filter((m) => m.message.stream === 'operations')
    .map((m) => m.message.seq as number);
  const start = fixture.snapshots.operations.asOfSeq;
  assert.deepEqual(
    seqs,
    seqs.map((_, i) => start + 1 + i),
  );
});
