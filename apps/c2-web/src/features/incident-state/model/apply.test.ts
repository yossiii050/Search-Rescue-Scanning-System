import { describe, expect, test } from 'vitest';
import {
  INCIDENT_ID,
  P1,
  P2,
  P3,
  baseFixture,
  commStatusMessage,
  position,
  positionsMessage,
  summary,
} from '../../../test/fixture-builders';
import { applyMessage, applyOperationsSnapshot, applyTelemetrySnapshot } from './apply';
import { EMPTY_INCIDENT_DATA } from './types';

const fixture = baseFixture();
const loaded = applyOperationsSnapshot(
  applyTelemetrySnapshot(EMPTY_INCIDENT_DATA, fixture.snapshots.telemetry),
  fixture.snapshots.operations,
);

describe('snapshots', () => {
  test('the two snapshots merge into one participant each, whichever comes first', () => {
    const otherOrder = applyTelemetrySnapshot(
      applyOperationsSnapshot(EMPTY_INCIDENT_DATA, fixture.snapshots.operations),
      fixture.snapshots.telemetry,
    );
    expect(otherOrder.participants).toEqual(loaded.participants);
    expect(loaded.participantIds.toSorted()).toEqual([P1, P2, P3]);
  });

  test('a telemetry snapshot replaces telemetry data and keeps summaries', () => {
    const next = applyTelemetrySnapshot(loaded, {
      asOfSeq: 9,
      participants: [{ participationId: P2, commStatus: 'no-comms', position: position(P2, 31.9) }],
    });
    expect(next.participants[P1]).toEqual({
      participationId: P1,
      summary: summary(P1, 'Searcher 01'),
    });
    expect(next.participants[P2]).toMatchObject({
      commStatus: 'no-comms',
      position: { lat: 31.9 },
    });
  });

  test('a participant that only the replaced snapshot knew disappears', () => {
    const telemetryOnly = applyTelemetrySnapshot(EMPTY_INCIDENT_DATA, fixture.snapshots.telemetry);
    const next = applyTelemetrySnapshot(telemetryOnly, { asOfSeq: 1, participants: [] });
    expect(next.participantIds).toEqual([]);
    expect(next.participants).toEqual({});
  });

  test('an operations snapshot replaces the incident and the summaries', () => {
    const next = applyOperationsSnapshot(loaded, {
      ...fixture.snapshots.operations,
      participants: [summary(P1, 'Renamed')],
    });
    expect(next.participants[P1]?.summary?.displayName).toBe('Renamed');
    expect(next.participants[P1]?.position?.lat).toBe(31.01); // telemetry kept
    expect(next.participants[P3]).toBeUndefined();
    expect(next.incident?.incidentId).toBe(INCIDENT_ID);
  });
});

describe('messages', () => {
  test('comm status replaces the previous source flags instead of merging them', () => {
    const withFlags = commStatusMessage(1, P1, 'ok');
    withFlags.data = { ...withFlags.data, sourceFlags: ['clock-skew'] };
    const flagged = applyMessage(loaded, withFlags);
    expect(flagged.participants[P1]?.sourceFlags).toEqual(['clock-skew']);
    const cleared = applyMessage(flagged, commStatusMessage(2, P1, 'no-comms'));
    expect(cleared.participants[P1]?.sourceFlags).toBeUndefined();
    expect(cleared.participants[P1]?.commStatus).toBe('no-comms');
  });

  test('a message that changes nothing returns the same data object', () => {
    const unknown = {
      ...positionsMessage(1, position(P1, 1)),
      type: 'future.type.v3',
    } as unknown as Parameters<typeof applyMessage>[1];
    expect(applyMessage(loaded, unknown)).toBe(loaded);
  });

  test('the data of an earlier state is never mutated', () => {
    const before = structuredClone(loaded);
    applyMessage(loaded, positionsMessage(1, position(P2, 31.7)));
    expect(loaded).toEqual(before);
  });
});
