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
          type: 'ipp',
          isPrimary: true,
        },
      ],
    });
  });

  test('maps every incident reference point with distinct shapes and type codes (FR-206 AC 1)', () => {
    const incident = incidentSummary('x', 'exercise');
    const layer = referencePointsLayerOf(
      incident,
      {
        rp1: {
          referencePointId: 'rp1',
          incidentId: incident.incidentId,
          type: 'ipp',
          location: { lat: 31.5, lon: 34.7 },
          isPrimary: true,
          version: 1,
        },
        rp2: {
          referencePointId: 'rp2',
          incidentId: incident.incidentId,
          type: 'pls',
          location: { lat: 31.51, lon: 34.71 },
          isPrimary: false,
          version: 1,
        },
        rp3: {
          referencePointId: 'rp3',
          incidentId: incident.incidentId,
          type: 'verified-finding',
          location: { lat: 31.52, lon: 34.72 },
          isPrimary: false,
          version: 1,
        },
      },
      ['rp1', 'rp2', 'rp3'],
    );
    expect(layer.points.map((p) => ({ id: p.id, type: p.type, shape: p.shape }))).toEqual([
      { id: 'rp1', type: 'ipp', shape: 'diamond' },
      { id: 'rp2', type: 'pls', shape: 'triangle' },
      { id: 'rp3', type: 'verified-finding', shape: 'cross' },
    ]);
  });

  test('circle search area exposes center and radiusM for map resize handles', () => {
    const incident = {
      ...incidentSummary('x', 'exercise'),
      primaryReferencePoint: { lat: 31.5, lon: 34.7 },
      searchAreaShape: { type: 'circle', radiusM: 1200 },
    };
    const layer = searchAreaLayerOf(incident);
    expect(layer.center).toEqual([34.7, 31.5]);
    expect(layer.radiusM).toBe(1200);
  });
});
