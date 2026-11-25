import type { MapViewState } from './map-view';

/**
 * A request to frame something on the map, in engine-neutral terms (FR-711). `requestId` is new for
 * every request, so asking for the same target again frames it again.
 */
export type CameraFocus = { readonly requestId: number } & (
  | { readonly kind: 'point'; readonly position: readonly [lon: number, lat: number] }
  | {
      readonly kind: 'bounds';
      /** `[west, south, east, north]` in WGS 84 degrees. */
      readonly bounds: readonly [west: number, south: number, east: number, north: number];
    }
);

export interface Viewport {
  width: number;
  height: number;
}

/** A single participant is framed at least this close (a street-level view of a walker). */
export const POINT_ZOOM = 16;
const MIN_ZOOM = 2;
const MAX_ZOOM = 18;
/** An area is shown with this much more room than its own size, so its outline is not at the edge. */
const AREA_MARGIN = 1.3;
const TILE_PX = 512;

const toRad = (deg: number) => (deg * Math.PI) / 180;
/** Web Mercator y in 0..1 (north at 0). */
const mercatorY = (lat: number) => (1 - Math.asinh(Math.tan(toRad(lat))) / Math.PI) / 2;
const latOfMercatorY = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

const clampZoom = (zoom: number) => Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM);

/**
 * The camera that frames a focus request in a viewport of the given size. A point keeps the
 * bearing and tilt the user set, and the current zoom if it is already closer than the participant
 * view. An area is shown north-up and looking straight down: with a tilt or a rotation its extent
 * would not fit the view by this arithmetic (perspective enlarges the near edge, rotation moves
 * the corners out), so the camera turns to that view and the whole extent fits with a margin.
 */
export function cameraFor(
  focus: CameraFocus,
  viewport: Viewport,
  current: Pick<MapViewState, 'zoom'>,
): { center: [lon: number, lat: number]; zoom: number; bearing?: number; pitch?: number } {
  if (focus.kind === 'point') {
    return {
      center: [focus.position[0], focus.position[1]],
      zoom: clampZoom(Math.max(current.zoom, POINT_ZOOM)),
    };
  }
  const [west, south, east, north] = focus.bounds;
  const center: [number, number] = [
    (west + east) / 2,
    latOfMercatorY((mercatorY(south) + mercatorY(north)) / 2),
  ];
  const fractionX = (east - west) / 360;
  const fractionY = mercatorY(south) - mercatorY(north);
  const fit = Math.min(
    fractionX > 0 ? viewport.width / (TILE_PX * fractionX) : Infinity,
    fractionY > 0 ? viewport.height / (TILE_PX * fractionY) : Infinity,
  );
  const zoom =
    !Number.isFinite(fit) || fit <= 0 ? POINT_ZOOM : clampZoom(Math.log2(fit / AREA_MARGIN));
  return { center, zoom, bearing: 0, pitch: 0 };
}
