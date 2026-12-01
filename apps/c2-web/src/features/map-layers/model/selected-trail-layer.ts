import type { ParticipantTrack } from '@sar/contracts';
import type { SelectedTrailLayerDescriptor } from './layer-descriptors';

/** Reports the glowing line is made of: what the track marks as used or low-accuracy (FR-611, design §4.4). */
const DRAWN_STATUSES = new Set(['used', 'low-accuracy']);

/**
 * The selected participant's glowing track: used and low-accuracy reports in time order, ending at the
 * latest known position of the participant (never beyond it, FR-703 AC 2). Excluded and
 * outside-window reports are not part of it; they stay in the raw-track view (FR-611). Fewer than two
 * points make no line.
 */
export function selectedTrailOf(
  participationId: string,
  track: ParticipantTrack | undefined,
  latest: readonly [lon: number, lat: number] | undefined,
): SelectedTrailLayerDescriptor | undefined {
  const path: (readonly [number, number])[] = [];
  for (const point of track?.points ?? []) {
    if (DRAWN_STATUSES.has(point.status)) path.push([point.lon, point.lat]);
  }
  const last = path[path.length - 1];
  if (latest && (!last || last[0] !== latest[0] || last[1] !== latest[1])) {
    path.push([latest[0], latest[1]]);
  }
  if (path.length < 2) return undefined;
  return { kind: 'selected-trail', id: 'selected-trail', participationId, path };
}

/**
 * Keeps the descriptor object while its data does not change, so the renderer does not restart the
 * draw-in animation on every refresh (conventions §8 rule 2).
 */
export function createSelectedTrailBuilder() {
  let last: SelectedTrailLayerDescriptor | undefined;
  return (
    participationId: string | undefined,
    track: ParticipantTrack | undefined,
    latest: readonly [number, number] | undefined,
  ): SelectedTrailLayerDescriptor | undefined => {
    const next = participationId ? selectedTrailOf(participationId, track, latest) : undefined;
    if (
      next &&
      last &&
      next.participationId === last.participationId &&
      next.path.length === last.path.length &&
      next.path.every((p, i) => p[0] === last?.path[i]?.[0] && p[1] === last?.path[i]?.[1])
    ) {
      return last;
    }
    last = next;
    return next;
  };
}
