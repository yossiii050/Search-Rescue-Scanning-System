import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  checkContrast,
  compositeOver,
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

describe('translucent glass (design §2.2)', () => {
  const css = `:root { --text: #e8eef4; --dark: #04070b; --light: #dce7f3; --glass: rgb(18 26 34 / 90%); --thin: rgba(18, 26, 34, 0.1); }`;
  const over = ['--dark', '--light'];

  test('composites the glass over a map color', () => {
    expect(compositeOver([0, 0, 0, 0.5], '#ffffff')).toBe('#808080');
  });

  test('passes a strong glass and fails when the opacity drops below 4.5:1', () => {
    expect(checkContrast(css, [{ text: '--text', background: '--glass', over }])).toEqual([]);
    const problems = checkContrast(css, [{ text: '--text', background: '--thin', over }]);
    expect(problems[0]).toMatch(/--thin over --light.*is below 4\.5:1/);
  });

  test('requires map colors for a translucent background', () => {
    expect(checkContrast(css, [{ text: '--text', background: '--glass' }])[0]).toMatch(/needs/);
  });

  test('every glass token used for text is covered over the darkest and lightest map color', () => {
    const pairs = JSON.parse(read('contrast-pairs.json')) as ContrastPair[];
    for (const glass of ['--glass-bg', '--glass-bg-strong'])
      for (const text of ['--color-text', '--color-text-muted', '--color-accent']) {
        const pair = pairs.find((p) => p.text === text && p.background === glass);
        expect(pair?.over).toEqual(['--map-hillshade-shadow', '--map-label']);
      }
  });
});

describe('glass fallback and motion tokens (design §2.3, §5)', () => {
  const css = read('tokens.css');

  test('data-glass="off" removes the blur and uses the strong glass', () => {
    const rule = /:root\[data-glass='off'\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('--glass-bg: var(--glass-bg-strong)');
    expect(rule).toMatch(/--glass-blur:\s*0px/);
  });

  test('prefers-reduced-transparency applies the same fallback', () => {
    const media =
      /@media \(prefers-reduced-transparency: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(media).toContain('--glass-bg: var(--glass-bg-strong)');
    expect(media).toMatch(/--glass-blur:\s*0px/);
  });

  test('defines every motion token of design §5', () => {
    for (const name of [
      '--duration-fast',
      '--duration-base',
      '--duration-slow',
      '--duration-camera',
      '--ease-out',
      '--ease-in-out',
    ])
      expect(css).toContain(`${name}:`);
  });

  test('the UI font is Heebo, self-hosted through fontsource with no external host (AC 3)', () => {
    const global = read('global.css');
    for (const weight of ['400', '500', '600'])
      expect(global).toContain(`@fontsource/heebo/${weight}.css`);
    expect(css).toMatch(/--font-sans:\s*heebo,/);
    expect(global + css).not.toMatch(/https?:\/\/|fonts\.googleapis/);
  });
});

describe('rail icons (NFR-904, design §3.1)', () => {
  test('rail items and links use --color-text, a pair listed over the glass and both map extremes', () => {
    const toolbar = read('../ui/toolbar.module.css');
    expect(toolbar).toMatch(/\.item\s*\{[^}]*color:\s*var\(--color-text\)/);
    expect(toolbar).toMatch(/inline-size:\s*3rem/);
    const pairs = JSON.parse(read('contrast-pairs.json')) as ContrastPair[];
    expect(
      pairs.some(
        (p) => p.text === '--color-text' && p.background === '--glass-bg' && p.over?.length === 2,
      ),
    ).toBe(true);
    // The active item uses the accent glow, also listed.
    expect(toolbar).toMatch(/\[aria-pressed='true'\]\s*\{[^}]*var\(--glow-accent\)/);
  });
});
