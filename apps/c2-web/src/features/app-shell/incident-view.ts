import type { IncidentSummary } from '@sar/contracts';
import type { MapViewState } from '../map-rendering';

/** Metres per pixel of a Web Mercator map at zoom 0 on the equator (512 px tiles). */
const METRES_PER_PIXEL_Z0 = 78271.517;
/** Width of the map the first view is fitted to, in pixels. */
const FIT_WIDTH_PX = 900;
/** The first view shows the search area with this multiple of its diameter across. */
const FIT_DIAMETERS = 2.2;
const INITIAL_PITCH_DEG = 60;
const FALLBACK_ZOOM = 12;

/**
 * The camera a map starts with for an incident: centered on the primary reference point, tilted so
 * the relief is visible (FR-701 AC 1), with the whole search area in view. Another place to look
 * (a participant, the area) is a focus action, not this (S1-11).
 */
export function initialViewFor(incident: IncidentSummary): MapViewState {
  const { lat, lon } = incident.primaryReferencePoint;
  const radiusM = incident.searchAreaShape.radiusM;
  const zoom =
    radiusM !== undefined && radiusM > 0
      ? Math.log2(
          (METRES_PER_PIXEL_Z0 * Math.cos((lat * Math.PI) / 180) * FIT_WIDTH_PX) /
            (2 * radiusM * FIT_DIAMETERS),
        )
      : FALLBACK_ZOOM;
  return {
    center: [lon, lat],
    zoom: Math.min(Math.max(zoom, 2), 17),
    bearing: 0,
    pitch: INITIAL_PITCH_DEG,
  };
}
