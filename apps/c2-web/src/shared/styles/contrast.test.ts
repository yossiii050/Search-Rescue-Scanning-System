import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  checkContrast,
  contrastRatio,
  parseHex,
  readHexTokens,
  type ContrastPair,
} from './contrast';

const read = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8');

describe('contrastRatio', () => {
  test('matches the WCAG reference values', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 1);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(contrastRatio('#fff', '#fff')).toBeCloseTo(1, 5);
  });

  test('is symmetric and accepts short hex', () => {
    expect(contrastRatio('#000', '#fff')).toBeCloseTo(contrastRatio('#ffffff', '#000000'), 5);
    expect(parseHex('#0af')).toEqual([0, 170, 255]);
  });

  test('rejects non-hex colors', () => {
    expect(() => parseHex('red')).toThrow('not a hex color');
  });
});

describe('checkContrast', () => {
  const css = ':root { --a: #ffffff; --b: #000000; --c: #777777; }';
  test('passes a good pair and reports a weak or unknown one', () => {
    expect(checkContrast(css, [{ text: '--a', background: '--b' }])).toEqual([]);
    expect(checkContrast(css, [{ text: '--c', background: '--a' }])[0]).toMatch(
      /--c.*4\.48:1 is below 4\.5:1/,
    );
    expect(checkContrast(css, [{ text: '--a', background: '--zzz' }])[0]).toMatch(/unknown token/);
  });
});

describe('design tokens (NFR-904, S1-03 AC 4)', () => {
  const css = read('tokens.css');
  const pairs = JSON.parse(read('contrast-pairs.json')) as ContrastPair[];

  test('every listed text/background pair is at least 4.5:1', () => {
    expect(pairs.length).toBeGreaterThanOrEqual(9);
    expect(checkContrast(css, pairs)).toEqual([]);
  });

  test('every text color token is covered by a pair', () => {
    const tokens = readHexTokens(css);
    const covered = new Set(pairs.map((p) => p.text));
    for (const name of tokens.keys()) {
      if (/^--color-(text|text-muted|accent|warning-text)$/.test(name))
        expect(covered.has(name)).toBe(true);
    }
  });
});
