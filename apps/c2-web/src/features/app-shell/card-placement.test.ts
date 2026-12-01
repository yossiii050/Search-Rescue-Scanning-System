import { describe, expect, test } from 'vitest';
import { isInside, placeCard, type Point } from './card-placement';

const card = { width: 256, height: 180 };
const visible = { left: 70, top: 60, right: 1000, bottom: 800 };
// What must stay free around the selected marker: the ring (20 px), the role badges to its right (up to 56 px), a margin.
const zoneOf = (m: Point) => ({
  left: m.x - 28,
  right: m.x + 64,
  top: m.y - 28,
  bottom: m.y + 28,
});
const rectOf = (p: { left: number; top: number }) => ({
  left: p.left,
  top: p.top,
  right: p.left + card.width,
  bottom: p.top + card.height,
});
const overlaps = (
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number },
) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe('placeCard (S6U-08 AC 3, design §3.4)', () => {
  test('the card sits on the inline-end side of the marker, level with it', () => {
    const marker = { x: 500, y: 400 };
    const ltr = placeCard(marker, card, visible, 'ltr');
    expect(ltr.side).toBe('right');
    expect(ltr.left).toBeGreaterThan(marker.x);
    expect(ltr.top + card.height / 2).toBeCloseTo(marker.y, 0);
    const rtl = placeCard(marker, card, visible, 'rtl');
    expect(rtl.side).toBe('left');
    expect(rtl.left + card.width).toBeLessThan(marker.x);
  });

  test('it never covers the marker, its selection ring, or its badges, wherever the marker is', () => {
    for (const dir of ['ltr', 'rtl'] as const)
      for (const x of [80, 300, 500, 900, 995])
        for (const y of [65, 400, 795]) {
          const marker = { x, y };
          const placed = placeCard(marker, card, visible, dir);
          expect(overlaps(rectOf(placed), zoneOf(marker)), `${dir} ${x},${y}`).toBe(false);
        }
  });

  test('it stays inside the visible area, which excludes the chrome', () => {
    for (const dir of ['ltr', 'rtl'] as const)
      for (const x of [150, 500, 900])
        for (const y of [62, 400, 798]) {
          const r = rectOf(placeCard({ x, y }, card, visible, dir));
          expect(r.left, `${dir} ${x},${y}`).toBeGreaterThanOrEqual(visible.left);
          expect(r.right).toBeLessThanOrEqual(visible.right);
          expect(r.top).toBeGreaterThanOrEqual(visible.top);
          expect(r.bottom).toBeLessThanOrEqual(visible.bottom);
        }
  });

  test('it flips to the other side near the edge of the visible map', () => {
    expect(placeCard({ x: 900, y: 400 }, card, visible, 'ltr').side).toBe('left');
    expect(placeCard({ x: 150, y: 400 }, card, visible, 'rtl').side).toBe('right');
  });

  test('it prefers the side with fewer other markers under the card (S6U-08)', () => {
    const marker = { x: 500, y: 400 };
    const crowdedEnd = Array.from({ length: 6 }, (_, i) => ({
      x: 600 + i * 30,
      y: 380 + (i % 3) * 20,
    }));
    const ltr = placeCard(marker, card, visible, 'ltr', crowdedEnd);
    expect(ltr.side).toBe('left');
    const crowdedStart = Array.from({ length: 6 }, (_, i) => ({
      x: 300 + i * 20,
      y: 380 + (i % 3) * 20,
    }));
    expect(placeCard(marker, card, visible, 'ltr', crowdedStart).side).toBe('right');
    // A tie keeps the inline-end side, in both directions.
    expect(placeCard(marker, card, visible, 'ltr', []).side).toBe('right');
    expect(placeCard(marker, card, visible, 'rtl', []).side).toBe('left');
  });

  test('with no room on either side the card goes above or below, still clear of the marker', () => {
    const narrow = { left: 400, top: 60, right: 700, bottom: 800 };
    const marker = { x: 550, y: 400 };
    const placed = placeCard(marker, card, narrow, 'ltr');
    expect(['above', 'below']).toContain(placed.side);
    expect(overlaps(rectOf(placed), zoneOf(marker))).toBe(false);
  });
});

describe('isInside: the card only follows a marker in the visible area', () => {
  test('a marker under the chrome or off the screen is outside', () => {
    expect(isInside({ x: 500, y: 400 }, visible)).toBe(true);
    expect(isInside({ x: 30, y: 400 }, visible)).toBe(false); // under the panel
    expect(isInside({ x: 500, y: 20 }, visible)).toBe(false); // under the top bar
    expect(isInside({ x: 5000, y: 400 }, visible)).toBe(false);
  });
});

test('with no free place the fallback stays inside the visible area', () => {
  const tiny = { left: 100, top: 100, right: 300, bottom: 250 };
  const placed = placeCard({ x: 200, y: 175 }, card, tiny, 'ltr');
  expect(placed.left).toBeGreaterThanOrEqual(tiny.left);
});
