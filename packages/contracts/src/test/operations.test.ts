import { test } from 'node:test';
import assert from 'node:assert/strict';
import type {
  ChangeParticipationStateRequest,
  LiveMessage,
  ParticipationUpsertedData,
  SubscribeIncidentResult,
} from '../index.js';
import { validatorFor } from '../index.js';
import { exampleNames, readExample } from './helpers.js';

// Every operations example (ICD-004) validates against its definition; `*.invalid.json` must fail.
test('operations examples: valid ones pass, invalid ones fail', () => {
  const names = exampleNames('operations.');
  assert.ok(names.length >= 20, 'the operations examples exist');
  for (const name of names) {
    const definition = name.split('.')[1] as string;
    const result = validatorFor('operations', definition)(readExample(name));
    assert.equal(result.ok, !name.endsWith('.invalid.json'), name);
  }
});

test('ICD-002 v0.2: merged positions carry fromSeq, a negative fromSeq is rejected', () => {
  const validate = validatorFor('c2', 'AnyLiveMessage');
  assert.equal(validate(readExample('c2.AnyLiveMessage.positions-merged.json')).ok, true);
  assert.equal(
    validate(readExample('c2.AnyLiveMessage.positions-negative-from-seq.invalid.json')).ok,
    false,
  );
});

test('ICD-002 v0.2: subscribeIncident result carries serverTime in strict form', () => {
  const validate = validatorFor<SubscribeIncidentResult>('c2', 'SubscribeIncidentResult');
  const ok = validate(readExample('c2.SubscribeIncidentResult.with-server-time.json'));
  assert.equal(ok.ok, true);
  assert.equal(ok.ok && ok.value.serverTime, '2026-11-25T08:15:31.500Z');
  assert.equal(
    validate(readExample('c2.SubscribeIncidentResult.server-time-with-offset.invalid.json')).ok,
    false,
  );
});

test('generated types: open collection window, fromSeq, and state request are usable', () => {
  const data: ParticipationUpsertedData = {
    participationId: '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02',
    displayName: 'Searcher 01',
    state: 'scanning',
    stateChangedAt: '2026-11-25T08:02:00.000Z',
    trustLevel: 'trained',
    isSimulated: true,
    collectionWindows: [{ from: '2026-11-25T08:02:00.000Z' }],
    version: 2,
  };
  const request: ChangeParticipationStateRequest = { targetState: 'paused', expectedVersion: 2 };
  const envelope: Pick<LiveMessage, 'seq' | 'fromSeq'> = { seq: 124, fromSeq: 121 };
  assert.equal(data.collectionWindows[0]?.to, undefined);
  assert.equal(request.expectedVersion, 2);
  assert.ok((envelope.fromSeq ?? 0) <= (envelope.seq ?? 0));
});
