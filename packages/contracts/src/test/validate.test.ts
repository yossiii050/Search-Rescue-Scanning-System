import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateFixture, validateLiveMessage } from '../validate.js';
import { exampleNames, fixtureNames, readExample, readFixture } from './helpers.js';

const issuesOf = (name: string) => {
  const result = validateFixture(readFixture(name));
  assert.equal(result.ok, false, `${name} must be rejected`);
  return result.ok ? [] : result.issues;
};

test('valid fixtures pass: the repository example and the rich test fixture', () => {
  assert.equal(validateFixture(readExample('c2.MockFixture.minimal.json')).ok, true);
  assert.equal(validateFixture(readFixture('valid-rich.fixture.json')).ok, true);
});

test('every invalid test fixture fails validation', () => {
  const names = fixtureNames('invalid-');
  assert.ok(names.length >= 7, 'the invalid fixtures exist');
  for (const name of names) assert.equal(validateFixture(readFixture(name)).ok, false, name);
});

test('an unknown message type points at the message, not at every variant', () => {
  const issues = issuesOf('invalid-message-type.fixture.json');
  assert.deepEqual(issues, [
    {
      path: '/messages/0/message/type',
      message: 'unknown live message type "participant.position.v1"',
    },
  ]);
});

test('an invalid field inside a message is reported with its full path', () => {
  const issues = issuesOf('invalid-message-field.fixture.json');
  assert.ok(
    issues.some((i) => i.path === '/messages/0/message/data/items/0/lat'),
    JSON.stringify(issues),
  );
});

test('a message on the wrong stream is rejected', () => {
  const issues = issuesOf('invalid-wrong-stream.fixture.json');
  assert.ok(
    issues.some((i) => i.path === '/messages/0/message/stream'),
    JSON.stringify(issues),
  );
});

test('messages out of play order are rejected', () => {
  const issues = issuesOf('invalid-unordered-offsets.fixture.json');
  assert.ok(
    issues.some((i) => i.message.includes('play order')),
    JSON.stringify(issues),
  );
});

test('an invalid snapshot is reported under its snapshot path', () => {
  const issues = issuesOf('invalid-snapshot.fixture.json');
  assert.ok(
    issues.some(
      (i) => i.path === '/snapshots/operations/incident' && i.message.includes('searchAreaShape'),
    ),
    JSON.stringify(issues),
  );
});

test('a missing top-level field is reported', () => {
  const issues = issuesOf('invalid-missing-incident-id.fixture.json');
  assert.ok(
    issues.some((i) => i.message.includes('incidentId')),
    JSON.stringify(issues),
  );
});

test('server time without exactly three fractional digits is rejected (strict Time)', () => {
  const issues = issuesOf('invalid-time-precision.fixture.json');
  assert.ok(
    issues.some((i) => i.path === '/messages/0/message/time'),
    JSON.stringify(issues),
  );
});

test('non-object input and non-JSON shapes are rejected without throwing', () => {
  for (const bad of [null, 42, 'x', [], {}]) assert.equal(validateFixture(bad).ok, false);
});

test('the live message examples behave as named (valid, or *.invalid.json must fail)', () => {
  const names = exampleNames('c2.AnyLiveMessage.');
  assert.ok(names.length >= 8);
  for (const name of names) {
    const ok = validateLiveMessage(readExample(name)).ok;
    assert.equal(ok, !name.endsWith('.invalid.json'), name);
  }
});

test('a control message with seq is rejected (ICD-002 section 3)', () => {
  assert.equal(
    validateLiveMessage(readExample('c2.AnyLiveMessage.resync-with-seq.invalid.json')).ok,
    false,
  );
});
