import { describe, expect, test } from 'vitest';
import {
  hasSelfIntersection,
  polygonAreaSqMeters,
  toGeoJsonPolygon,
  validatePolygonVertices,
  verticesFromGeoJsonPolygon,
  type GeoJsonPolygon,
  type LonLat,
} from './polygon-geometry';

const SQUARE: readonly LonLat[] = [
  [34.95, 31.01],
  [34.96, 31.01],
  [34.96, 31.02],
  [34.95, 31.02],
];

describe('polygon-geometry (S6-20, FR-401 AC 1)', () => {
  test('valid polygon produces a closed GeoJSON Polygon in [lon, lat] order', () => {
    const result = validatePolygonVertices(SQUARE);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.polygon).toEqual({
      type: 'Polygon',
      coordinates: [
        [
          [34.95, 31.01],
          [34.96, 31.01],
          [34.96, 31.02],
          [34.95, 31.02],
          [34.95, 31.01],
        ],
      ],
    });
  });

  test('valid concave L-shaped polygon passes validation', () => {
    const lShape: readonly LonLat[] = [
      [34.95, 31.01],
      [34.97, 31.01],
      [34.97, 31.02],
      [34.96, 31.02],
      [34.96, 31.03],
      [34.95, 31.03],
    ];
    const result = validatePolygonVertices(lShape);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.polygon?.coordinates[0]).toHaveLength(7);
  });

  test('rejects drafts with fewer than 3 vertices', () => {
    expect(validatePolygonVertices([])).toEqual({
      valid: false,
      issues: ['too-few-vertices'],
      polygon: undefined,
    });
    expect(
      validatePolygonVertices([
        [34.95, 31.01],
        [34.96, 31.01],
      ]),
    ).toEqual({
      valid: false,
      issues: ['too-few-vertices'],
      polygon: undefined,
    });
    expect(toGeoJsonPolygon([[34.95, 31.01]])).toBeUndefined();
  });

  test('rejects self-intersecting bowtie polygon (AC 2)', () => {
    const bowtie: readonly LonLat[] = [
      [34.95, 31.01],
      [34.96, 31.02],
      [34.96, 31.01],
      [34.95, 31.02],
    ];
    expect(hasSelfIntersection(bowtie)).toBe(true);
    const result = validatePolygonVertices(bowtie);
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('self-intersection');
    expect(result.polygon).toBeUndefined();
  });

  test('rejects pinched hourglass polygon with duplicate vertex', () => {
    const pinched: readonly LonLat[] = [
      [34.95, 31.01],
      [34.97, 31.01],
      [34.96, 31.02],
      [34.97, 31.03],
      [34.95, 31.03],
      [34.96, 31.02],
    ];
    expect(hasSelfIntersection(pinched)).toBe(true);
    const result = validatePolygonVertices(pinched);
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('self-intersection');
  });

  test('rejects collinear zero-area polygon (AC 2)', () => {
    const collinear: readonly LonLat[] = [
      [34.95, 31.01],
      [34.96, 31.01],
      [34.97, 31.01],
    ];
    expect(polygonAreaSqMeters(collinear)).toBeLessThan(1e-2);
    const result = validatePolygonVertices(collinear);
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(['zero-area']);
    expect(result.polygon).toBeUndefined();
  });

  test('rejects collapsed identical vertices as zero-area', () => {
    const collapsed: readonly LonLat[] = [
      [34.95, 31.01],
      [34.95, 31.01],
      [34.95, 31.01],
    ];
    const result = validatePolygonVertices(collapsed);
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(['zero-area']);
  });

  test('extracts open vertices from closed GeoJSON Polygon and round-trips cleanly', () => {
    const closed: GeoJsonPolygon = {
      type: 'Polygon',
      coordinates: [
        [
          [34.95, 31.01],
          [34.96, 31.01],
          [34.96, 31.02],
          [34.95, 31.01],
        ],
      ],
    };
    const vertices = verticesFromGeoJsonPolygon(closed);
    expect(vertices).toEqual([
      [34.95, 31.01],
      [34.96, 31.01],
      [34.96, 31.02],
    ]);
    expect(toGeoJsonPolygon(vertices)).toEqual(closed);
  });

  test('computes realistic square meter area for a ~1 km square near 31 deg N', () => {
    // 0.01 deg lat ~ 1113 m; 0.01 deg lon at 31 deg N ~ 954 m -> ~1.06 km^2
    const area = polygonAreaSqMeters(SQUARE);
    expect(area).toBeGreaterThan(900_000);
    expect(area).toBeLessThan(1_200_000);
  });
});
