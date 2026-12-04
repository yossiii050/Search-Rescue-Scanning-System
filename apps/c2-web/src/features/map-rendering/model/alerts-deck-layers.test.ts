import { describe, expect, it } from 'vitest';
import type {
  CriticalFindingsLayerDescriptor,
  ParticipantsLayerDescriptor,
} from '../../map-layers';
import {
  buildCriticalFindingsLayers,
  buildParticipantLayers,
  distressPulseState,
} from './deck-layers';
import type { IconAtlas } from './icon-atlas';
import { pickedAlertTarget } from './picking';

const ATLAS = { url: 'data:image/png;base64,', mapping: {} } as unknown as IconAtlas;
const COLOR = (token: string): [number, number, number, number] =>
  token === '--alert-critical' ? [255, 77, 90, 255] : [76, 194, 255, 255];
const ELEVATION = () => 0;

describe('map-rendering alerts layers & picking (S7-24 AC 1–3)', () => {
  it('AC 1 & AC 2: draws participants-distress ring only for inDistress markers and never dims it', () => {
    const descriptor: ParticipantsLayerDescriptor = {
      kind: 'participants',
      id: 'participants',
      markers: [
        {
          id: 'p-sos',
          position: [35.21, 31.77],
          shape: 'dot',
          colorToken: '--map-participant-ok',
          isSimulated: false,
          isSelected: false,
          lowAccuracyM: undefined,
          badges: [],
          badgesMore: 0,
          dimmed: false,
          inDistress: true,
        },
        {
          id: 'p-normal',
          position: [35.22, 31.78],
          shape: 'dot',
          colorToken: '--map-participant-ok',
          isSimulated: false,
          isSelected: false,
          lowAccuracyM: undefined,
          badges: [],
          badgesMore: 0,
          dimmed: true,
          inDistress: false,
        },
      ],
    };

    const layers = buildParticipantLayers({
      descriptor,
      positions: new Map([
        ['p-sos', [35.21, 31.77]],
        ['p-normal', [35.22, 31.78]],
      ]),
      color: COLOR,
      atlas: ATLAS,
      elevation: ELEVATION,
      dimOpacity: 0.4,
      distressPulse: { radiusPx: 24, alpha: 255 },
    });

    const distressLayer = layers.find((layer) => layer.id === 'participants-distress');
    expect(distressLayer).toBeDefined();
    const props = distressLayer?.props as unknown as {
      data: readonly { marker: { id: string } }[];
      getLineColor: [number, number, number, number];
      pickable: boolean;
    };
    expect(props.data.map((d) => d.marker.id)).toEqual(['p-sos']);
    expect(props.getLineColor).toEqual([255, 77, 90, 255]);
    expect(props.pickable).toBe(true);
  });

  it('AC 3: reduced motion produces a steady ring; normal motion pulses at 1 Hz', () => {
    const steady0 = distressPulseState(0, true);
    const steady250 = distressPulseState(250, true);
    const steady750 = distressPulseState(750, true);
    expect(steady0).toEqual(steady250);
    expect(steady250).toEqual(steady750);
    expect(steady0.alpha).toBe(255);

    const pulsePeak = distressPulseState(250, false);
    const pulseTrough = distressPulseState(750, false);
    expect(pulsePeak.radiusPx).toBeGreaterThan(pulseTrough.radiusPx);
    expect(pulsePeak.alpha).toBeGreaterThan(pulseTrough.alpha);
  });

  it('builds a pickable red diamond layer for open Critical findings and picks both alert targets', () => {
    const descriptor: CriticalFindingsLayerDescriptor = {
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
    };

    const layers = buildCriticalFindingsLayers(descriptor, {
      color: COLOR,
      atlas: ATLAS,
      elevation: ELEVATION,
    });
    expect(layers).toHaveLength(1);
    expect(layers[0]?.id).toBe('critical-findings-markers');

    expect(
      pickedAlertTarget({
        layer: { id: 'critical-findings-markers' },
        object: { marker: { alertId: 'cf-1' } },
      }),
    ).toEqual({ kind: 'finding', alertId: 'cf-1' });

    expect(
      pickedAlertTarget({
        layer: { id: 'participants-distress' },
        object: { marker: { id: 'p-sos' } },
      }),
    ).toEqual({ kind: 'distress', participationId: 'p-sos' });

    expect(
      pickedAlertTarget({ layer: { id: 'participants-markers' }, object: {} }),
    ).toBeUndefined();
  });
});
