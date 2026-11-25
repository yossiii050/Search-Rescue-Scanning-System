import { describe, expect, test } from 'vitest';
import type { ParticipantMarker, ParticipantsLayerDescriptor } from '../../map-layers';
import { buildParticipantLayers } from './deck-layers';

const atlas = {
  url: 'data:image/png;base64,AAAA',
  mapping: {
    dot: { x: 0, y: 0, width: 64, height: 64, mask: true as const },
    ring: { x: 64, y: 0, width: 64, height: 64, mask: true as const },
    cross: { x: 128, y: 0, width: 64, height: 64, mask: true as const },
  },
};
const color = (token: string): [number, number, number, number] => [token.length, 2, 3, 255];
// A hill: the terrain rises with the latitude, so a wrong height shows in the result.
const elevation = (_lon: number, lat: number) => (lat - 31) * 1000;
const marker = (id: string, extra: Partial<ParticipantMarker> = {}): ParticipantMarker => ({
  id,
  position: [35, 31],
  shape: 'dot',
  colorToken: '--map-participant-ok',
  isSimulated: false,
  lowAccuracyM: undefined,
  ...extra,
});
const build = (markers: ParticipantMarker[], positions: Map<string, [number, number]>) => {
  const descriptor: ParticipantsLayerDescriptor = {
    kind: 'participants',
    id: 'participants',
    markers,
  };
  return buildParticipantLayers({ descriptor, positions, color, atlas, elevation });
};

describe('buildParticipantLayers', () => {
  test('draws every marker at its animated position, not at the received one', () => {
    const [, , markers] = build([marker('a')], new Map([['a', [35.0005, 31.0002]]]));
    const data = markers?.props.data as { position: [number, number] }[];
    expect(data).toHaveLength(1);
    expect(data[0]?.position[0]).toBe(35.0005);
    expect(data[0]?.position[1]).toBe(31.0002);
  });

  test('markers stand on the terrain surface, not at sea level', () => {
    const [, , markers] = build([marker('a')], new Map([['a', [35, 31.25]]]));
    const data = markers?.props.data as { position: number[] }[];
    expect(data[0]?.position[2]).toBe(250);
  });

  test('a marker without a drawn position is skipped', () => {
    const [, , markers] = build([marker('a'), marker('b')], new Map([['a', [35, 31]]]));
    expect((markers?.props.data as unknown[]).length).toBe(1);
  });

  test('marker shape and color come from the descriptor: shape via the atlas, color via the token', () => {
    const [, , markers] = build(
      [marker('a', { shape: 'cross', colorToken: '--map-participant-lost-contact' })],
      new Map([['a', [35, 31]]]),
    );
    const props = markers?.props as unknown as {
      getIcon: (d: unknown) => string;
      getColor: (d: unknown) => number[];
      iconMapping: typeof atlas.mapping;
      data: unknown[];
    };
    const item = props.data[0];
    expect(props.getIcon(item)).toBe('cross');
    expect(props.iconMapping.cross.mask).toBe(true);
    expect(props.getColor(item)).toEqual(color('--map-participant-lost-contact'));
  });

  test('the accuracy circle is drawn only for low accuracy, in metres', () => {
    const [accuracy] = build(
      [marker('a'), marker('b', { lowAccuracyM: 35 })],
      new Map([
        ['a', [35, 31]],
        ['b', [35.1, 31]],
      ]),
    );
    const props = accuracy?.props as unknown as {
      data: { marker: ParticipantMarker }[];
      radiusUnits: string;
      getRadius: (d: unknown) => number;
    };
    expect(props.data.map((d) => d.marker.id)).toEqual(['b']);
    expect(props.radiusUnits).toBe('meters');
    expect(props.getRadius(props.data[0])).toBe(35);
  });

  test('simulated participants get an extra outline', () => {
    const [, simulated] = build(
      [marker('a'), marker('b', { isSimulated: true })],
      new Map([
        ['a', [35, 31]],
        ['b', [35.1, 31]],
      ]),
    );
    const props = simulated?.props as unknown as { data: { marker: ParticipantMarker }[] };
    expect(props.data.map((d) => d.marker.id)).toEqual(['b']);
  });

  test('layer ids are stable so the engine updates them instead of recreating them', () => {
    const ids = build([marker('a')], new Map([['a', [35, 31]]])).map((layer) => layer.id);
    expect(ids).toEqual([
      'participants-accuracy',
      'participants-simulated',
      'participants-markers',
    ]);
  });
});
