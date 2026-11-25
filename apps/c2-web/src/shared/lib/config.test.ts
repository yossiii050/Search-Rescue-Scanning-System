import { describe, expect, test } from 'vitest';
import { readConfig } from './config';

const MAP_ENV = {
  VITE_MAP_VECTOR_TILEJSON: 'https://tiles.example/vector',
  VITE_MAP_TERRAIN_TILEJSON: 'https://tiles.example/terrain.json',
  VITE_MAP_GLYPHS: 'https://tiles.example/fonts/{fontstack}/{range}.pbf',
};
const omit = (env: Record<string, string>, name: string) =>
  Object.fromEntries(Object.entries(env).filter(([key]) => key !== name));
const valid = { VITE_FEED: 'mock', VITE_MOCK_FIXTURE_URL: '/fixtures/demo.json', ...MAP_ENV };

describe('readConfig', () => {
  test('reads the mock feed and its fixture URL', () => {
    expect(readConfig(valid).feed).toEqual({ kind: 'mock', fixtureUrl: '/fixtures/demo.json' });
  });

  test('a missing or unknown feed kind is a configuration error, never a silent default', () => {
    expect(() => readConfig({ ...MAP_ENV })).toThrow('VITE_FEED must be "mock"');
    expect(() => readConfig({ ...valid, VITE_FEED: 'hub' })).toThrow('got "hub"');
    expect(() => readConfig({ ...valid, VITE_FEED: '' })).toThrow('VITE_FEED must be "mock"');
  });

  test('the mock feed needs a fixture URL', () => {
    expect(() => readConfig(omit(valid, 'VITE_MOCK_FIXTURE_URL'))).toThrow(
      'VITE_MOCK_FIXTURE_URL must be',
    );
    expect(() => readConfig({ ...valid, VITE_MOCK_FIXTURE_URL: '' })).toThrow(
      'VITE_MOCK_FIXTURE_URL must be',
    );
  });

  test('reads the map sources', () => {
    expect(readConfig(valid).map).toEqual({
      vectorTileJsonUrl: 'https://tiles.example/vector',
      terrainTileJsonUrl: 'https://tiles.example/terrain.json',
      glyphsUrl: 'https://tiles.example/fonts/{fontstack}/{range}.pbf',
    });
  });

  test.each(['VITE_MAP_VECTOR_TILEJSON', 'VITE_MAP_TERRAIN_TILEJSON', 'VITE_MAP_GLYPHS'])(
    'a missing or empty %s is a configuration error',
    (name) => {
      expect(() => readConfig(omit(valid, name))).toThrow(`${name} must be set`);
      expect(() => readConfig({ ...valid, [name]: '' })).toThrow(`${name} must be set`);
    },
  );

  test('the glyph URL must be a template', () => {
    expect(() => readConfig({ ...valid, VITE_MAP_GLYPHS: 'https://tiles.example/fonts' })).toThrow(
      '{fontstack} and {range}',
    );
  });
});
