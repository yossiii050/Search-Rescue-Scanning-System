import {
  verticesFromGeoJsonPolygon,
  type GeoJsonPolygon,
  type LonLat,
} from '../../../shared/lib/polygon-geometry';

/**
 * Engine-neutral configuration for drawing or editing a single polygon on the map (S6-20).
 * Exposed through the `map-rendering` public index with no map-library types.
 */
export interface PolygonDrawConfig {
  /** Existing polygon to edit; omit when drawing a new polygon. */
  readonly initialPolygon?: GeoJsonPolygon | undefined;
  /** Called with the confirmed valid GeoJSON Polygon (`[lon, lat]`). */
  readonly onComplete: (polygon: GeoJsonPolygon) => void;
  /** Called when the user cancels (Cancel button or Escape key). */
  readonly onCancel: () => void;
}

export interface PolygonDraftState {
  readonly vertices: readonly LonLat[];
  readonly closed: boolean;
}

export function createPolygonDraft(initialPolygon?: GeoJsonPolygon): PolygonDraftState {
  if (!initialPolygon) {
    return { vertices: [], closed: false };
  }
  const vertices = verticesFromGeoJsonPolygon(initialPolygon);
  return { vertices, closed: vertices.length >= 3 };
}

export function addDraftVertex(draft: PolygonDraftState, vertex: LonLat): PolygonDraftState {
  if (draft.closed) return draft;
  return { ...draft, vertices: [...draft.vertices, vertex] };
}

export function moveDraftVertex(
  draft: PolygonDraftState,
  index: number,
  vertex: LonLat,
): PolygonDraftState {
  if (index < 0 || index >= draft.vertices.length) return draft;
  const next = draft.vertices.map((existing, i) => (i === index ? vertex : existing));
  return { ...draft, vertices: next };
}

export function undoDraftVertex(draft: PolygonDraftState): PolygonDraftState {
  if (draft.vertices.length === 0) return draft;
  const next = draft.vertices.slice(0, -1);
  return {
    vertices: next,
    closed: draft.closed && next.length >= 3,
  };
}

export function closeDraftPolygon(draft: PolygonDraftState): PolygonDraftState {
  if (draft.closed || draft.vertices.length < 3) return draft;
  return { ...draft, closed: true };
}
