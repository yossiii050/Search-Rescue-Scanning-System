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

/** Pixels of the map covered by floating chrome (rail, panel, top bar, dock), by physical edge. */
export interface ChromePadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export const NO_PADDING: ChromePadding = { top: 0, bottom: 0, left: 0, right: 0 };

/** A single participant is framed at least this close (a street-level view of a walker). */
export const POINT_ZOOM = 16;
const MIN_ZOOM = 2;
const MAX_ZOOM = 18;
/** An area is shown with this much more room than its own size, so its outline is not at the edge. */
const AREA_MARGIN = 1.3;
/** Extra room for a tilted view: perspective enlarges the near edge of the area. */
const TILT_MARGIN = 1.2;
const TILE_PX = 512;

const toRad = (deg: number) => (deg * Math.PI) / 180;
/** Web Mercator y in 0..1 (north at 0). */
const mercatorY = (lat: number) => (1 - Math.asinh(Math.tan(toRad(lat))) / Math.PI) / 2;
const latOfMercatorY = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

const clampZoom = (zoom: number) => Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM);

export interface CameraTarget {
  center: [lon: number, lat: number];
  zoom: number;
  /** The chrome padding the engine centers the target inside (the visible map area). */
  padding: ChromePadding;
  /** Only set for top-down mode: otherwise the current tilt and bearing stay as they are. */
  pitch?: number;
}

/**
 * The camera that frames a focus request. The target is centered in the part of the map that no
 * chrome covers (`padding`, which the engine applies), so it is never under a panel. Tilt and
 * bearing stay as the user set them (the focus no longer flattens the view); only the top-down mode
 * asks for pitch 0. A point keeps the current zoom if it is already closer than the participant view.
 * An area is fitted into the visible rectangle with a margin (more when tilted).
 */
export function cameraFor(
  focus: CameraFocus,
  viewport: Viewport,
  current: Pick<MapViewState, 'zoom'> & { pitch?: number },
  padding: ChromePadding = NO_PADDING,
  topDown = false,
): CameraTarget {
  const pitch = topDown ? { pitch: 0 } : {};
  if (focus.kind === 'point') {
    return {
      center: [focus.position[0], focus.position[1]],
      zoom: clampZoom(Math.max(current.zoom, POINT_ZOOM)),
      padding,
      ...pitch,
    };
  }
  const [west, south, east, north] = focus.bounds;
  const center: [number, number] = [
    (west + east) / 2,
    latOfMercatorY((mercatorY(south) + mercatorY(north)) / 2),
  ];
  const visibleWidth = Math.max(viewport.width - padding.left - padding.right, 1);
  const visibleHeight = Math.max(viewport.height - padding.top - padding.bottom, 1);
  const tilted = (topDown ? 0 : (current.pitch ?? 0)) > 5;
  const margin = tilted ? AREA_MARGIN * TILT_MARGIN : AREA_MARGIN;
  const fractionX = (east - west) / 360;
  const fractionY = mercatorY(south) - mercatorY(north);
  const fit = Math.min(
    fractionX > 0 ? visibleWidth / (TILE_PX * fractionX) : Infinity,
    fractionY > 0 ? visibleHeight / (TILE_PX * fractionY) : Infinity,
  );
  const zoom = !Number.isFinite(fit) || fit <= 0 ? POINT_ZOOM : clampZoom(Math.log2(fit / margin));
  return { center, zoom, padding, ...pitch };
}
