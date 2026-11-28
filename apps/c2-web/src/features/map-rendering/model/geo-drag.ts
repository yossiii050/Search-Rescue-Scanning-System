const EARTH_RADIUS_M = 6_371_008.8;
const METRES_PER_DEG_LAT = 111_320;
const DEG_TO_RAD = Math.PI / 180;

/**
 * Returns a WGS 84 `[lon, lat]` position on the east perimeter of a circle centered at `center`
 * with radius `radiusM` metres. Used to place the search-area resize handle on the map.
 */
export function radiusHandlePosition(
  center: readonly [lon: number, lat: number],
  radiusM: number,
): readonly [lon: number, lat: number] {
  const [lon, lat] = center;
  const cosLat = Math.max(0.01, Math.cos(lat * DEG_TO_RAD));
  const deltaLon = radiusM / (METRES_PER_DEG_LAT * cosLat);
  const clampedLon = Math.max(-180, Math.min(180, lon + deltaLon));
  return [clampedLon, lat];
}

/**
 * Great-circle distance in metres between two WGS 84 `[lon, lat]` positions (Haversine formula).
 */
export function distanceMeters(
  a: readonly [lon: number, lat: number],
  b: readonly [lon: number, lat: number],
): number {
  const [lon1, lat1] = a;
  const [lon2, lat2] = b;
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat + Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}
