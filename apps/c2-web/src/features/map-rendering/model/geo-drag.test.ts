import { describe, expect, test } from 'vitest';
import { distanceMeters, radiusHandlePosition } from './geo-drag';

describe('geo-drag helpers', () => {
  test('radiusHandlePosition places the handle at approximately radiusM east of center', () => {
    const center = [34.95, 31.01] as const;
    const handle = radiusHandlePosition(center, 1000);
    expect(handle[1]).toBe(center[1]);
    expect(handle[0]).toBeGreaterThan(center[0]);
    expect(distanceMeters(center, handle)).toBeCloseTo(1000, -1);
  });

  test('distanceMeters returns 0 for identical coordinates', () => {
    expect(distanceMeters([35, 31], [35, 31])).toBe(0);
  });
});
