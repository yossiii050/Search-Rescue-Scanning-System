/** WGS 84 coordinate pair `[longitude, latitude]` (RFC 7946). */
export type LonLat = readonly [lon: number, lat: number];

/** RFC 7946 GeoJSON Polygon geometry with `[lon, lat]` positions. */
export interface GeoJsonPolygon {
  readonly type: 'Polygon';
  readonly coordinates: readonly (readonly LonLat[])[];
}

type PolygonValidationIssue = 'too-few-vertices' | 'zero-area' | 'self-intersection';

export interface PolygonValidationResult {
  readonly valid: boolean;
  readonly issues: readonly PolygonValidationIssue[];
  readonly polygon: GeoJsonPolygon | undefined;
}

const EARTH_METERS_PER_DEG_LAT = 111_320;
const POINT_EPSILON = 1e-10;
const ORIENT_EPSILON = 1e-12;
const MIN_AREA_SQ_M = 1e-2;

function pointsEqual(a: LonLat, b: LonLat): boolean {
  return Math.abs(a[0] - b[0]) <= POINT_EPSILON && Math.abs(a[1] - b[1]) <= POINT_EPSILON;
}

function cross(o: LonLat, a: LonLat, b: LonLat): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function pointOnSegment(a: LonLat, b: LonLat, p: LonLat): boolean {
  return (
    p[0] >= Math.min(a[0], b[0]) - POINT_EPSILON &&
    p[0] <= Math.max(a[0], b[0]) + POINT_EPSILON &&
    p[1] >= Math.min(a[1], b[1]) - POINT_EPSILON &&
    p[1] <= Math.max(a[1], b[1]) + POINT_EPSILON
  );
}

function segmentsProperlyCross(a: LonLat, b: LonLat, c: LonLat, d: LonLat): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return (
    ((d1 > ORIENT_EPSILON && d2 < -ORIENT_EPSILON) ||
      (d1 < -ORIENT_EPSILON && d2 > ORIENT_EPSILON)) &&
    ((d3 > ORIENT_EPSILON && d4 < -ORIENT_EPSILON) || (d3 < -ORIENT_EPSILON && d4 > ORIENT_EPSILON))
  );
}

function segmentsTouchOrOverlap(a: LonLat, b: LonLat, c: LonLat, d: LonLat): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (Math.abs(d1) <= ORIENT_EPSILON && pointOnSegment(c, d, a)) return true;
  if (Math.abs(d2) <= ORIENT_EPSILON && pointOnSegment(c, d, b)) return true;
  if (Math.abs(d3) <= ORIENT_EPSILON && pointOnSegment(a, b, c)) return true;
  if (Math.abs(d4) <= ORIENT_EPSILON && pointOnSegment(a, b, d)) return true;
  return false;
}

/**
 * Extracts editable open-ring vertices from a GeoJSON Polygon's exterior ring,
 * stripping the closing duplicate vertex when present.
 */
export function verticesFromGeoJsonPolygon(polygon: GeoJsonPolygon): readonly LonLat[] {
  const ring = polygon.coordinates[0];
  if (!ring || ring.length === 0) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (ring.length >= 2 && first && last && pointsEqual(first, last)) {
    return ring.slice(0, -1).map(([lon, lat]) => [lon, lat] as const);
  }
  return ring.map(([lon, lat]) => [lon, lat] as const);
}

/**
 * Builds a closed RFC 7946 GeoJSON Polygon from open-ring vertices `[lon, lat]`.
 * Returns `undefined` when fewer than 3 vertices are given.
 */
export function toGeoJsonPolygon(vertices: readonly LonLat[]): GeoJsonPolygon | undefined {
  const first = vertices[0];
  if (vertices.length < 3 || !first) return undefined;
  return {
    type: 'Polygon',
    coordinates: [[...vertices.map(([lon, lat]) => [lon, lat] as const), [first[0], first[1]]]],
  };
}

/**
 * Approximate planar area in square meters using local equirectangular scaling around the mean latitude.
 * Suitable for small operational areas and zero-area detection.
 */
export function polygonAreaSqMeters(vertices: readonly LonLat[]): number {
  const n = vertices.length;
  if (n < 3) return 0;
  let latSum = 0;
  for (const [, lat] of vertices) latSum += lat;
  const meanLatRad = ((latSum / n) * Math.PI) / 180;
  const metersPerDegLon = EARTH_METERS_PER_DEG_LAT * Math.cos(meanLatRad);

  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const curr = vertices[i];
    const next = vertices[(i + 1) % n];
    if (!curr || !next) continue;
    const x1 = curr[0] * metersPerDegLon;
    const y1 = curr[1] * EARTH_METERS_PER_DEG_LAT;
    const x2 = next[0] * metersPerDegLon;
    const y2 = next[1] * EARTH_METERS_PER_DEG_LAT;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

function hasProperEdgeCrossing(vertices: readonly LonLat[]): boolean {
  const n = vertices.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    if (!a || !b) continue;
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      const c = vertices[j];
      const d = vertices[(j + 1) % n];
      if (!c || !d) continue;
      if (segmentsProperlyCross(a, b, c, d)) return true;
    }
  }
  return false;
}

/**
 * Detects whether a closed ring of vertices self-intersects (crossing edges, pinched/touching
 * non-adjacent edges, duplicate vertices, or 180-degree fold-back on adjacent edges).
 */
export function hasSelfIntersection(vertices: readonly LonLat[]): boolean {
  const n = vertices.length;
  if (n < 3) return false;

  for (let i = 0; i < n; i += 1) {
    const a = vertices[i];
    if (!a) continue;
    for (let j = i + 1; j < n; j += 1) {
      const b = vertices[j];
      if (b && pointsEqual(a, b)) return true;
    }
  }

  for (let i = 0; i < n; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    if (!a || !b) continue;
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      const c = vertices[j];
      const d = vertices[(j + 1) % n];
      if (!c || !d) continue;
      if (segmentsProperlyCross(a, b, c, d) || segmentsTouchOrOverlap(a, b, c, d)) return true;
    }
  }

  // Adjacent 180-degree fold-back: three consecutive vertices are collinear and reverse direction.
  for (let i = 0; i < n; i += 1) {
    const prev = vertices[(i - 1 + n) % n];
    const curr = vertices[i];
    const next = vertices[(i + 1) % n];
    if (!prev || !curr || !next) continue;
    if (Math.abs(cross(prev, curr, next)) <= ORIENT_EPSILON) {
      const dot =
        (prev[0] - curr[0]) * (next[0] - curr[0]) + (prev[1] - curr[1]) * (next[1] - curr[1]);
      if (dot > POINT_EPSILON * POINT_EPSILON) return true;
    }
  }

  return false;
}

/**
 * Client-side preview validation for a polygon draft (S6-20 AC 2, FR-401 AC 1).
 * Rejects drafts with fewer than 3 vertices, self-intersections, or zero area.
 */
export function validatePolygonVertices(vertices: readonly LonLat[]): PolygonValidationResult {
  if (vertices.length < 3) {
    return { valid: false, issues: ['too-few-vertices'], polygon: undefined };
  }

  const properCrossing = hasProperEdgeCrossing(vertices);
  const area = polygonAreaSqMeters(vertices);
  const zeroArea = area < MIN_AREA_SQ_M;

  if (properCrossing) {
    return {
      valid: false,
      issues: zeroArea ? ['self-intersection', 'zero-area'] : ['self-intersection'],
      polygon: undefined,
    };
  }

  if (zeroArea) {
    return { valid: false, issues: ['zero-area'], polygon: undefined };
  }

  if (hasSelfIntersection(vertices)) {
    return { valid: false, issues: ['self-intersection'], polygon: undefined };
  }

  return {
    valid: true,
    issues: [],
    polygon: toGeoJsonPolygon(vertices),
  };
}
