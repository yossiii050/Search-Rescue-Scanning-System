import type { IncidentSummary } from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import { incidentSummary } from '../../../test/static-incident-store';
import { referencePointsLayerOf, searchAreaLayerOf } from './area-layers';

/** Test geometries are shorter than a valid GeoJSON ring, so they are typed loosely. */
const geometry = (value: object) => value as unknown as IncidentSummary['searchArea'];

const ring = [
  [34.95, 31.0],
  [34.96, 31.0],
  [34.96, 31.01],
  [34.95, 31.0],
] as [number, number][];

describe('search area layer', () => {
  test('outlines the polygon of the incident as [lon, lat] rings', () => {
    const incident = {
      ...incidentSummary('x', 'exercise'),
      searchArea: geometry({ type: 'Polygon', coordinates: [ring] }),
    };
    const layer = searchAreaLayerOf(incident);
    expect(layer).toMatchObject({
      kind: 'search-area',
      id: 'search-area',
      colorToken: '--map-search-area',
    });
    expect(layer.rings).toEqual([ring]);
  });

  test('a multi-polygon gives every ring, holes included', () => {
    const incident = {
      ...incidentSummary('x', 'exercise'),
      searchArea: geometry({ type: 'MultiPolygon', coordinates: [[ring, ring], [ring]] }),
    };
    expect(searchAreaLayerOf(incident).rings).toHaveLength(3);
  });

  test('a geometry without an area has no outline instead of an error', () => {
    expect(searchAreaLayerOf(incidentSummary('x', 'exercise')).rings).toEqual([]);
  });

  test('the elevation of a three-dimensional position is dropped', () => {
    const incident = {
      ...incidentSummary('x', 'exercise'),
      searchArea: geometry({
        type: 'Polygon',
        coordinates: [
          [
            [34.95, 31, 700],
            [34.96, 31, 710],
            [34.95, 31, 700],
          ],
        ],
      }),
    };
    expect(searchAreaLayerOf(incident).rings[0]?.[0]).toEqual([34.95, 31]);
  });
});

describe('reference points layer', () => {
  test('has the primary reference point as a diamond at [lon, lat]', () => {
    const incident = {
      ...incidentSummary('x', 'exercise'),
      primaryReferencePoint: { lat: 31.5, lon: 34.7 },
    };
    expect(referencePointsLayerOf(incident)).toEqual({
      kind: 'reference-points',
      id: 'reference-points',
      points: [
        {
          id: 'primary',
          position: [34.7, 31.5],
          shape: 'diamond',
          colorToken: '--map-reference-point',
        },
      ],
    });
  });
});
