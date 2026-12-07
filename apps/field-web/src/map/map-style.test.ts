import { describe, expect, it } from 'vitest';
import { buildFieldMapStyle, labelExpression } from './map-style';

describe('buildFieldMapStyle', () => {
  const style = buildFieldMapStyle({ language: 'he', color: (token) => `token(${token})` });

  it('labels follow the UI language with Latin and local fallbacks', () => {
    expect(labelExpression('he-IL')).toEqual([
      'coalesce',
      ['get', 'name:he'],
      ['get', 'name:latin'],
      ['get', 'name'],
    ]);
  });

  it('every base color comes from a design token (rule F9)', () => {
    expect(JSON.stringify(style.layers)).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(JSON.stringify(style.layers)).toContain('token(--map-ground)');
    expect(JSON.stringify(style.layers)).toContain('token(--map-water)');
  });

  it('declares the vector and hillshade sources and the glyphs endpoint', () => {
    expect(Object.keys(style.sources)).toEqual(['base', 'hillshade-dem']);
    expect(style.glyphs).toContain('{fontstack}');
  });
});
