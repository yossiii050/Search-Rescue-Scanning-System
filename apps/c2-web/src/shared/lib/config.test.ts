import { describe, expect, test } from 'vitest';
import { readConfig } from './config';

describe('readConfig', () => {
  test('reads the mock feed and its fixture URL', () => {
    expect(
      readConfig({ VITE_FEED: 'mock', VITE_MOCK_FIXTURE_URL: '/fixtures/demo.json' }).feed,
    ).toEqual({ kind: 'mock', fixtureUrl: '/fixtures/demo.json' });
  });

  test('a missing or unknown feed kind is a configuration error, never a silent default', () => {
    expect(() => readConfig({})).toThrow('VITE_FEED must be "mock"');
    expect(() => readConfig({ VITE_FEED: 'hub' })).toThrow('got "hub"');
    expect(() => readConfig({ VITE_FEED: '' })).toThrow('VITE_FEED must be "mock"');
  });

  test('the mock feed needs a fixture URL', () => {
    expect(() => readConfig({ VITE_FEED: 'mock' })).toThrow('VITE_MOCK_FIXTURE_URL must be');
    expect(() => readConfig({ VITE_FEED: 'mock', VITE_MOCK_FIXTURE_URL: '' })).toThrow(
      'VITE_MOCK_FIXTURE_URL must be',
    );
  });
});
