export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Whether the marker is inside the part of the map that no chrome covers: the card only follows it there. */
export function isInside(point: Point, visible: Rect): boolean {
  return (
    point.x >= visible.left &&
    point.x <= visible.right &&
    point.y >= visible.top &&
    point.y <= visible.bottom
  );
}

export interface CardPlacement {
  /** Top-left corner of the card, in the same coordinates as the anchor. */
  left: number;
  top: number;
  /** Where the card is, relative to the marker. */
  side: 'left' | 'right' | 'above' | 'below';
}

/**
 * The part around the selected marker that the card never covers: the selection ring (radius 20 px),
 * the role badges to the right of the marker (up to 56 px with the "+"), and a margin.
 */
const KEEP_CLEAR = { left: 28, right: 64, top: 28, bottom: 28 } as const;

const intersects = (a: Rect, b: Rect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const inside = (rect: Rect, area: Rect) =>
  rect.left >= area.left &&
  rect.right <= area.right &&
  rect.top >= area.top &&
  rect.bottom <= area.bottom;

/**
 * Where the floating card goes next to the selected marker (design §3.4): on the inline-end side,
 * level with the marker, or on the other side when that has fewer other markers under the card or the
 * first does not fit; above or below as a last resort. Always inside the visible map (which excludes
 * the chrome) and never over the marker, its selection ring, or its role badges. In RTL the
 * inline-end side is the left one.
 *
 * @param others screen positions of the other markers, to prefer the side where the card hides fewer
 */
export function placeCard(
  anchor: Point,
  card: Size,
  visible: Rect,
  dir: 'ltr' | 'rtl',
  others: readonly Point[] = [],
): CardPlacement {
  const clear: Rect = {
    left: anchor.x - KEEP_CLEAR.left,
    right: anchor.x + KEEP_CLEAR.right,
    top: anchor.y - KEEP_CLEAR.top,
    bottom: anchor.y + KEEP_CLEAR.bottom,
  };
  const verticalTop = Math.min(
    Math.max(anchor.y - card.height / 2, visible.top),
    Math.max(visible.bottom - card.height, visible.top),
  );
  const horizontalLeft = Math.min(
    Math.max(anchor.x - card.width / 2, visible.left),
    Math.max(visible.right - card.width, visible.left),
  );
  const candidate = (side: CardPlacement['side']): CardPlacement & { rect: Rect } => {
    const left =
      side === 'right' ? clear.right : side === 'left' ? clear.left - card.width : horizontalLeft;
    const top =
      side === 'above' ? clear.top - card.height : side === 'below' ? clear.bottom : verticalTop;
    return {
      left,
      top,
      side,
      rect: { left, top, right: left + card.width, bottom: top + card.height },
    };
  };
  const usable = (side: CardPlacement['side']) => {
    const c = candidate(side);
    return inside(c.rect, visible) && !intersects(c.rect, clear) ? c : undefined;
  };
  const crowd = (c: { rect: Rect }) =>
    others.filter(
      (p) => p.x >= c.rect.left && p.x <= c.rect.right && p.y >= c.rect.top && p.y <= c.rect.bottom,
    ).length;

  const endSide = dir === 'ltr' ? 'right' : 'left';
  const startSide = dir === 'ltr' ? 'left' : 'right';
  const sides = [usable(endSide), usable(startSide)].filter((c) => c !== undefined);
  if (sides.length > 0) {
    // The side with fewer markers under the card; a tie keeps the inline-end side.
    const best = sides.reduce((a, b) => (crowd(b) < crowd(a) ? b : a));
    return { left: best.left, top: best.top, side: best.side };
  }
  const vertical = usable('above') ?? usable('below');
  if (vertical) return { left: vertical.left, top: vertical.top, side: vertical.side };
  // The visible area is too small for any free place: the end side, kept inside the visible area.
  const fallback = candidate(endSide);
  return {
    left: Math.min(
      Math.max(fallback.left, visible.left),
      Math.max(visible.right - card.width, visible.left),
    ),
    top: fallback.top,
    side: fallback.side,
  };
}
