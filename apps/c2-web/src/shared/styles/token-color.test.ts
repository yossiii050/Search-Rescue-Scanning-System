import { describe, expect, test } from 'vitest';
import { parseCssColor, readTokenColor, readTokenRgba } from './token-color';

describe('parseCssColor', () => {
  test.each([
    ['#4cc2ff', [76, 194, 255, 255]],
    ['#FFF', [255, 255, 255, 255]],
    ['#11223344', [17, 34, 51, 68]],
    ['rgb(1, 2, 3)', [1, 2, 3, 255]],
    ['rgba(1, 2, 3, 0.5)', [1, 2, 3, 128]],
    ['rgb(1 2 3 / 50%)', [1, 2, 3, 128]],
    ['  #000000  ', [0, 0, 0, 255]],
  ])('%s', (input, expected) => {
    expect(parseCssColor(input)).toEqual(expected);
  });

  test('a color it cannot read is an error, not a silent black', () => {
    for (const bad of ['', 'red', '#12', 'hsl(0 0% 0%)']) {
      expect(() => parseCssColor(bad)).toThrow('Cannot read the color');
    }
  });
});

describe('design tokens', () => {
  test('a token is read from the document and parsed', () => {
    document.documentElement.style.setProperty('--test-token', '#0a0b0c');
    expect(readTokenColor('--test-token')).toBe('#0a0b0c');
    expect(readTokenRgba('--test-token')).toEqual([10, 11, 12, 255]);
  });

  test('an undefined token is an error', () => {
    expect(() => readTokenColor('--does-not-exist')).toThrow('not defined');
  });
});
