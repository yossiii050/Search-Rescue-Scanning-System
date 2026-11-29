/** Camera of the map, in engine-neutral terms (WGS 84 `[lon, lat]`, degrees, Web Mercator zoom). */
export interface MapViewState {
  center: readonly [lon: number, lat: number];
  zoom: number;
  /** Rotation in degrees clockwise from north. */
  bearing: number;
  /** Tilt in degrees from straight down. */
  pitch: number;
}

/** Highest tilt: steep views are useful for relief, but a horizon-level view hides the search area. */
export const MAX_PITCH_DEG = 80;

/** The tilt a map starts with and returns to from the top-down view (design §4.1). */
export const INITIAL_TILT_DEG = 60;
