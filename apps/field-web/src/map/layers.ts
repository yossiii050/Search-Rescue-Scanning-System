import type { LayerSpecification } from 'maplibre-gl';
import type { GeoPolygon, LonLat, MapDataSnapshot } from '../core';

/**
 * Pure descriptors of the field overlay (S8-22, `field-web-direction.md` §4.1): GeoJSON data for
 * each overlay source and the layer specifications that draw it, bottom to top — search area,
 * task area, own track, own position with heading and accuracy (amber above the threshold,
 * FR-512). `field-map.tsx` feeds them to MapLibre; tests read them directly.
 */

export const SEARCH_AREA_SOURCE = 'search-area';
export const TASK_AREA_SOURCE = 'task-area';
export const TRACK_SOURCE = 'own-track';
export const COVERAGE_SOURCE = 'own-coverage';
export const POSITION_SOURCE = 'own-position';

interface GeoJsonFeature {
  readonly type: 'Feature';
  readonly geometry: {
    readonly type: 'Polygon' | 'MultiPolygon' | 'Point' | 'MultiLineString';
    readonly coordinates: unknown;
  };
  readonly properties: Record<string, unknown>;
}

export interface GeoJsonData {
  readonly type: 'FeatureCollection';
  readonly features: readonly GeoJsonFeature[];
}

const EMPTY: GeoJsonData = { type: 'FeatureCollection', features: [] };

const polygonFeature = (
  geometry: GeoPolygon,
  properties: Record<string, unknown> = {},
): GeoJsonFeature => ({
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: geometry.coordinates },
  properties,
});

/** Meters per degree of latitude (WGS 84 mean): exact enough for accuracy circles of tens of meters. */
const M_PER_DEG = 111_320;

/** The point `distanceM` away from `center` toward `bearingDeg` (equirectangular approximation). */
export function destination(center: LonLat, bearingDeg: number, distanceM: number): LonLat {
  const [lon, lat] = center;
  const rad = (bearingDeg * Math.PI) / 180;
  const dLat = (distanceM * Math.cos(rad)) / M_PER_DEG;
  const dLon = (distanceM * Math.sin(rad)) / (M_PER_DEG * Math.cos((lat * Math.PI) / 180));
  return [lon + dLon, lat + dLat];
}

/** A closed ring of `steps` points around `center`: the accuracy circle in real meters. */
export function circleRing(center: LonLat, radiusM: number, steps = 64): LonLat[] {
  const ring: LonLat[] = [];
  for (let index = 0; index <= steps; index += 1) {
    ring.push(destination(center, (index / steps) * 360, radiusM));
  }
  return ring;
}

/** The heading wedge: a narrow triangle from the position toward `headingDeg` (±25°, `lengthM`). */
export function headingWedge(center: LonLat, headingDeg: number, lengthM: number): LonLat[] {
  return [
    center,
    destination(center, headingDeg - 25, lengthM),
    destination(center, headingDeg, lengthM * 1.25),
    destination(center, headingDeg + 25, lengthM),
    center,
  ];
}

/** The search area as GeoJSON, empty when the core has none. */
export function searchAreaData(snapshot: MapDataSnapshot): GeoJsonData {
  if (!snapshot.searchArea) return EMPTY;
  return { type: 'FeatureCollection', features: [polygonFeature(snapshot.searchArea.geometry)] };
}

/** The assigned task area as GeoJSON, empty when no task is assigned. */
export function taskAreaData(snapshot: MapDataSnapshot): GeoJsonData {
  if (!snapshot.taskArea) return EMPTY;
  return { type: 'FeatureCollection', features: [polygonFeature(snapshot.taskArea.geometry)] };
}

/** The own coverage as GeoJSON, `low` set for low-accuracy areas (FR-601). */
export function coverageData(snapshot: MapDataSnapshot): GeoJsonData {
  if (snapshot.ownCoverage.length === 0) return EMPTY;
  return {
    type: 'FeatureCollection',
    features: snapshot.ownCoverage.map((area) => ({
      type: 'Feature',
      geometry: { type: area.geometry.type, coordinates: area.geometry.coordinates },
      properties: { low: area.quality !== 'normal' },
    })),
  };
}

/**
 * The own track as one MultiLineString: one line per collection segment, so no line is drawn
 * across a gap. Update this source only when `trackVersion` changed.
 */
export function trackData(snapshot: MapDataSnapshot): GeoJsonData {
  const lines = snapshot.ownTrack.filter((segment) => segment.length >= 2);
  if (lines.length === 0) return EMPTY;
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'MultiLineString', coordinates: lines },
        properties: {},
      },
    ],
  };
}

/** How far the heading wedge reaches, in meters at walking scale. */
export const HEADING_WEDGE_LENGTH_M = 20;

/**
 * The own position as GeoJSON: the accuracy circle (`kind: 'accuracy'`, `low` set per FR-512),
 * the heading wedge when a heading is known (`kind: 'heading'`), and the position dot
 * (`kind: 'position'`). Empty when the core has no position yet.
 */
export function positionData(snapshot: MapDataSnapshot): GeoJsonData {
  const position = snapshot.ownPosition;
  if (!position) return EMPTY;
  const features: GeoJsonFeature[] = [
    {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [circleRing(position.lonLat, position.accuracyM)] },
      properties: { kind: 'accuracy', low: position.lowAccuracy },
    },
  ];
  if (position.headingDeg !== null) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [headingWedge(position.lonLat, position.headingDeg, HEADING_WEDGE_LENGTH_M)],
      },
      properties: { kind: 'heading' },
    });
  }
  features.push({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: position.lonLat },
    properties: { kind: 'position' },
  });
  return { type: 'FeatureCollection', features };
}

/** The accuracy color switch of FR-512: amber when the fix is worse than the threshold. */
const accuracyColor = (color: (token: string) => string) =>
  ['case', ['get', 'low'], color('--status-warn'), color('--map-accuracy')] as const;

/**
 * The overlay layers, bottom to top, every color from a `--map-*` or status token. The caller
 * adds them after the base style loaded; the sources are GeoJSON sources named by the
 * `*_SOURCE` constants.
 */
export function overlayLayers(color: (token: string) => string): LayerSpecification[] {
  const kind = (value: string) => ['==', ['get', 'kind'], value] as ['==', unknown, unknown];
  return [
    {
      id: 'search-area-line',
      type: 'line',
      source: SEARCH_AREA_SOURCE,
      paint: {
        'line-color': color('--map-search-area'),
        'line-width': 1.5,
        'line-dasharray': [3, 3],
        'line-opacity': 0.8,
      },
    },
    {
      id: 'task-area-fill',
      type: 'fill',
      source: TASK_AREA_SOURCE,
      paint: { 'fill-color': color('--map-task-area'), 'fill-opacity': 0.08 },
    },
    {
      id: 'task-area-line',
      type: 'line',
      source: TASK_AREA_SOURCE,
      paint: { 'line-color': color('--map-task-area'), 'line-width': 2 },
    },
    // Own coverage as the server computed it, an estimate (FR-610, FR-613): under the track.
    {
      id: 'own-coverage-fill',
      type: 'fill',
      source: COVERAGE_SOURCE,
      paint: {
        'fill-color': [
          'case',
          ['get', 'low'],
          color('--map-coverage-low-accuracy'),
          color('--map-coverage'),
        ],
        'fill-opacity': 0.3,
      },
    },
    // The painted coverage trail of baseline B: a soft luminous underglow below a solid core.
    {
      id: 'track-glow',
      type: 'line',
      source: TRACK_SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': color('--map-track-own'),
        'line-width': 12,
        'line-opacity': 0.22,
        'line-blur': 6,
      },
    },
    {
      id: 'track-core',
      type: 'line',
      source: TRACK_SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': color('--map-track-own'), 'line-width': 3.5 },
    },
    {
      id: 'accuracy-fill',
      type: 'fill',
      source: POSITION_SOURCE,
      filter: kind('accuracy'),
      paint: { 'fill-color': accuracyColor(color), 'fill-opacity': 0.12 },
    },
    {
      id: 'accuracy-line',
      type: 'line',
      source: POSITION_SOURCE,
      filter: kind('accuracy'),
      paint: { 'line-color': accuracyColor(color), 'line-width': 1.5, 'line-opacity': 0.7 },
    },
    {
      id: 'heading-wedge',
      type: 'fill',
      source: POSITION_SOURCE,
      filter: kind('heading'),
      paint: { 'fill-color': color('--map-position'), 'fill-opacity': 0.6 },
    },
    {
      id: 'position-dot',
      type: 'circle',
      source: POSITION_SOURCE,
      filter: kind('position'),
      paint: {
        'circle-radius': 7,
        'circle-color': color('--map-position'),
        'circle-stroke-width': 2.5,
        'circle-stroke-color': color('--map-ground'),
      },
    },
  ] as LayerSpecification[];
}
