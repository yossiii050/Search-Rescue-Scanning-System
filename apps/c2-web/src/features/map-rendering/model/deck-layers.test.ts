import { describe, expect, test } from 'vitest';
import type { ParticipantMarker, ParticipantsLayerDescriptor } from '../../map-layers';
import {
  buildCoverageGapsLayers,
  buildCoverageGroupLayers,
  buildParticipantLayers,
  buildTailLayers,
  buildRawTrackLayers,
  buildReferencePointLayers,
  buildSearchAreaLayers,
  buildTasksLayers,
} from './deck-layers';

const atlas = {
  url: 'data:image/png;base64,AAAA',
  mapping: {
    dot: { x: 0, y: 0, width: 64, height: 64, mask: true as const },
    ring: { x: 64, y: 0, width: 64, height: 64, mask: true as const },
    cross: { x: 128, y: 0, width: 64, height: 64, mask: true as const },
    diamond: { x: 192, y: 0, width: 64, height: 64, mask: true as const },
    square: { x: 256, y: 0, width: 64, height: 64, mask: true as const },
    triangle: { x: 320, y: 0, width: 64, height: 64, mask: true as const },
    'badge-commander': { x: 384, y: 0, width: 64, height: 64, mask: true as const },
    'badge-leader': { x: 448, y: 0, width: 64, height: 64, mask: true as const },
    'badge-medic': { x: 512, y: 0, width: 64, height: 64, mask: true as const },
    'badge-armed': { x: 576, y: 0, width: 64, height: 64, mask: true as const },
    'badge-more': { x: 640, y: 0, width: 64, height: 64, mask: true as const },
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
  isSelected: false,
  lowAccuracyM: undefined,
  badges: [],
  badgesMore: 0,
  dimmed: false,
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

const buildById = (markers: ParticipantMarker[], positions: Map<string, [number, number]>) =>
  Object.fromEntries(build(markers, positions).map((layer) => [layer.id, layer]));

describe('buildParticipantLayers', () => {
  test('draws every marker at its animated position, not at the received one', () => {
    const { 'participants-markers': markers } = buildById(
      [marker('a')],
      new Map([['a', [35.0005, 31.0002]]]),
    );
    const data = markers?.props.data as { position: [number, number] }[];
    expect(data).toHaveLength(1);
    expect(data[0]?.position[0]).toBe(35.0005);
    expect(data[0]?.position[1]).toBe(31.0002);
  });

  test('markers stand on the terrain surface, not at sea level', () => {
    const { 'participants-markers': markers } = buildById(
      [marker('a')],
      new Map([['a', [35, 31.25]]]),
    );
    const data = markers?.props.data as { position: number[] }[];
    expect(data[0]?.position[2]).toBe(250);
  });

  test('a marker without a drawn position is skipped', () => {
    const { 'participants-markers': markers } = buildById(
      [marker('a'), marker('b')],
      new Map([['a', [35, 31]]]),
    );
    expect((markers?.props.data as unknown[]).length).toBe(1);
  });

  test('marker shape and color come from the descriptor: shape via the atlas, color via the token', () => {
    const { 'participants-markers': markers } = buildById(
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
    const { 'participants-accuracy': accuracy } = buildById(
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
    const { 'participants-simulated': simulated } = buildById(
      [marker('a'), marker('b', { isSimulated: true })],
      new Map([
        ['a', [35, 31]],
        ['b', [35.1, 31]],
      ]),
    );
    const props = simulated?.props as unknown as { data: { marker: ParticipantMarker }[] };
    expect(props.data.map((d) => d.marker.id)).toEqual(['b']);
  });

  test('the selected participant gets a highlight ring and the markers can be picked', () => {
    const layers = buildById(
      [marker('a'), marker('b', { isSelected: true })],
      new Map([
        ['a', [35, 31]],
        ['b', [35.1, 31]],
      ]),
    );
    const ring = layers['participants-selected']?.props as unknown as {
      data: { marker: ParticipantMarker }[];
    };
    expect(ring.data.map((d) => d.marker.id)).toEqual(['b']);
    expect(layers['participants-markers']?.props.pickable).toBe(true);
  });

  test('layer ids are stable so the engine updates them instead of recreating them', () => {
    const ids = build([marker('a')], new Map([['a', [35, 31]]])).map((layer) => layer.id);
    expect(ids).toEqual([
      'participants-accuracy',
      'participants-simulated',
      'participants-selected',
      'participants-distress',
      'participants-badges',
      'participants-markers',
    ]);
  });

  test('role badges are drawn beside the marker: one icon per badge, a "+" for the rest, role colors (S6U-07)', () => {
    const layers = buildById(
      [
        marker('a', { badges: ['leader', 'medic'], badgesMore: 1 }),
        marker('b', { badges: ['armed'], badgesMore: 0 }),
        marker('c'),
      ],
      new Map([
        ['a', [35, 31]],
        ['b', [35.1, 31]],
        ['c', [35.2, 31]],
      ]),
    );
    const badges = layers['participants-badges'] as unknown as {
      props: {
        data: { icon: string; colorToken: string; offset: [number, number] }[];
        parameters: { depthCompare: string };
      };
    };
    expect(badges.props.data.map((b) => b.icon)).toEqual([
      'badge-leader',
      'badge-medic',
      'badge-more',
      'badge-armed',
    ]);
    expect(badges.props.data.map((b) => b.colorToken)).toEqual([
      '--role-command',
      '--role-medic',
      '--role-command',
      '--role-armed',
    ]);
    // Side by side, to the upper right of the marker; never under buildings or other layers.
    const xs = badges.props.data.slice(0, 3).map((b) => b.offset[0]);
    expect(xs).toEqual([...xs].sort((p, q) => p - q));
    expect(badges.props.parameters.depthCompare).toBe('always');
  });
});

describe('area layers', () => {
  const area = { color, elevation };

  test('the search area outline follows the terrain: every vertex is lifted to the height under it', () => {
    const [outline] = buildSearchAreaLayers(
      {
        kind: 'search-area',
        id: 'search-area',
        rings: [
          [
            [35, 31],
            [35.001, 31.2],
            [35, 31],
          ],
        ],
        colorToken: '--map-search-area',
      },
      area,
    );
    const props = outline?.props as unknown as {
      data: { path: number[][] }[];
      getColor: number[];
      widthUnits: string;
    };
    expect(props.data).toHaveLength(1);
    const heights = props.data[0]?.path.map((p) => p[2] ?? Number.NaN) ?? [];
    expect(heights[0]).toBe(0);
    expect(heights[1]).toBeCloseTo(200, 6);
    expect(heights[2]).toBe(0);
    expect(props.getColor).toEqual(color('--map-search-area'));
    expect(props.widthUnits).toBe('pixels');
  });

  test('a multi-ring area gives one path per ring', () => {
    const [outline] = buildSearchAreaLayers(
      {
        kind: 'search-area',
        id: 'search-area',
        rings: [
          [
            [35, 31],
            [35.1, 31],
            [35, 31],
          ],
          [
            [35.01, 31],
            [35.02, 31],
            [35.01, 31],
          ],
        ],
        colorToken: '--map-search-area',
      },
      area,
    );
    expect((outline?.props as unknown as { data: unknown[] }).data).toHaveLength(2);
  });

  test('the height is worked out when the layer is built, so the data changes when the terrain loads', () => {
    const descriptor = {
      kind: 'reference-points' as const,
      id: 'reference-points' as const,
      points: [
        {
          id: 'primary',
          position: [35, 31.5] as const,
          shape: 'diamond' as const,
          colorToken: '--map-reference-point',
        },
      ],
    };
    const before = buildReferencePointLayers(descriptor, { ...area, atlas, elevation: () => 0 })[0]
      ?.props.data;
    const after = buildReferencePointLayers(descriptor, { ...area, atlas, elevation: () => 706 })[0]
      ?.props.data;
    expect(before).not.toBe(after);
    expect((after as { position: number[] }[])[0]?.position[2]).toBe(706);
  });

  test('the primary reference point is a diamond on the terrain', () => {
    const [layer] = buildReferencePointLayers(
      {
        kind: 'reference-points',
        id: 'reference-points',
        points: [
          {
            id: 'primary',
            position: [35, 31.5],
            shape: 'diamond',
            colorToken: '--map-reference-point',
          },
        ],
      },
      { ...area, atlas },
    );
    const props = layer?.props as unknown as {
      data: { position: number[] }[];
      getIcon: (d: unknown) => string;
      getPosition: (d: unknown) => number[];
    };
    expect(props.getIcon(props.data[0])).toBe('diamond');
    expect(props.getPosition(props.data[0])).toEqual([35, 31.5, 500]);
    expect(layer?.id).toBe('reference-points-markers');
  });

  test('reference points show their localised type label on the map (FR-206 AC 1)', () => {
    const layers = buildReferencePointLayers(
      {
        kind: 'reference-points',
        id: 'reference-points',
        points: [
          {
            id: 'rp-pls',
            position: [35, 31.5],
            shape: 'triangle',
            colorToken: '--map-reference-point',
            type: 'pls',
            isPrimary: false,
          },
        ],
      },
      { ...area, atlas, typeLabel: (code) => `type:${code}` },
    );
    const labelLayer = layers.find((l) => l.id === 'reference-points-labels');
    expect(labelLayer).toBeDefined();
    const props = labelLayer?.props as unknown as {
      data: { label: string }[];
      getText: (d: unknown) => string;
    };
    expect(props.getText(props.data[0])).toBe('type:pls');
  });
});

describe('coverage layers (S3-13 AC 1, 2, 3)', () => {
  const ring: [number, number][] = [
    [35, 31],
    [35.001, 31],
    [35.001, 31.001],
    [35, 31],
  ];
  const poly = (id: string) => ({ id, rings: [ring] });
  const descriptor = {
    kind: 'coverage' as const,
    id: 'coverage' as const,
    groups: [],
    normalColorToken: '--map-coverage',
    lowAccuracyColorToken: '--map-coverage-low-accuracy',
  };
  const input = { color, elevation };
  const group = { id: 'p1', normal: [poly('a'), poly('b')], lowAccuracy: [poly('c')] };

  test('a participation draws one layer for all its overlapping polygons, so the overlap is not stacked', () => {
    const { normal } = buildCoverageGroupLayers(descriptor, group, input);
    expect(normal).toHaveLength(1);
    expect(normal[0]?.props.data as unknown[]).toHaveLength(2);
    const params = normal[0]?.props.parameters as Record<string, unknown>;
    expect(params.stencilPassOperation).toBe('invert');
  });

  test('low-accuracy coverage has its own layer, color and opacity, drawn only where it differs', () => {
    const { normal, lowAccuracy } = buildCoverageGroupLayers(descriptor, group, input);
    expect(lowAccuracy).toHaveLength(1);
    const fill = (l?: { props: unknown }) => (l?.props as { getFillColor: number[] }).getFillColor;
    expect(fill(lowAccuracy[0])).not.toEqual(fill(normal[0]));
  });

  test('a group without low-accuracy items draws no low-accuracy layer', () => {
    const { lowAccuracy } = buildCoverageGroupLayers(
      descriptor,
      { ...group, lowAccuracy: [] },
      input,
    );
    expect(lowAccuracy).toEqual([]);
  });

  test('polygons stand on the terrain surface', () => {
    const { normal } = buildCoverageGroupLayers(descriptor, group, input);
    const data = normal[0]?.props.data as { polygon: number[][][] }[];
    expect(data[0]?.polygon[0]?.[0]?.[2]).toBe(0);
    expect(data[0]?.polygon[0]?.[2]?.[2]).toBeCloseTo(1, 6);
  });

  test('the gaps layer draws the uncovered polygons and nothing when there are none', () => {
    const gaps = {
      kind: 'coverage-gaps' as const,
      id: 'coverage-gaps' as const,
      polygons: [[ring]],
      colorToken: '--map-coverage-gaps',
    };
    expect(buildCoverageGapsLayers(gaps, input)).toHaveLength(1);
    expect(buildCoverageGapsLayers({ ...gaps, polygons: [] }, input)).toEqual([]);
  });
});

describe('raw-track deck.gl layers (FR-611, FR-603 AC 3, FR-604 AC 2, NFR-106)', () => {
  test('emits stable per-participation layer ids with solid coverage segments and dashed gap/over-foot-speed segments', () => {
    const layers = buildRawTrackLayers(
      {
        kind: 'raw-tracks',
        id: 'raw-tracks',
        tracks: [
          {
            participationId: 'p-1',
            points: [
              { position: [35, 31], shape: 'dot', colorToken: '--map-track-used', status: 'used' },
              {
                position: [35.001, 31.001],
                shape: 'cross',
                colorToken: '--map-track-excluded-accuracy',
                status: 'excluded-accuracy',
              },
              {
                position: [35.002, 31.002],
                shape: 'ring',
                colorToken: '--map-track-low-accuracy',
                status: 'low-accuracy',
              },
            ],
            segments: [
              {
                from: [35, 31],
                to: [35.001, 31.001],
                dashStyle: 'solid',
                colorToken: '--map-track-segment-coverage',
                kind: 'coverage',
              },
              {
                from: [35.001, 31.001],
                to: [35.002, 31.002],
                dashStyle: 'long-dash',
                colorToken: '--map-track-segment-gap',
                kind: 'gap',
              },
              {
                from: [35.002, 31.002],
                to: [35.003, 31.003],
                dashStyle: 'short-dash',
                colorToken: '--map-track-segment-over-foot-speed',
                kind: 'over-foot-speed',
              },
            ],
          },
          {
            participationId: 'p-2',
            points: [
              {
                position: [35.01, 31.01],
                shape: 'square',
                colorToken: '--map-track-outside-window',
                status: 'outside-window',
              },
            ],
            segments: [],
          },
        ],
      },
      { color, atlas, elevation },
    );

    expect(layers.map((layer) => layer.id)).toEqual([
      'raw-tracks-segments-p-1',
      'raw-tracks-points-p-1',
      'raw-tracks-segments-p-2',
      'raw-tracks-points-p-2',
    ]);

    const p1Segments = layers[0]?.props as unknown as {
      data: Array<{ dashStyle: string; colorToken: string }>;
    };
    // 1 solid + 3 long-dash + 5 short-dash = 9 sub-paths
    expect(p1Segments.data.filter((d) => d.dashStyle === 'solid')).toHaveLength(1);
    expect(p1Segments.data.filter((d) => d.dashStyle === 'long-dash')).toHaveLength(3);
    expect(p1Segments.data.filter((d) => d.dashStyle === 'short-dash')).toHaveLength(5);

    const p1Points = layers[1]?.props as unknown as {
      data: unknown[];
      getIcon: (d: unknown) => string;
    };
    expect(p1Points.data).toHaveLength(3);
    expect(p1Points.data.map((d) => p1Points.getIcon(d))).toEqual(['dot', 'cross', 'ring']);
  });
});

describe('buildTasksLayers (S6-25, FR-401, FR-608)', () => {
  test('returns empty list when descriptor has no tasks', () => {
    expect(
      buildTasksLayers(
        { kind: 'tasks', id: 'tasks', tasks: [] },
        { color, elevation, formatLabel: (task) => task.name },
      ),
    ).toEqual([]);
  });

  test('builds fill, outline, and label layers with terrain elevation and formatted coverage %', () => {
    const layers = buildTasksLayers(
      {
        kind: 'tasks',
        id: 'tasks',
        tasks: [
          {
            taskId: 'task-1',
            name: 'Sector A',
            state: 'in-progress',
            rings: [
              [
                [34.9, 31.0],
                [34.92, 31.0],
                [34.92, 31.1],
                [34.9, 31.1],
                [34.9, 31.0],
              ],
            ],
            colorToken: '--map-coverage',
            labelPosition: [34.91, 31.05],
            coveredPct: 62.5,
          },
        ],
      },
      {
        color,
        elevation,
        formatLabel: (task) =>
          task.coveredPct !== undefined ? `${task.name} · ${task.coveredPct}%` : task.name,
      },
    );

    expect(layers.map((layer) => layer.id)).toEqual([
      'tasks-fill',
      'tasks-outline',
      'tasks-labels',
    ]);

    const labels = layers[2]?.props as unknown as {
      data: { text: string; position: [number, number, number] }[];
      getText: (d: { text: string }) => string;
    };
    expect(labels.data).toHaveLength(1);
    expect(labels.getText(labels.data[0]!)).toBe('Sector A · 62.5%');
    expect(labels.data[0]?.position[2]).toBeCloseTo(50, 6);
  });
});

describe('dimmed participant markers (S6U-08)', () => {
  test('a dimmed marker keeps its color and fades in alpha only; coverage and badges follow, nothing is hidden (S6U-08)', () => {
    const layers = Object.fromEntries(
      buildParticipantLayers({
        descriptor: {
          kind: 'participants',
          id: 'participants',
          markers: [marker('a', { dimmed: true }), marker('b')],
        },
        positions: new Map([
          ['a', [35, 31]],
          ['b', [35.1, 31]],
        ]),
        color,
        atlas,
        elevation,
        dimOpacity: 0.6,
        fadeMs: 220,
      }).map((layer) => [layer.id, layer]),
    );
    const markers = layers['participants-markers'] as unknown as {
      props: {
        data: { marker: { id: string } }[];
        getColor: (d: unknown) => number[];
        transitions: { getColor: number };
      };
    };
    const [a, b] = markers.props.data;
    expect(markers.props.getColor(a)).toEqual([
      ...color('--map-participant-ok').slice(0, 3),
      Math.round(255 * 0.6),
    ]);
    expect(markers.props.getColor(b)[3]).toBe(255);
    expect(markers.props.getColor(a)[3]).toBeGreaterThan(0);
    expect(markers.props.transitions.getColor).toBe(220);
  });

  test('no fade transition under reduced motion (fade length 0)', () => {
    const layers = buildById([marker('a', { dimmed: true })], new Map([['a', [35, 31]]]));
    const markers = layers['participants-markers'] as unknown as {
      props: { transitions?: unknown };
    };
    expect(markers.props.transitions).toBeFalsy();
  });
});

describe('movement tails (S6U-10 AC 2)', () => {
  test('a tail is a thin line on the terrain, alpha from its age, depth ignored', () => {
    const layers = buildTailLayers(
      {
        kind: 'tails',
        id: 'tails',
        segments: [
          { from: [35, 31], to: [35.1, 31], alpha: 0.5 },
          { from: [35.1, 31], to: [35.2, 31], alpha: 1 },
        ],
      },
      { color, elevation },
    );
    const line = layers[0] as unknown as {
      id: string;
      props: {
        data: { from: number[]; to: number[]; color: number[] }[];
        parameters: { depthCompare: string };
      };
    };
    expect(line.id).toBe('movement-tails');
    expect(line.props.data[0]?.from[2]).toBeCloseTo(0, 6); // elevation at lat 31 is 0
    expect(line.props.data[0]?.color[3]).toBe(Math.round(255 * 0.5));
    expect(line.props.data[1]?.color[3]).toBe(255);
    expect(line.props.parameters.depthCompare).toBe('always');
  });
});
