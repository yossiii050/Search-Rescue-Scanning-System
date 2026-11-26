import { describe, expect, test } from 'vitest';
import { readConfig } from './config';

const MAP_ENV = {
  VITE_MAP_VECTOR_TILEJSON: 'https://tiles.example/vector',
  VITE_MAP_TERRAIN_TILEJSON: 'https://tiles.example/terrain.json',
  VITE_MAP_GLYPHS: 'https://tiles.example/fonts/{fontstack}/{range}.pbf',
};
const omit = (env: Record<string, string>, name: string) =>
  Object.fromEntries(Object.entries(env).filter(([key]) => key !== name));
const validMock = { VITE_FEED: 'mock', VITE_MOCK_FIXTURE_URL: '/fixtures/demo.json', ...MAP_ENV };
const validLive = {
  VITE_FEED: 'live',
  VITE_API_BASE_URL: 'https://edge.example',
  VITE_HUB_URL: 'https://edge.example/hubs/c2',
  ...MAP_ENV,
};

describe('readConfig', () => {
  test('reads the mock feed and its fixture URL', () => {
    expect(readConfig(validMock).feed).toEqual({
      kind: 'mock',
      fixtureUrl: '/fixtures/demo.json',
    });
  });

  test('defaults VITE_FEED to mock when omitted or empty', () => {
    expect(readConfig({ VITE_MOCK_FIXTURE_URL: '/fixtures/demo.json', ...MAP_ENV }).feed).toEqual({
      kind: 'mock',
      fixtureUrl: '/fixtures/demo.json',
    });
    expect(
      readConfig({ VITE_FEED: '', VITE_MOCK_FIXTURE_URL: '/fixtures/demo.json', ...MAP_ENV }).feed,
    ).toEqual({
      kind: 'mock',
      fixtureUrl: '/fixtures/demo.json',
    });
  });

  test('rejects an unknown VITE_FEED value', () => {
    expect(() => readConfig({ ...validMock, VITE_FEED: 'hub' })).toThrow('got "hub"');
  });

  test('the mock feed needs a fixture URL', () => {
    expect(() => readConfig(omit(validMock, 'VITE_MOCK_FIXTURE_URL'))).toThrow(
      'VITE_MOCK_FIXTURE_URL must be',
    );
    expect(() => readConfig({ ...validMock, VITE_MOCK_FIXTURE_URL: '' })).toThrow(
      'VITE_MOCK_FIXTURE_URL must be',
    );
  });

  test('reads the live feed configuration (API base, hub URL, optional incident ID)', () => {
    expect(readConfig(validLive).feed).toEqual({
      kind: 'live',
      apiBaseUrl: 'https://edge.example',
      hubUrl: 'https://edge.example/hubs/c2',
    });
    expect(
      readConfig({ ...validLive, VITE_INCIDENT_ID: '11111111-1111-4111-8111-111111111111' }).feed,
    ).toEqual({
      kind: 'live',
      apiBaseUrl: 'https://edge.example',
      hubUrl: 'https://edge.example/hubs/c2',
      incidentId: '11111111-1111-4111-8111-111111111111',
    });
  });

  test.each(['VITE_API_BASE_URL', 'VITE_HUB_URL'])('the live feed requires %s', (name) => {
    expect(() => readConfig(omit(validLive, name))).toThrow(`${name} must be set`);
    expect(() => readConfig({ ...validLive, [name]: '' })).toThrow(`${name} must be set`);
  });

  test('reads the map sources', () => {
    expect(readConfig(validMock).map).toEqual({
      vectorTileJsonUrl: 'https://tiles.example/vector',
      terrainTileJsonUrl: 'https://tiles.example/terrain.json',
      glyphsUrl: 'https://tiles.example/fonts/{fontstack}/{range}.pbf',
    });
  });

  test.each(['VITE_MAP_VECTOR_TILEJSON', 'VITE_MAP_TERRAIN_TILEJSON', 'VITE_MAP_GLYPHS'])(
    'a missing or empty %s is a configuration error',
    (name) => {
      expect(() => readConfig(omit(validMock, name))).toThrow(`${name} must be set`);
      expect(() => readConfig({ ...validMock, [name]: '' })).toThrow(`${name} must be set`);
    },
  );

  test('the glyph URL must be a template', () => {
    expect(() =>
      readConfig({ ...validMock, VITE_MAP_GLYPHS: 'https://tiles.example/fonts' }),
    ).toThrow('{fontstack} and {range}');
  });

  test('reads the development access token of the live feed (D5) and omits it when empty', () => {
    expect(readConfig({ ...validLive, VITE_DEV_ACCESS_TOKEN: 'dev:controller' }).feed).toEqual({
      kind: 'live',
      apiBaseUrl: 'https://edge.example',
      hubUrl: 'https://edge.example/hubs/c2',
      devAccessToken: 'dev:controller',
    });
    expect(readConfig({ ...validLive, VITE_DEV_ACCESS_TOKEN: '' }).feed).not.toHaveProperty(
      'devAccessToken',
    );
  });
});
