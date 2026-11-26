import type { CoverageGaps, CoverageItem } from '@sar/contracts';
import type {
  CoverageGapsLayerDescriptor,
  CoverageGroup,
  CoverageLayerDescriptor,
  CoveragePolygon,
  PolygonRings,
} from './layer-descriptors';

type Ring = readonly (readonly [number, number])[];

const ringOf = (positions: readonly (readonly number[])[]): Ring =>
  positions.flatMap((p) =>
    p[0] !== undefined && p[1] !== undefined ? [[p[0], p[1]] as const] : [],
  );

/** The polygons of an area geometry (`Polygon` or `MultiPolygon`); no other type has an area. */
export function polygonsOf(
  geometry: CoverageItem['geometry'] | NonNullable<CoverageGaps['uncovered']>,
): readonly PolygonRings[] {
  switch (geometry.type) {
    case 'Polygon':
      return [geometry.coordinates.map(ringOf)];
    case 'MultiPolygon':
      return geometry.coordinates.map((polygon) => polygon.map(ringOf));
    default:
      return [];
  }
}

const sameRefs = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

interface CachedGroup {
  group: CoverageGroup;
  /** The item objects the group was built from, in order: equal objects mean an unchanged group. */
  items: readonly CoverageItem[];
}

/**
 * Builds the coverage layer from the store's items. The store keeps the identity of an item that did not change, so a group whose items are
 * the same objects as last time is returned as it was, and the renderer leaves its layers alone: a coverage update that touches two
 * participations redraws two groups, not the whole coverage (NFR-106 with two hours of coverage).
 */
export function createCoverageLayerBuilder() {
  let cache = new Map<string, CachedGroup>();
  let last: CoverageLayerDescriptor | undefined;

  return (items: Readonly<Record<string, CoverageItem>>): CoverageLayerDescriptor => {
    const byParticipation = new Map<string, CoverageItem[]>();
    for (const item of Object.values(items)) {
      const list = byParticipation.get(item.participationId);
      if (list) list.push(item);
      else byParticipation.set(item.participationId, [item]);
    }

    const next = new Map<string, CachedGroup>();
    for (const [participationId, list] of byParticipation) {
      list.sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0));
      const previous = cache.get(participationId);
      if (previous && sameRefs(previous.items, list)) {
        next.set(participationId, previous);
        continue;
      }
      const polygons = (quality: 'normal' | 'low-accuracy'): CoveragePolygon[] =>
        list
          .filter((item) => (item.quality === 'low-accuracy') === (quality === 'low-accuracy'))
          .flatMap((item) =>
            polygonsOf(item.geometry).map((rings) => ({ id: item.itemId, rings })),
          );
      next.set(participationId, {
        items: list,
        group: {
          id: participationId,
          normal: polygons('normal'),
          lowAccuracy: polygons('low-accuracy'),
        },
      });
    }
    cache = next;

    const groups = [...next.values()].map((cached) => cached.group);
    if (last && sameRefs(last.groups, groups)) return last;
    last = {
      kind: 'coverage',
      id: 'coverage',
      groups,
      normalColorToken: '--map-coverage',
      lowAccuracyColorToken: '--map-coverage-low-accuracy',
    };
    return last;
  };
}

/** The gaps layer; `undefined` until the first gaps computation, and for a search area that is fully covered (no `uncovered` geometry). */
export function coverageGapsLayerOf(
  gaps: CoverageGaps | undefined,
): CoverageGapsLayerDescriptor | undefined {
  if (!gaps?.uncovered) return undefined;
  return {
    kind: 'coverage-gaps',
    id: 'coverage-gaps',
    polygons: polygonsOf(gaps.uncovered),
    colorToken: '--map-coverage-gaps',
  };
}
