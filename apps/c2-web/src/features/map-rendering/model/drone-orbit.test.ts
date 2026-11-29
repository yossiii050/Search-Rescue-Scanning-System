import { describe, expect, test } from 'vitest';
import { DRONE_PITCH_DEG, ORBIT_PERIOD_MS, orbitBearing } from './drone-orbit';

describe('drone teaser orbit (S6U-16 AC 4, AC 5)', () => {
  test('a low oblique camera, pitch about 75 degrees', () => {
    expect(DRONE_PITCH_DEG).toBe(75);
  });

  test('one full turn per period, back where it started', () => {
    expect(orbitBearing(0, false)).toBe(0);
    expect(orbitBearing(ORBIT_PERIOD_MS / 4, false)).toBeCloseTo(90, 6);
    expect(orbitBearing(ORBIT_PERIOD_MS, false)).toBeCloseTo(0, 6);
    expect(orbitBearing(ORBIT_PERIOD_MS * 2.5, false)).toBeCloseTo(180, 6);
  });

  test('reduced motion: a still view', () => {
    expect(orbitBearing(ORBIT_PERIOD_MS / 3, true)).toBe(0);
  });

  test('a pure function of time: negative elapsed time is the start', () => {
    expect(orbitBearing(-5000, false)).toBe(0);
  });
});
