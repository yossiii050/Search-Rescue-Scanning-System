import { describe, expect, test } from 'vitest';
import { cameraFor, NO_PADDING, POINT_ZOOM, type CameraFocus } from './camera-focus';

const viewport = { width: 900, height: 700 };
const bounds = (west: number, south: number, east: number, north: number): CameraFocus => ({
  requestId: 1,
  kind: 'bounds',
  bounds: [west, south, east, north],
});

/** Width of a longitude span in pixels at a zoom. */
const widthPx = (west: number, east: number, zoom: number) =>
  ((east - west) / 360) * 512 * 2 ** zoom;

describe('cameraFor (FR-711 AC 1)', () => {
  test('a participant is centered on its position', () => {
    const { center } = cameraFor(
      { requestId: 1, kind: 'point', position: [34.95, 31.01] },
      viewport,
      { zoom: 12 },
    );
    expect(center).toEqual([34.95, 31.01]);
  });

  test('a focus keeps the bearing and the tilt of the user (S6U-05 AC 1)', () => {
    const area = cameraFor(bounds(34.9, 30.97, 35.0, 31.05), viewport, { zoom: 5, pitch: 60 });
    expect(area).not.toHaveProperty('bearing');
    expect(area).not.toHaveProperty('pitch');
    const point = cameraFor({ requestId: 1, kind: 'point', position: [34.95, 31.01] }, viewport, {
      zoom: 5,
      pitch: 60,
    });
    expect(point).not.toHaveProperty('bearing');
    expect(point).not.toHaveProperty('pitch');
  });

  test('top-down mode yields pitch 0 for a participant and for an area', () => {
    const at = { requestId: 1, kind: 'point', position: [34.95, 31.01] } as const;
    expect(cameraFor(at, viewport, { zoom: 5, pitch: 60 }, NO_PADDING, true).pitch).toBe(0);
    expect(
      cameraFor(
        bounds(34.9, 30.97, 35.0, 31.05),
        viewport,
        { zoom: 5, pitch: 60 },
        NO_PADDING,
        true,
      ).pitch,
    ).toBe(0);
  });

  test('the chrome padding is handed to the engine, which centers the target in the visible area', () => {
    const padding = { top: 60, bottom: 40, left: 440, right: 20 };
    const target = cameraFor(
      { requestId: 1, kind: 'point', position: [34.95, 31.01] },
      viewport,
      { zoom: 12 },
      padding,
    );
    expect(target.padding).toEqual(padding);
    expect(target.center).toEqual([34.95, 31.01]);
  });

  test('an area fits inside the visible rectangle, for a collapsed and for an open panel (FR-711 AC 1)', () => {
    const area = bounds(34.9, 30.97, 35.0, 31.05);
    const collapsed = { top: 60, bottom: 40, left: 70, right: 20 };
    const open = { top: 60, bottom: 40, left: 70 + 360 + 12, right: 20 };
    for (const padding of [collapsed, open]) {
      const { zoom } = cameraFor(area, viewport, { zoom: 5, pitch: 60 }, padding);
      const visibleWidth = viewport.width - padding.left - padding.right;
      const visibleHeight = viewport.height - padding.top - padding.bottom;
      expect(widthPx(34.9, 35.0, zoom)).toBeLessThan(visibleWidth);
      // the height of the area in pixels (Web Mercator) also fits the visible height
      const mercY = (lat: number) =>
        (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;
      expect((mercY(30.97) - mercY(31.05)) * 512 * 2 ** zoom).toBeLessThan(visibleHeight);
    }
    // An open panel leaves less room, so the same area needs a lower zoom.
    expect(cameraFor(area, viewport, { zoom: 5 }, open).zoom).toBeLessThan(
      cameraFor(area, viewport, { zoom: 5 }, collapsed).zoom,
    );
  });

  test('a participant is framed at the participant zoom, or closer if the view already is', () => {
    const focus: CameraFocus = { requestId: 1, kind: 'point', position: [34.95, 31.01] };
    expect(cameraFor(focus, viewport, { zoom: 11 }).zoom).toBe(POINT_ZOOM);
    expect(cameraFor(focus, viewport, { zoom: 17.5 }).zoom).toBe(17.5);
  });

  test('an area is centered and fits entirely inside the view, with a margin', () => {
    const area = bounds(34.9, 30.97, 35.0, 31.05);
    const { center, zoom } = cameraFor(area, viewport, { zoom: 5 });
    expect(center[0]).toBeCloseTo(34.95, 6);
    expect(center[1]).toBeCloseTo(31.01, 3);
    expect(widthPx(34.9, 35.0, zoom)).toBeLessThan(viewport.width);
    // not framed far too wide either: the area fills at least half of the limiting side
    expect(widthPx(34.9, 35.0, zoom)).toBeGreaterThan(viewport.width / 2);
  });

  test('a tall area is limited by the height of the view', () => {
    // Same width, very different height: only the height can explain the lower zoom.
    const tall = cameraFor(bounds(34.95, 30.5, 34.96, 31.5), viewport, { zoom: 5 });
    const short = cameraFor(bounds(34.95, 31.0, 34.96, 31.01), viewport, { zoom: 5 });
    expect(tall.zoom).toBeLessThan(short.zoom);
  });

  test('a bigger area needs a lower zoom than a smaller one', () => {
    const small = cameraFor(bounds(34.94, 31.0, 34.96, 31.02), viewport, { zoom: 5 });
    const large = cameraFor(bounds(34.8, 30.9, 35.1, 31.2), viewport, { zoom: 5 });
    expect(large.zoom).toBeLessThan(small.zoom);
  });

  test('a smaller view needs a lower zoom for the same area', () => {
    const area = bounds(34.9, 30.97, 35.0, 31.05);
    expect(cameraFor(area, { width: 450, height: 350 }, { zoom: 5 }).zoom).toBeLessThan(
      cameraFor(area, viewport, { zoom: 5 }).zoom,
    );
  });

  test('an empty area (a single point) falls back to the participant zoom, never to infinity', () => {
    const { zoom } = cameraFor(bounds(34.95, 31.01, 34.95, 31.01), viewport, { zoom: 5 });
    expect(zoom).toBe(POINT_ZOOM);
  });

  test('the zoom stays within the range of the map', () => {
    expect(
      cameraFor(bounds(-179, -80, 179, 80), viewport, { zoom: 5 }).zoom,
    ).toBeGreaterThanOrEqual(2);
    expect(
      cameraFor(bounds(34.95, 31.01, 34.950001, 31.010001), viewport, { zoom: 5 }).zoom,
    ).toBeLessThanOrEqual(18);
  });
});
