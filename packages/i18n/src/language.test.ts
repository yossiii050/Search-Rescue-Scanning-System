import { describe, expect, test } from 'vitest';
import {
  defaultLanguage,
  detectLanguage,
  directionOf,
  isSupported,
  languages,
  resources,
} from './index';

describe('languages derived from the resources', () => {
  test('he and en are supported with their own names and directions', () => {
    expect(languages.map((l) => l.code)).toEqual(['en', 'he']);
    expect(directionOf('he')).toBe('rtl');
    expect(directionOf('en')).toBe('ltr');
    expect(languages.find((l) => l.code === 'he')?.name).toBe('עברית');
  });

  test('unknown languages are not supported and default to left-to-right', () => {
    expect(isSupported('fr')).toBe(false);
    expect(directionOf('fr')).toBe('ltr');
  });

  test('every language has the same namespaces', () => {
    const [first, ...rest] = Object.values(resources).map((r) => Object.keys(r).sort());
    for (const other of rest) expect(other).toEqual(first);
  });
});

describe('detectLanguage (NFR-1001)', () => {
  test('a stored choice wins over the device language', () => {
    expect(detectLanguage({ stored: 'en', preferred: ['he-IL'] })).toBe('en');
  });

  test('the device language is used when nothing is stored, including regional tags', () => {
    expect(detectLanguage({ preferred: ['he-IL', 'en-US'] })).toBe('he');
    expect(detectLanguage({ preferred: ['fr-FR', 'he'] })).toBe('he');
  });

  test('an invalid stored value is ignored', () => {
    expect(detectLanguage({ stored: 'xx', preferred: ['he'] })).toBe('he');
  });

  test('falls back to the default language', () => {
    expect(detectLanguage({ preferred: ['fr-FR'] })).toBe(defaultLanguage);
    expect(detectLanguage({})).toBe(defaultLanguage);
  });
});
