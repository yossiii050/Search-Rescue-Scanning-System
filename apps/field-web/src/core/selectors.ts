import type { LonLat } from './gateway/field-gateway';
import { bearingDeg, distanceM } from './geo';
import type { CollectionSnapshot, ParticipationSnapshot, TeamAlertCopy } from './types';

/**
 * Live scanning time of a collection snapshot at `now` (pass `core.now()`, so the developer clock applies):
 * `scanningMs` plus the running interval since `scanningSince`.
 */
export function liveScanningMs(
  collection: Pick<CollectionSnapshot, 'scanningMs' | 'scanningSince'>,
  now: number,
): number {
  if (collection.scanningSince === null) return collection.scanningMs;
  return collection.scanningMs + Math.max(0, now - Date.parse(collection.scanningSince));
}

/**
 * The caller leads their team in the current participation (S9-12, OQ-178): participating, field data available
 * (no purge, no disconnect), and `view.team.isLeader`. This is data about the caller's own participation from the
 * server, not a role name (ADR-0013); it gates the read-only Team Leader screens only, never a command.
 */
export function isTeamLeader(participation: ParticipationSnapshot): boolean {
  return (
    participation.phase === 'participating' &&
    participation.view.fieldDataAvailable &&
    participation.view.team?.isLeader === true
  );
}

/** Distance (meters) and initial bearing (degrees clockwise from true north) from the user to an alert. */
export interface TeamAlertPlace {
  readonly distanceM: number;
  readonly bearingDeg: number;
}

/**
 * Where an alert copy is from the user: pass `useMapData().ownPosition`. Null when the copy or the user has no
 * position (show no distance then).
 */
export function teamAlertPlace(
  copy: Pick<TeamAlertCopy, 'position'>,
  ownPosition: { readonly lonLat: LonLat } | null,
): TeamAlertPlace | null {
  if (!copy.position || !ownPosition) return null;
  return {
    distanceM: distanceM(ownPosition.lonLat, copy.position.lonLat),
    bearingDeg: bearingDeg(ownPosition.lonLat, copy.position.lonLat),
  };
}

/** Time since the alert was raised at `now` (pass `core.now()`, never `Date.now()`), milliseconds, never negative. */
export function teamAlertAgeMs(copy: Pick<TeamAlertCopy, 'raisedAt'>, now: number): number {
  return Math.max(0, now - Date.parse(copy.raisedAt));
}

export const COMPASS_POINTS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const;
export type CompassPoint = (typeof COMPASS_POINTS)[number];

/** The nearest of the 8 compass points of a bearing (the `field-ui:team.direction.<point>` keys). */
export function compassPoint(bearing: number): CompassPoint {
  const normalized = ((bearing % 360) + 360) % 360;
  return COMPASS_POINTS[Math.round(normalized / 45) % 8]!;
}
