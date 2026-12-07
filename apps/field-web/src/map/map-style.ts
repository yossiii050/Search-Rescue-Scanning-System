import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';

/**
 * Hosted map sources (decision D10, `docs/research/map-sources.md`): accepted for synthetic
 * exercises only; real incidents need self-hosted Israel PMTiles (OQ-012).
 */
const VECTOR_TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
const TERRAIN_TILEJSON_URL = 'https://tiles.mapterhorn.com/tilejson.json';
const GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

/** Visible on the map: a licence duty of OpenMapTiles (CC-BY 4.0) and OSM (ODbL). */
export const MAP_ATTRIBUTION =
  '© <a href="https://openmaptiles.org/">OpenMapTiles</a> ' +
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> ' +
  '© <a href="https://mapterhorn.com/attribution/">Mapterhorn</a>';

const VECTOR_SOURCE_ID = 'base';
const HILLSHADE_SOURCE_ID = 'hillshade-dem';

const FONT = ['Noto Sans Regular'];

export interface FieldMapStyleInput {
  /** UI language; place names use `name:<language>` and fall back to Latin and local names. */
  language: string;
  /** Resolves a design token (`--map-water`) to a color string (rule F9: colors only from tokens). */
  color: (token: string) => string;
}

type Expression = readonly unknown[];

/** Expression for the label of a feature in the UI language, never empty when any name exists. */
export function labelExpression(language: string): Expression {
  const code = language.split('-')[0] ?? 'en';
  return ['coalesce', ['get', `name:${code}`], ['get', 'name:latin'], ['get', 'name']];
}

/**
 * The field base style (S8-22, `field-web-direction.md` §4.1): a quiet graphite ground with
 * hillshade relief, water, and the path network a walking searcher orients by — drawn in the
 * contour-plan language of baseline B. All colors come from the `--map-*` tokens.
 */
export function buildFieldMapStyle({ language, color }: FieldMapStyleInput): StyleSpecification {
  const label = labelExpression(language);
  const textPaint = {
    'text-color': color('--map-label'),
    'text-halo-color': color('--map-label-halo'),
    'text-halo-width': 1.4,
  };
  const road = (
    id: string,
    classes: string[],
    width: number,
    opacity: number,
    minzoom = 0,
  ): LayerSpecification =>
    ({
      id,
      type: 'line',
      source: VECTOR_SOURCE_ID,
      'source-layer': 'transportation',
      minzoom,
      filter: ['in', ['get', 'class'], ['literal', classes]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': color('--map-contour'),
        'line-opacity': opacity,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, width * 0.4, 16, width * 1.6],
      },
    }) as LayerSpecification;

  return {
    version: 8,
    glyphs: GLYPHS_URL,
    sources: {
      [VECTOR_SOURCE_ID]: { type: 'vector', url: VECTOR_TILEJSON_URL },
      [HILLSHADE_SOURCE_ID]: { type: 'raster-dem', url: TERRAIN_TILEJSON_URL, tileSize: 512 },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': color('--map-ground') },
      },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: HILLSHADE_SOURCE_ID,
        paint: {
          'hillshade-shadow-color': color('--map-hillshade-shadow'),
          'hillshade-highlight-color': color('--map-hillshade-light'),
          'hillshade-accent-color': color('--map-hillshade-shadow'),
          'hillshade-exaggeration': 0.6,
        },
      },
      {
        id: 'water',
        type: 'fill',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'water',
        paint: { 'fill-color': color('--map-water'), 'fill-opacity': 0.5 },
      },
      {
        id: 'waterway',
        type: 'line',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'waterway',
        paint: { 'line-color': color('--map-water'), 'line-width': 1, 'line-opacity': 0.6 },
      },
      // The path network in one light ink, weighted by importance: the searcher's frame of reference.
      road('road-path', ['path', 'track'], 1, 0.35, 12),
      road('road-minor', ['secondary', 'tertiary', 'minor', 'service'], 1.5, 0.3, 11),
      road('road-major', ['primary', 'trunk', 'motorway'], 2, 0.4),
      {
        id: 'building',
        type: 'fill',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'building',
        minzoom: 14,
        paint: { 'fill-color': color('--map-contour'), 'fill-opacity': 0.08 },
      },
      {
        id: 'label-road',
        type: 'symbol',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'transportation_name',
        minzoom: 13,
        layout: {
          'symbol-placement': 'line',
          'text-field': label,
          'text-font': FONT,
          'text-size': 11,
        },
        paint: textPaint,
      },
      {
        id: 'label-place',
        type: 'symbol',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'place',
        minzoom: 8,
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['city', 'town', 'village', 'suburb', 'neighbourhood', 'hamlet']],
        ],
        layout: {
          'text-field': label,
          'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11, 14, 14],
          'text-max-width': 8,
        },
        paint: textPaint,
      },
    ] as LayerSpecification[],
  };
}
