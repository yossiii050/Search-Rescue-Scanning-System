import { describe, expect, test } from 'vitest';
import {
  HILLSHADE_SOURCE_ID,
  TERRAIN_EXAGGERATION,
  TERRAIN_SOURCE_ID,
  VECTOR_SOURCE_ID,
  buildMapStyle,
  labelExpression,
} from './map-style';

const sources = {
  vectorTileJsonUrl: 'https://tiles.test/vector',
  terrainTileJsonUrl: 'https://tiles.test/terrain.json',
  glyphsUrl: 'https://tiles.test/fonts/{fontstack}/{range}.pbf',
};
const colorOf = (token: string) => `color(${token})`;
const build = (language = 'en') => buildMapStyle({ sources, language, color: colorOf });

describe('buildMapStyle: relief (FR-701 AC 1)', () => {
  test('3D terrain comes from a raster-dem source, with a separate source for the shading', () => {
    const style = build();
    expect(style.terrain).toEqual({
      source: TERRAIN_SOURCE_ID,
      exaggeration: TERRAIN_EXAGGERATION,
    });
    expect(style.sources[TERRAIN_SOURCE_ID]).toMatchObject({
      type: 'raster-dem',
      url: sources.terrainTileJsonUrl,
      tileSize: 512,
    });
    expect(style.sources[HILLSHADE_SOURCE_ID]).toMatchObject({
      type: 'raster-dem',
      url: sources.terrainTileJsonUrl,
    });
    expect(TERRAIN_SOURCE_ID).not.toBe(HILLSHADE_SOURCE_ID);
  });

  test('a hillshade layer shades the relief, above the land and below water, roads, and labels', () => {
    const ids = build().layers.map((layer) => layer.id);
    const hillshade = ids.indexOf('hillshade');
    expect(hillshade).toBeGreaterThan(ids.indexOf('background'));
    expect(hillshade).toBeGreaterThan(ids.indexOf('landcover'));
    for (const above of [
      'water',
      'waterway',
      'road-path',
      'road-major',
      'label-road',
      'label-place-city',
    ]) {
      expect(ids.indexOf(above)).toBeGreaterThan(hillshade);
    }
    expect(build().layers.find((l) => l.id === 'hillshade')).toMatchObject({
      type: 'hillshade',
      source: HILLSHADE_SOURCE_ID,
    });
  });
});

describe('buildMapStyle: configuration and tokens', () => {
  test('the vector source and the glyphs come from the configuration', () => {
    const style = build();
    expect(style.sources[VECTOR_SOURCE_ID]).toEqual({
      type: 'vector',
      url: sources.vectorTileJsonUrl,
    });
    expect(style.glyphs).toBe(sources.glyphsUrl);
  });

  test('no URL is written into the style: everything external is configuration (conventions §5 rule 7)', () => {
    const urls = JSON.stringify(build()).match(/https?:\/\/[^"]+/g) ?? [];
    expect(new Set(urls)).toEqual(
      new Set(Object.values(sources).filter((u) => u.startsWith('http'))),
    );
  });

  test('every color is resolved from a design token, none is a literal (conventions §5 rule 8)', () => {
    const colors = JSON.stringify(build()).match(/"[a-z-]*color":"[^"]*"/g) ?? [];
    expect(colors.length).toBeGreaterThan(8);
    for (const entry of colors) expect(entry).toMatch(/"color\(--map-[a-z-]+\)"/);
  });

  test('the style is dark: the land token is used for the background', () => {
    expect(build().layers[0]).toEqual({
      id: 'background',
      type: 'background',
      paint: { 'background-color': 'color(--map-land)' },
    });
  });

  test('layer ids are unique and every layer has a source that exists', () => {
    const style = build();
    const ids = style.layers.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const layer of style.layers) {
      if ('source' in layer && layer.source) expect(style.sources[layer.source]).toBeDefined();
    }
  });
});

describe('labels follow the UI language (NFR-1001)', () => {
  test('Hebrew labels prefer name:he, then Latin, then the local name', () => {
    expect(labelExpression('he')).toEqual([
      'coalesce',
      ['get', 'name:he'],
      ['get', 'name:latin'],
      ['get', 'name'],
    ]);
  });

  test('a regional language tag uses its base language', () => {
    expect(JSON.stringify(labelExpression('en-GB'))).toContain('name:en"');
    expect(JSON.stringify(labelExpression('en-GB'))).not.toContain('GB');
  });

  test('all symbol layers use the expression of the language', () => {
    const symbols = build('he').layers.filter((l) => l.type === 'symbol');
    expect(symbols.length).toBeGreaterThanOrEqual(5);
    for (const layer of symbols) {
      expect(layer.layout?.['text-field']).toEqual(labelExpression('he'));
      expect(layer.layout?.['text-font']).toEqual(['Noto Sans Regular']);
    }
  });
});
