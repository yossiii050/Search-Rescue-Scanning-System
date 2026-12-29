import { describe, expect, it, vi } from 'vitest';
import type { MapDataSnapshot, OwnPosition } from '../core';
import { bindMapData } from './bind-map-data';
import {
  HEADING_WEDGE_LENGTH_M,
  COVERAGE_SOURCE,
  POSITION_SOURCE,
  SEARCH_AREA_SOURCE,
  TASK_AREA_SOURCE,
  TRACK_SOURCE,
  circleRing,
  destination,
  headingWedge,
  overlayLayers,
  positionData,
  searchAreaData,
  taskAreaData,
  trackData,
} from './layers';

const polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [35.0, 31.0],
      [35.01, 31.0],
      [35.01, 31.01],
      [35.0, 31.0],
    ],
  ],
} as const;

const position: OwnPosition = {
  lonLat: [35.005, 31.005],
  accuracyM: 12,
  headingDeg: 90,
  lowAccuracy: false,
  at: '2026-12-07T10:00:00Z',
};

// One reference, as the core keeps it between changes.
const NO_COVERAGE: MapDataSnapshot['ownCoverage'] = [];

function snapshot(overrides: Partial<MapDataSnapshot> = {}): MapDataSnapshot {
  return {
    ownPosition: null,
    ownTrack: [],
    trackVersion: 0,
    ownCoverage: NO_COVERAGE,
    taskArea: null,
    searchArea: null,
    lowAccuracyThresholdM: 25,
    ...overrides,
  };
}

describe('geometry helpers', () => {
  it('destination moves roughly the asked distance', () => {
    const [lon, lat] = destination([35.0, 31.0], 0, 1113.2);
    expect(lon).toBeCloseTo(35.0, 6);
    expect(lat).toBeCloseTo(31.01, 4);
  });

  it('circleRing is a closed ring of 65 points at the radius', () => {
    const ring = circleRing([35.0, 31.0], 100);
    expect(ring).toHaveLength(65);
    expect(ring[0]).toEqual(ring.at(-1));
    const north = ring[0]!;
    expect((north[1] - 31.0) * 111_320).toBeCloseTo(100, 0);
  });

  it('headingWedge starts and ends at the position and points along the heading', () => {
    const wedge = headingWedge([35.0, 31.0], 0, 20);
    expect(wedge[0]).toEqual([35.0, 31.0]);
    expect(wedge.at(-1)).toEqual([35.0, 31.0]);
    const tip = wedge[2]!;
    expect(tip[1]).toBeGreaterThan(31.0);
    expect(tip[0]).toBeCloseTo(35.0, 8);
  });
});

describe('overlay sources (FR descriptors, S8-22 AC 1)', () => {
  it('the search area layer: empty without an area, its polygon with one', () => {
    expect(searchAreaData(snapshot()).features).toHaveLength(0);
    const data = searchAreaData(snapshot({ searchArea: { geometry: polygon, shape: null } }));
    expect(data.features[0]?.geometry).toMatchObject({
      type: 'Polygon',
      coordinates: polygon.coordinates,
    });
  });

  it('the task area layer: empty without a task, its polygon with one', () => {
    expect(taskAreaData(snapshot()).features).toHaveLength(0);
    const data = taskAreaData(
      snapshot({
        taskArea: { taskId: 't1', taskName: 'North slope', geometry: polygon, sweepWidthM: 20 },
      }),
    );
    expect(data.features[0]?.geometry.type).toBe('Polygon');
  });

  it('the track layer: one MultiLineString per snapshot, one line per segment, no line across a gap', () => {
    const segmentA = [
      [35.0, 31.0],
      [35.001, 31.0],
    ] as const;
    const segmentB = [
      [35.002, 31.001],
      [35.003, 31.001],
    ] as const;
    const data = trackData(snapshot({ ownTrack: [segmentA, segmentB], trackVersion: 2 }));
    expect(data.features).toHaveLength(1);
    expect(data.features[0]?.geometry).toEqual({
      type: 'MultiLineString',
      coordinates: [segmentA, segmentB],
    });
  });

  it('the track layer drops a one-point segment (nothing to draw)', () => {
    const data = trackData(snapshot({ ownTrack: [[[35.0, 31.0]]], trackVersion: 1 }));
    expect(data.features).toHaveLength(0);
  });

  it('the position layer: accuracy circle, heading wedge, and dot', () => {
    const data = positionData(snapshot({ ownPosition: position }));
    const kinds = data.features.map((feature) => feature.properties.kind);
    expect(kinds).toEqual(['accuracy', 'heading', 'position']);
    expect(data.features[0]?.properties.low).toBe(false);
    const wedge = data.features[1]!;
    expect(wedge.geometry.coordinates).toEqual([
      headingWedge(position.lonLat, 90, HEADING_WEDGE_LENGTH_M),
    ]);
  });

  it('the position layer: no wedge without a heading, nothing without a position', () => {
    const data = positionData(
      snapshot({ ownPosition: { ...position, headingDeg: null, lowAccuracy: true } }),
    );
    expect(data.features.map((feature) => feature.properties.kind)).toEqual([
      'accuracy',
      'position',
    ]);
    expect(data.features[0]?.properties.low).toBe(true);
    expect(positionData(snapshot()).features).toHaveLength(0);
  });
});

describe('overlay layers (S8-22 AC 1)', () => {
  const token = (name: string) => `token(${name})`;
  const layers = overlayLayers(token);
  const byId = Object.fromEntries(layers.map((layer) => [layer.id, layer]));

  it('draws every layer of the direction §4.1, bottom to top', () => {
    expect(layers.map((layer) => layer.id)).toEqual([
      'search-area-line',
      'task-area-fill',
      'task-area-line',
      'own-coverage-fill',
      'track-glow',
      'track-core',
      'accuracy-fill',
      'accuracy-line',
      'heading-wedge',
      'position-dot',
    ]);
  });

  it('every color comes from a design token', () => {
    const paints = JSON.stringify(layers);
    expect(paints).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(paints).toContain('token(--map-track-own)');
    expect(paints).toContain('token(--map-task-area)');
    expect(paints).toContain('token(--map-search-area)');
    expect(paints).toContain('token(--map-position)');
  });

  it('the accuracy circle switches to the warn color when the fix is low accuracy (FR-512)', () => {
    const fill = byId['accuracy-fill'] as { paint: Record<string, unknown> };
    expect(fill.paint['fill-color']).toEqual([
      'case',
      ['get', 'low'],
      'token(--status-warn)',
      'token(--map-accuracy)',
    ]);
    const line = byId['accuracy-line'] as { paint: Record<string, unknown> };
    expect(line.paint['line-color']).toEqual([
      'case',
      ['get', 'low'],
      'token(--status-warn)',
      'token(--map-accuracy)',
    ]);
  });
});

describe('bindMapData', () => {
  function fakeStore(initial: MapDataSnapshot) {
    let current = initial;
    const listeners = new Set<() => void>();
    return {
      getSnapshot: () => current,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      set(next: MapDataSnapshot) {
        current = next;
        for (const listener of listeners) listener();
      },
    };
  }

  it('writes every source once up front', () => {
    const target = { setData: vi.fn() };
    bindMapData(fakeStore(snapshot()), target);
    expect(target.setData.mock.calls.map(([id]) => id)).toEqual([
      SEARCH_AREA_SOURCE,
      TASK_AREA_SOURCE,
      COVERAGE_SOURCE,
      TRACK_SOURCE,
      POSITION_SOURCE,
    ]);
  });

  it('updates the track source only when trackVersion changed (core contract)', () => {
    const store = fakeStore(snapshot({ ownTrack: [], trackVersion: 1 }));
    const target = { setData: vi.fn() };
    bindMapData(store, target);
    target.setData.mockClear();

    // A new position, same track version: the track source is untouched.
    store.set(snapshot({ ownPosition: position, trackVersion: 1 }));
    expect(target.setData.mock.calls.map(([id]) => id)).toEqual([POSITION_SOURCE]);

    target.setData.mockClear();
    store.set(snapshot({ ownPosition: position, trackVersion: 2 }));
    expect(target.setData.mock.calls.map(([id]) => id)).toEqual([TRACK_SOURCE]);
  });

  it('draws the own coverage, low accuracy marked, and empties it when the core drops it (FR-613)', () => {
    const store = fakeStore(snapshot());
    const target = { setData: vi.fn() };
    bindMapData(store, target);
    target.setData.mockClear();

    const ring = [
      [35, 31],
      [35.001, 31],
      [35.001, 31.001],
      [35, 31],
    ] as const;
    const geometry = { type: 'MultiPolygon', coordinates: [[ring]] } as const;
    store.set(snapshot({ ownCoverage: [{ quality: 'low-accuracy', geometry }] }));
    expect(target.setData.mock.calls).toEqual([
      [
        COVERAGE_SOURCE,
        {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', geometry, properties: { low: true } }],
        },
      ],
    ]);

    target.setData.mockClear();
    store.set(snapshot());
    expect(target.setData.mock.calls).toEqual([
      [COVERAGE_SOURCE, { type: 'FeatureCollection', features: [] }],
    ]);
  });

  it('stops updating after unsubscribe', () => {
    const store = fakeStore(snapshot());
    const target = { setData: vi.fn() };
    const unbind = bindMapData(store, target);
    target.setData.mockClear();
    unbind();
    store.set(snapshot({ ownPosition: position }));
    expect(target.setData).not.toHaveBeenCalled();
  });
});
