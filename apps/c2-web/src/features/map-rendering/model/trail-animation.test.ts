import { describe, expect, test } from 'vitest';
import { drawFraction, fadeOpacity, truncatePath } from './trail-animation';

const line = [
  [0, 0],
  [1, 0],
  [1, 1],
] as const;

describe('glowing trail animation (S6U-09 AC 1, design §4.4, §5)', () => {
  test('draws along its length: half the length is the first half of the path', () => {
    const half = truncatePath(line, 0.5);
    expect(half.at(-1)?.[0]).toBeCloseTo(1, 6);
    expect(half.at(-1)?.[1]).toBeCloseTo(0, 6);
    expect(truncatePath(line, 1)).toEqual([...line]);
    expect(truncatePath(line, 0)).toEqual([[0, 0]]);
  });

  test('the draw-in takes 600 ms, and reduced motion draws it at once', () => {
    expect(drawFraction(0, false)).toBe(0);
    expect(drawFraction(300, false)).toBeCloseTo(0.5, 6);
    expect(drawFraction(9000, false)).toBe(1);
    expect(drawFraction(0, true)).toBe(1);
  });

  test('the fade goes from 1 to 0 over its length; reduced motion has no fade', () => {
    expect(fadeOpacity(0, 220, false)).toBe(1);
    expect(fadeOpacity(110, 220, false)).toBeCloseTo(0.5, 6);
    expect(fadeOpacity(500, 220, false)).toBe(0);
    expect(fadeOpacity(0, 220, true)).toBe(0);
  });
});
