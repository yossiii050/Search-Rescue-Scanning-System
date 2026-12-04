import type { IncidentSummary } from '@sar/contracts';
import {
  parsePointTarget,
  SEARCH_AREA_TARGET,
  selectedParticipantId,
} from '../../shared/ui-state/ui-state';
import type { IncidentState } from '../incident-state';
import type { CameraFocus } from '../map-rendering';

type Bounds = [west: number, south: number, east: number, north: number];

function boundsOf(geometry: IncidentSummary['searchArea']): Bounds | undefined {
  let positions: readonly (readonly number[])[];
  switch (geometry.type) {
    case 'Polygon':
      positions = geometry.coordinates.flat();
      break;
    case 'MultiPolygon':
      positions = geometry.coordinates.flat(2);
      break;
    default:
      return undefined;
  }
  const bounds: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of positions) {
    if (lon === undefined || lat === undefined) continue;
    bounds[0] = Math.min(bounds[0], lon);
    bounds[1] = Math.min(bounds[1], lat);
    bounds[2] = Math.max(bounds[2], lon);
    bounds[3] = Math.max(bounds[3], lat);
  }
  return Number.isFinite(bounds[0]) ? bounds : undefined;
}

/**
 * Turns a camera request of the UI state (a generic target) into what the map needs, from the
 * state at that moment. `undefined` when the target cannot be framed: a participant with no
 * position yet, an unknown target, or no incident.
 */
export function resolveFocus(
  target: string,
  requestId: number,
  state: Pick<IncidentState, 'incident' | 'participants'>,
): CameraFocus | undefined {
  if (target === SEARCH_AREA_TARGET) {
    const { incident } = state;
    if (!incident) return undefined;
    const bounds = boundsOf(incident.searchArea);
    if (bounds) return { requestId, kind: 'bounds', bounds };
    const { lat, lon } = incident.primaryReferencePoint;
    return { requestId, kind: 'point', position: [lon, lat] };
  }
  const point = parsePointTarget(target);
  if (point) {
    return { requestId, kind: 'point', position: [point.lon, point.lat] };
  }
  const participantId = selectedParticipantId(target);
  const position = participantId ? state.participants[participantId]?.position : undefined;
  return position
    ? { requestId, kind: 'point', position: [position.lon, position.lat] }
    : undefined;
}
