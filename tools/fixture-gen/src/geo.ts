// Spherical WGS 84 geodesic utilities and 64-vertex circle Polygon approximation (ICD-002 §5.5).

import type { GeoJsonPolygon, LatLon, Position } from '@sar/contracts';

/** Mean Earth radius in meters (IUGG WGS 84). */
export const EARTH_RADIUS_M = 6_371_008.8;

/** Number of distinct vertices in the GeoJSON circle approximation (ICD-002 §5.5). */
export const CIRCLE_VERTEX_COUNT = 64;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** Round to fixed decimal places and normalize -0 to 0 for deterministic JSON. */
export function roundFixed(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Normalize longitude to [-180, 180]. */
function normalizeLon(lonDeg: number): number {
  let lon = ((((lonDeg + 180) % 360) + 360) % 360) - 180;
  if (lon === -180 && lonDeg > 0) lon = 180;
  return lon;
}

/**
 * Compute destination coordinate starting from `origin`, moving `distanceM` along
 * geographic `bearingRad` (0 = North, pi/2 = East, clockwise).
 */
export function destinationPoint(origin: LatLon, distanceM: number, bearingRad: number): LatLon {
  if (distanceM === 0) {
    return { lat: origin.lat, lon: origin.lon };
  }
  const lat1 = origin.lat * DEG_TO_RAD;
  const lon1 = origin.lon * DEG_TO_RAD;
  const angDist = distanceM / EARTH_RADIUS_M;

  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAng = Math.sin(angDist);
  const cosAng = Math.cos(angDist);

  const sinLat2 = sinLat1 * cosAng + cosLat1 * sinAng * Math.cos(bearingRad);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
  const lon2 =
    lon1 + Math.atan2(Math.sin(bearingRad) * sinAng * cosLat1, cosAng - sinLat1 * Math.sin(lat2));

  return {
    lat: lat2 * RAD_TO_DEG,
    lon: normalizeLon(lon2 * RAD_TO_DEG),
  };
}

/** Great-circle Haversine distance in meters between two WGS 84 coordinates. */
export function haversineDistanceM(a: LatLon, b: LatLon): number {
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLat = lat2 - lat1;
  const dLon = (b.lon - a.lon) * DEG_TO_RAD;

  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial geographic bearing in degrees [0, 360) from `a` to `b` (0 = North, 90 = East). */
export function initialBearingDeg(a: LatLon, b: LatLon): number {
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLon = (b.lon - a.lon) * DEG_TO_RAD;

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  const deg = (Math.atan2(y, x) * RAD_TO_DEG + 360) % 360;
  return deg;
}

/**
 * Build a 64-vertex counter-clockwise (RFC 7946) GeoJSON Polygon approximating a circle
 * of `radiusM` centered on `center`. Ring contains 64 distinct vertices plus closing vertex (65 positions).
 */
export function buildCirclePolygon(
  center: LatLon,
  radiusM: number,
  vertexCount = CIRCLE_VERTEX_COUNT,
): GeoJsonPolygon {
  const ring: Position[] = [];
  for (let i = 0; i < vertexCount; i++) {
    // Counter-clockwise starting East (math angle theta = 2*pi*i/N -> geographic bearing pi/2 - theta).
    const theta = (2 * Math.PI * i) / vertexCount;
    const bearingRad = Math.PI / 2 - theta;
    const pt = destinationPoint(center, radiusM, bearingRad);
    ring.push([roundFixed(pt.lon, 6), roundFixed(pt.lat, 6)]);
  }
  const first = ring[0];
  if (!first) {
    throw new Error('Circle polygon requires at least 3 vertices');
  }
  ring.push([first[0], first[1]]);

  return {
    type: 'Polygon',
    coordinates: [ring as [Position, Position, Position, Position, ...Position[]]],
  };
}

/**
 * Build a simple counter-clockwise GeoJSON Polygon buffering a sequence of track points by `halfWidthM`
 * (mock-quality ribbon with end caps for `--with-coverage`, S3-12).
 * For a single point, returns a 12-vertex disc of radius `halfWidthM`.
 */
export function buildBufferedPolylinePolygon(
  points: readonly LatLon[],
  halfWidthM: number,
): GeoJsonPolygon {
  const firstPt = points[0];
  if (!firstPt) {
    throw new Error('Track buffer requires at least 1 point');
  }
  if (points.length === 1) {
    return buildCirclePolygon(firstPt, halfWidthM, 12);
  }

  // Deduplicate consecutive identical points.
  const distinct: LatLon[] = [firstPt];
  for (let i = 1; i < points.length; i++) {
    const pt = points[i]!;
    const prev = distinct[distinct.length - 1]!;
    if (haversineDistanceM(prev, pt) > 0.25) {
      distinct.push(pt);
    }
  }
  if (distinct.length === 1) {
    return buildCirclePolygon(firstPt, halfWidthM, 12);
  }

  const leftSide: Position[] = [];
  const rightSide: Position[] = [];

  for (let i = 0; i < distinct.length; i++) {
    const curr = distinct[i]!;
    let bearingDeg: number;
    if (i === 0) {
      bearingDeg = initialBearingDeg(curr, distinct[1]!);
    } else if (i === distinct.length - 1) {
      bearingDeg = initialBearingDeg(distinct[i - 1]!, curr);
    } else {
      const b1 = initialBearingDeg(distinct[i - 1]!, curr) * DEG_TO_RAD;
      const b2 = initialBearingDeg(curr, distinct[i + 1]!) * DEG_TO_RAD;
      const avgSin = (Math.sin(b1) + Math.sin(b2)) / 2;
      const avgCos = (Math.cos(b1) + Math.cos(b2)) / 2;
      bearingDeg =
        Math.hypot(avgSin, avgCos) > 1e-6
          ? (Math.atan2(avgSin, avgCos) * RAD_TO_DEG + 360) % 360
          : initialBearingDeg(distinct[i - 1]!, curr);
    }

    const leftBearingRad = ((bearingDeg - 90 + 360) % 360) * DEG_TO_RAD;
    const rightBearingRad = ((bearingDeg + 90) % 360) * DEG_TO_RAD;
    const leftPt = destinationPoint(curr, halfWidthM, leftBearingRad);
    const rightPt = destinationPoint(curr, halfWidthM, rightBearingRad);

    leftSide.push([roundFixed(leftPt.lon, 6), roundFixed(leftPt.lat, 6)]);
    rightSide.push([roundFixed(rightPt.lon, 6), roundFixed(rightPt.lat, 6)]);
  }

  // Start cap (behind distinct[0]) and end cap (ahead of distinct[last]) so the ribbon is rounded and counter-clockwise.
  const startPt = distinct[0]!;
  const startForwardDeg = initialBearingDeg(startPt, distinct[1]!);
  const startBackPt = destinationPoint(
    startPt,
    halfWidthM,
    ((startForwardDeg + 180) % 360) * DEG_TO_RAD,
  );

  const endPt = distinct[distinct.length - 1]!;
  const endForwardDeg = initialBearingDeg(distinct[distinct.length - 2]!, endPt);
  const endTipPt = destinationPoint(endPt, halfWidthM, endForwardDeg * DEG_TO_RAD);

  // Counter-clockwise traversal: right side forward -> end tip -> left side backward -> start back -> close.
  const ring: Position[] = [
    ...rightSide,
    [roundFixed(endTipPt.lon, 6), roundFixed(endTipPt.lat, 6)],
    ...leftSide.slice().reverse(),
    [roundFixed(startBackPt.lon, 6), roundFixed(startBackPt.lat, 6)],
  ];
  const closePos = ring[0]!;
  ring.push([closePos[0], closePos[1]]);

  return {
    type: 'Polygon',
    coordinates: [ring as [Position, Position, Position, Position, ...Position[]]],
  };
}
