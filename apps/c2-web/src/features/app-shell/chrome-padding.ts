import type { ChromePadding } from '../map-rendering';

type ChromeEdge = 'start' | 'end' | 'top' | 'bottom';

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ChromeItem extends Box {
  edge: ChromeEdge;
}

/**
 * How much of the map the floating chrome covers, per physical side: for each item on an edge, the
 * distance from that edge of the map to the item's far side. The camera centers its targets in what
 * is left, so a framed participant or area is never under the rail, the panel, or the top bar.
 */
export function paddingFromChrome(
  map: Box,
  items: readonly ChromeItem[],
  dir: 'ltr' | 'rtl',
): ChromePadding {
  const padding: ChromePadding = { top: 0, bottom: 0, left: 0, right: 0 };
  for (const item of items) {
    const physical =
      item.edge === 'start'
        ? dir === 'rtl'
          ? 'right'
          : 'left'
        : item.edge === 'end'
          ? dir === 'rtl'
            ? 'left'
            : 'right'
          : item.edge;
    const covered =
      physical === 'left'
        ? item.right - map.left
        : physical === 'right'
          ? map.right - item.left
          : physical === 'top'
            ? item.bottom - map.top
            : map.bottom - item.top;
    padding[physical] = Math.max(padding[physical], Math.max(0, Math.round(covered)));
  }
  return padding;
}

const EDGES = new Set<string>(['start', 'end', 'top', 'bottom']);

/** Reads the marked chrome (`data-chrome-edge`) inside the incident screen at this moment. */
export function readChromePadding(root: HTMLElement | null, dir: 'ltr' | 'rtl'): ChromePadding {
  if (!root) return { top: 0, bottom: 0, left: 0, right: 0 };
  const items: ChromeItem[] = [];
  for (const element of root.querySelectorAll<HTMLElement>('[data-chrome-edge]')) {
    const edge = element.dataset.chromeEdge;
    if (!edge || !EDGES.has(edge)) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    items.push({
      edge: edge as ChromeEdge,
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
    });
  }
  return paddingFromChrome(root.getBoundingClientRect(), items, dir);
}
