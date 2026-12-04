import type { Alert } from '@sar/contracts';
import { describe, expect, it } from 'vitest';
import type { Participant } from '../../incident-state';
import { criticalFindingsLayerOf } from './critical-findings-layer';
import { createParticipantsLayerBuilder, markerOf } from './participants-layer';

function makeParticipant(id: string): Participant {
  return {
    participationId: id,
    commStatus: 'ok',
    position: {
      participationId: id,
      lat: 31.7683,
      lon: 35.2137,
      horizontalAccuracyM: 5,
      deviceTime: '2026-12-03T10:00:00.000Z',
      receivedAt: '2026-12-03T10:00:00.000Z',
      lowAccuracy: false,
      sourceType: 'simulator',
    },
    summary: {
      participationId: id,
      displayName: `Searcher ${id}`,
      state: 'scanning',
      trustLevel: 'trained',
      isSimulated: true,
      version: 1,
    },
  };
}

describe('map-layers alerts descriptors (S7-24 AC 1, AC 2)', () => {
  it('AC 1: marks inDistress only for participants in the open-SOS set', () => {
    const p1 = makeParticipant('p-1');
    const p2 = makeParticipant('p-2');
    const build = createParticipantsLayerBuilder();

    const layer = build(
      ['p-1', 'p-2'],
      { 'p-1': p1, 'p-2': p2 },
      undefined,
      new Set(),
      new Set(['p-1']),
    );

    expect(layer.markers.find((m) => m.id === 'p-1')?.inDistress).toBe(true);
    expect(layer.markers.find((m) => m.id === 'p-2')?.inDistress).toBe(false);
  });

  it('AC 2: In distress participant is never dimmed when another participant is selected', () => {
    const p1 = makeParticipant('p-1');
    const p3 = makeParticipant('p-3');

    const mDistress = markerOf(p1, 'p-2', new Set(), new Set(['p-1']));
    const mNormal = markerOf(p3, 'p-2', new Set(), new Set(['p-1']));

    expect(mDistress?.inDistress).toBe(true);
    expect(mDistress?.dimmed).toBe(false);
    expect(mNormal?.inDistress).toBe(false);
    expect(mNormal?.dimmed).toBe(true);
  });

  it('builds red diamond critical-finding markers only for open findings with positions', () => {
    const withPos: Alert = {
      alertId: 'cf-1',
      incidentId: 'inc-1',
      type: 'critical-finding',
      level: 'critical',
      state: 'open',
      raisedAt: '2026-12-03T10:00:00.000Z',
      position: { lat: 31.77, lon: 35.22 },
      data: {},
      version: 1,
    };
    const withoutPos: Alert = {
      ...withPos,
      alertId: 'cf-2',
      position: undefined,
    };

    expect(criticalFindingsLayerOf([])).toBeUndefined();
    const layer = criticalFindingsLayerOf([withPos, withoutPos]);
    expect(layer).toEqual({
      kind: 'critical-findings',
      id: 'critical-findings',
      markers: [
        {
          alertId: 'cf-1',
          position: [35.22, 31.77],
          shape: 'diamond',
          colorToken: '--alert-critical',
        },
      ],
    });
  });
});
