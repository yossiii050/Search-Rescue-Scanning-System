import { describe, expect, test } from 'vitest';
import { incidentSummary } from '../../test/static-incident-store';
import { initialViewFor } from './incident-view';

const incident = (radiusM: number | undefined, lat = 31.01) => ({
  ...incidentSummary('x', 'exercise'),
  primaryReferencePoint: { lat, lon: 34.95 },
  searchAreaShape: radiusM === undefined ? { type: 'circle' } : { type: 'circle', radiusM },
});

describe('initialViewFor and the 3D buildings (S6U-06 AC 2, OQ-045)', () => {
  const BUILDINGS_MIN_ZOOM = 14; // map-rendering: BUILDINGS_MIN_ZOOM (design §4.2)

  test('the default view of a wide search area is below the building zoom: no buildings drawn', () => {
    expect(initialViewFor(incident(3000)).zoom).toBeLessThan(BUILDINGS_MIN_ZOOM);
    expect(initialViewFor(incident(10000)).zoom).toBeLessThan(BUILDINGS_MIN_ZOOM);
  });

  test('a small search area (about 1.7 km radius or less) starts at or above it: the fade shows buildings', () => {
    expect(initialViewFor(incident(500)).zoom).toBeGreaterThanOrEqual(BUILDINGS_MIN_ZOOM);
  });
});

describe('initialViewFor', () => {
  test('is centered on the reference point, tilted for relief, facing north', () => {
    const view = initialViewFor(incident(500));
    expect(view.center).toEqual([34.95, 31.01]);
    expect(view.pitch).toBe(60);
    expect(view.bearing).toBe(0);
  });

  test('a larger search area is shown from further away', () => {
    expect(initialViewFor(incident(5000)).zoom).toBeLessThan(initialViewFor(incident(500)).zoom);
    expect(initialViewFor(incident(500)).zoom - initialViewFor(incident(5000)).zoom).toBeCloseTo(
      Math.log2(10),
      5,
    );
  });

  test('a 500 m circle fits in a sensible zoom', () => {
    const zoom = initialViewFor(incident(500)).zoom;
    expect(zoom).toBeGreaterThan(13);
    expect(zoom).toBeLessThan(16);
  });

  test('the zoom stays in a usable range for extreme radii', () => {
    expect(initialViewFor(incident(1)).zoom).toBe(17);
    expect(initialViewFor(incident(50_000_000)).zoom).toBe(2);
  });

  test('without a radius the view falls back to a fixed zoom', () => {
    expect(initialViewFor(incident(undefined)).zoom).toBe(12);
  });
});
