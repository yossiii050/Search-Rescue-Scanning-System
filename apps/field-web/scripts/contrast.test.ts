// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { checkContrast, contrastRatio, type ContrastPair } from './contrast.ts';

const read = (name: string): string =>
  readFileSync(new URL(`../src/ui/styles/${name}`, import.meta.url), 'utf8');

describe('contrast check', () => {
  test('every text pair of the field tokens is at least 4.5:1 (NFR-904)', () => {
    const pairs = JSON.parse(read('contrast-pairs.json')) as ContrastPair[];
    expect(checkContrast(read('tokens.css'), pairs)).toEqual([]);
  });

  test('a weak pair fails', () => {
    const css = ':root { --a: #777777; --b: #808080; }';
    const problems = checkContrast(css, [{ text: '--a', background: '--b' }]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('below 4.5:1');
  });

  test('an unknown token fails', () => {
    expect(checkContrast(':root { --a: #000000; }', [{ text: '--a', background: '--x' }])).toEqual([
      'unknown token in pair --a on --x',
    ]);
  });

  test('black on white is 21:1', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
  });
});
