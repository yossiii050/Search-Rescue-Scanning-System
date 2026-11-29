import type { GeoJsonGeometry, IncidentTask, Position, TaskSweepWidthLimits } from '@sar/contracts';
import type { TFunction } from 'i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import type { GeoJsonPolygon, LonLat } from '../../../shared/lib/polygon-geometry';
import { describeCommandError } from '../../commands';

export const DEFAULT_SWEEP_WIDTH_LIMITS: TaskSweepWidthLimits = {
  minM: 2,
  maxM: 200,
};

export const TASK_TYPE_AREA_SCAN = 'area-scan';

/** Validates a task name (ICD-004 §1.16: 1..100 characters after trimming). */
export function isValidTaskName(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed.length >= 1 && trimmed.length <= 100;
}

export type SweepWidthParseResult =
  | { readonly ok: true; readonly value: number | undefined }
  | { readonly ok: false };

/**
 * Parses an optional sweep width input (metres) against catalog limits (FR-401 AC 2).
 * Empty string means "omit and let the server apply the incident default".
 */
export function parseOptionalSweepWidth(
  raw: string,
  limits: TaskSweepWidthLimits,
): SweepWidthParseResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: true, value: undefined };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < limits.minM || parsed > limits.maxM) {
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

/** Tasks cannot be edited once closed or suspended (FR-410, FR-412). */
export function isTaskEditable(task: IncidentTask): boolean {
  return task.state !== 'closed' && task.state !== 'suspended';
}

function isLonLat(value: unknown): value is LonLat {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

/** Extracts a GeoJsonPolygon from an IncidentTask's geometry, or undefined if absent/non-polygon. */
export function polygonFromTaskGeometry(
  geometry: IncidentTask['geometry'],
): GeoJsonPolygon | undefined {
  if (!geometry || geometry.type !== 'Polygon' || !Array.isArray(geometry.coordinates)) {
    return undefined;
  }
  const exterior = geometry.coordinates[0];
  if (!Array.isArray(exterior) || exterior.length < 4) return undefined;
  const ring: LonLat[] = [];
  for (const pt of exterior) {
    if (!isLonLat(pt)) return undefined;
    ring.push([pt[0], pt[1]]);
  }
  return { type: 'Polygon', coordinates: [ring] };
}

type ContractLinearRing = [Position, Position, Position, Position, ...Position[]];

/** Converts a GeoJsonPolygon into the strict contract GeoJsonGeometry Polygon tuple. */
export function toContractPolygonGeometry(polygon: GeoJsonPolygon): GeoJsonGeometry | undefined {
  const rings: ContractLinearRing[] = [];
  for (const ring of polygon.coordinates) {
    if (ring.length < 4) return undefined;
    const positions: Position[] = ring.map(([lon, lat]) => [lon, lat]);
    const [p0, p1, p2, p3, ...rest] = positions;
    if (!p0 || !p1 || !p2 || !p3) return undefined;
    rings.push([p0, p1, p2, p3, ...rest]);
  }
  const [first, ...others] = rings;
  if (!first) return undefined;
  return { type: 'Polygon', coordinates: [first, ...others] };
}

/** Counts distinct vertices in a GeoJsonPolygon's exterior ring. */
export function polygonVertexCount(polygon: GeoJsonPolygon): number {
  const ring = polygon.coordinates[0];
  if (!ring || ring.length === 0) return 0;
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first && last && first[0] === last[0] && first[1] === last[1]
    ? ring.length - 1
    : ring.length;
}

export interface TaskCommandError {
  readonly message: string;
  readonly isConflict: boolean;
}

/**
 * Translates task command errors (FR-401 AC 2, FR-709), enriching `task.geometry-invalid`
 * with the translated `data.detail` code (`self-intersection`, `zero-area`, `wrong-type`).
 */
export function formatTaskCommandError(
  error: unknown,
  t: TFunction,
  language: string,
): TaskCommandError {
  const info = describeCommandError(error, t, language);
  if (info.reasonCode === 'task.geometry-invalid' && typeof info.data?.detail === 'string') {
    const detailText = codeLabel(t, 'detail', info.data.detail);
    return {
      message: `${info.message}: ${detailText}`,
      isConflict: false,
    };
  }
  return {
    message: info.message,
    isConflict: info.isConflict,
  };
}
