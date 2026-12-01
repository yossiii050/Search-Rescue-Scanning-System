import type {
  LayerSpecification,
  StyleSpecification,
  SymbolLayerSpecification,
} from 'react-map-gl/maplibre';
import type { MapConfig } from '../../../shared/lib/config';

export const VECTOR_SOURCE_ID = 'base';
export const TERRAIN_SOURCE_ID = 'terrain-dem';
export const HILLSHADE_SOURCE_ID = 'hillshade-dem';

/** Buildings appear from this zoom (neighborhood level) and are fully drawn one level later (design §4.2). */
export const BUILDINGS_MIN_ZOOM = 14;
export const BUILDINGS_FULL_ZOOM = 15;
export const BUILDINGS_OPACITY = 0.85;

/** Vertical exaggeration of the 3D terrain: modest, so cliffs and wadis read without distorting slopes. */
export const TERRAIN_EXAGGERATION = 1.4;

const FONT = ['Noto Sans Regular'];

export interface MapStyleInput {
  sources: MapConfig;
  /** UI language; place names use `name:<language>` and fall back to Latin and local names. */
  language: string;
  /** Resolves a design token (`--map-water`) to a color string (conventions §5 rule 8). */
  color: (token: string) => string;
}

type TextField = NonNullable<SymbolLayerSpecification['layout']>['text-field'];

/** Expression for the label of a feature in the UI language, never empty when any name exists. */
export function labelExpression(language: string): TextField {
  const code = language.split('-')[0] ?? 'en';
  return ['coalesce', ['get', `name:${code}`], ['get', 'name:latin'], ['get', 'name']];
}

/**
 * The dark operational style (ADR-0009, FR-701): a compact style of our own over the OpenMapTiles
 * schema, with 3D terrain and hillshading from two raster-dem sources (one for the terrain mesh, one
 * for the shading, as MapLibre recommends). Layer order is fixed here: land, shading, water, roads,
 * buildings (design §4.6), labels, so overlays added later sit above the shading and below nothing they must not hide.
 */
export function buildMapStyle({ sources, language, color }: MapStyleInput): StyleSpecification {
  const label = labelExpression(language);
  const textPaint = {
    'text-color': color('--map-label'),
    'text-halo-color': color('--map-label-halo'),
    'text-halo-width': 1.6,
  };
  const road = (
    id: string,
    classes: string[],
    token: string,
    width: number,
    minzoom = 0,
  ): LayerSpecification => ({
    id,
    type: 'line',
    source: VECTOR_SOURCE_ID,
    'source-layer': 'transportation',
    minzoom,
    filter: ['in', ['get', 'class'], ['literal', classes]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': color(token),
      'line-width': ['interpolate', ['linear'], ['zoom'], 8, width * 0.4, 14, width * 1.6],
    },
  });
  const place = (
    id: string,
    classes: string[],
    size: [number, number],
    minzoom: number,
  ): LayerSpecification => ({
    id,
    type: 'symbol',
    source: VECTOR_SOURCE_ID,
    'source-layer': 'place',
    minzoom,
    filter: ['in', ['get', 'class'], ['literal', classes]],
    layout: {
      'text-field': label,
      'text-font': FONT,
      'text-size': ['interpolate', ['linear'], ['zoom'], 5, size[0], 14, size[1]],
      'text-max-width': 8,
    },
    paint: textPaint,
  });

  return {
    version: 8,
    glyphs: sources.glyphsUrl,
    sources: {
      [VECTOR_SOURCE_ID]: { type: 'vector', url: sources.vectorTileJsonUrl },
      [TERRAIN_SOURCE_ID]: { type: 'raster-dem', url: sources.terrainTileJsonUrl, tileSize: 512 },
      [HILLSHADE_SOURCE_ID]: { type: 'raster-dem', url: sources.terrainTileJsonUrl, tileSize: 512 },
    },
    terrain: { source: TERRAIN_SOURCE_ID, exaggeration: TERRAIN_EXAGGERATION },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': color('--map-land') } },
      {
        id: 'landcover',
        type: 'fill',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'landcover',
        paint: { 'fill-color': color('--map-landcover'), 'fill-opacity': 0.45 },
      },
      {
        id: 'landuse-urban',
        type: 'fill',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'landuse',
        filter: ['in', ['get', 'class'], ['literal', ['residential', 'commercial', 'industrial']]],
        paint: { 'fill-color': color('--map-urban'), 'fill-opacity': 0.6 },
      },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: HILLSHADE_SOURCE_ID,
        paint: {
          'hillshade-shadow-color': color('--map-hillshade-shadow'),
          'hillshade-highlight-color': color('--map-hillshade-highlight'),
          'hillshade-accent-color': color('--map-hillshade-accent'),
          'hillshade-exaggeration': 1,
        },
      },
      {
        id: 'water',
        type: 'fill',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'water',
        paint: { 'fill-color': color('--map-water') },
      },
      {
        id: 'waterway',
        type: 'line',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'waterway',
        paint: { 'line-color': color('--map-waterway'), 'line-width': 1 },
      },
      road('road-path', ['path', 'track'], '--map-road-path', 1, 12),
      road(
        'road-minor',
        ['secondary', 'tertiary', 'minor', 'service'],
        '--map-road-minor',
        1.5,
        10,
      ),
      road('road-major', ['primary', 'trunk'], '--map-road-major', 2.5),
      road('road-motorway', ['motorway'], '--map-road-motorway', 3),
      {
        id: 'buildings',
        type: 'fill-extrusion',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'building',
        minzoom: BUILDINGS_MIN_ZOOM,
        paint: {
          // Dark sides, lighter roofs of taller buildings: "lit from above". Height and base come from
          // the tile schema (OpenMapTiles); a building without OSM height gets the schema default.
          'fill-extrusion-color': [
            'interpolate',
            ['linear'],
            ['coalesce', ['get', 'render_height'], 5],
            0,
            color('--map-building'),
            60,
            color('--map-building-top'),
          ],
          // The tile field, or the OpenMapTiles default (5 m) when a source lacks it.
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 5],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-vertical-gradient': true,
          'fill-extrusion-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            BUILDINGS_MIN_ZOOM,
            0,
            BUILDINGS_FULL_ZOOM,
            BUILDINGS_OPACITY,
          ],
        },
      },
      {
        id: 'label-water',
        type: 'symbol',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'water_name',
        layout: { 'text-field': label, 'text-font': FONT, 'text-size': 12 },
        paint: textPaint,
      },
      {
        id: 'label-road',
        type: 'symbol',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'transportation_name',
        minzoom: 12,
        layout: {
          'symbol-placement': 'line',
          'text-field': label,
          'text-font': FONT,
          'text-size': 11,
        },
        paint: textPaint,
      },
      place('label-place-small', ['village', 'suburb', 'neighbourhood', 'hamlet'], [9, 13], 11),
      place('label-place-town', ['town'], [11, 15], 8),
      place('label-place-city', ['city'], [13, 18], 4),
      place('label-place-country', ['country'], [14, 18], 1),
    ],
  };
}
