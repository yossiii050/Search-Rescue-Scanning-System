import type { CoverageGaps, CoverageItem } from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import { coverageGapsLayerOf, createCoverageLayerBuilder, polygonsOf } from './coverage-layers';

type Pos = [number, number];
type Ring = [Pos, Pos, Pos, Pos, ...Pos[]];
const square = (x: number): Ring => [
  [x, 31],
  [x + 0.001, 31],
  [x + 0.001, 31.001],
  [x, 31.001],
  [x, 31],
];
const item = (
  itemId: string,
  participationId: string,
  quality: 'normal' | 'low-accuracy' = 'normal',
  x = 35,
): CoverageItem => ({
  itemId,
  participationId,
  sourceType: 'simulator',
  type: 'area',
  depth: 'thorough',
  quality,
  geometry: { type: 'Polygon', coordinates: [square(x)] },
  fromTime: '2026-11-25T08:00:00.000Z',
  toTime: '2026-11-25T08:05:00.000Z',
  sweepWidthM: 20,
});
const record = (...items: CoverageItem[]) => Object.fromEntries(items.map((i) => [i.itemId, i]));

describe('polygonsOf', () => {
  test('a MultiPolygon yields one entry per polygon and a Polygon one entry', () => {
    expect(
      polygonsOf({ type: 'MultiPolygon', coordinates: [[square(35)], [square(36)]] }),
    ).toHaveLength(2);
    expect(polygonsOf({ type: 'Polygon', coordinates: [square(35)] })).toHaveLength(1);
  });
});

describe('coverage layer (S3-13 AC 1, 2)', () => {
  test('groups by participation and separates low-accuracy from normal items', () => {
    const build = createCoverageLayerBuilder();
    const layer = build(
      record(item('a', 'p1'), item('b', 'p1', 'low-accuracy', 36), item('c', 'p2')),
    );
    expect(layer.groups.map((g) => g.id).sort()).toEqual(['p1', 'p2']);
    const p1 = layer.groups.find((g) => g.id === 'p1')!;
    expect(p1.normal.map((p) => p.id)).toEqual(['a']);
    expect(p1.lowAccuracy.map((p) => p.id)).toEqual(['b']);
    expect(layer.normalColorToken).not.toBe(layer.lowAccuracyColorToken);
  });

  test('an unchanged group keeps its identity when another participation changes', () => {
    const build = createCoverageLayerBuilder();
    const a = item('a', 'p1');
    const first = build(record(a, item('c', 'p2')));
    const second = build(record(a, item('c', 'p2', 'normal', 37)));
    expect(second.groups.find((g) => g.id === 'p1')).toBe(first.groups.find((g) => g.id === 'p1'));
    expect(second.groups.find((g) => g.id === 'p2')).not.toBe(
      first.groups.find((g) => g.id === 'p2'),
    );
  });

  test('the same items return the same descriptor', () => {
    const build = createCoverageLayerBuilder();
    const items = record(item('a', 'p1'));
    expect(build(items)).toBe(build(items));
  });

  test('a removed participation disappears', () => {
    const build = createCoverageLayerBuilder();
    build(record(item('a', 'p1')));
    expect(build({}).groups).toEqual([]);
  });
});

describe('gaps layer (S3-13 AC 3)', () => {
  test('is undefined before the gaps exist and when nothing is uncovered', () => {
    expect(coverageGapsLayerOf(undefined)).toBeUndefined();
    expect(coverageGapsLayerOf({} as CoverageGaps)).toBeUndefined();
  });

  test('carries the uncovered polygons', () => {
    const layer = coverageGapsLayerOf({
      uncovered: { type: 'Polygon', coordinates: [square(35)] },
    } as unknown as CoverageGaps);
    expect(layer?.polygons).toHaveLength(1);
    expect(layer?.colorToken).toBe('--map-coverage-gaps');
  });
});
