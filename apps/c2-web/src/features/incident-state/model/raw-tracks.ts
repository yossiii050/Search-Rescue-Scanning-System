import type { ParticipantTrack, TrackPoint } from '@sar/contracts';

function samePoint(a: TrackPoint, b: TrackPoint): boolean {
  return (
    a.lat === b.lat &&
    a.lon === b.lon &&
    a.deviceTime === b.deviceTime &&
    a.horizontalAccuracyM === b.horizontalAccuracyM &&
    a.status === b.status &&
    a.segmentFromPrevious === b.segmentFromPrevious
  );
}

function sameTrack(a: ParticipantTrack | undefined, b: ParticipantTrack): boolean {
  if (!a || a.participationId !== b.participationId || a.points.length !== b.points.length) {
    return false;
  }
  for (let i = 0; i < a.points.length; i += 1) {
    if (!samePoint(a.points[i]!, b.points[i]!)) return false;
  }
  return true;
}

/**
 * Merges a `GET /v1/c2/incidents/{id}/tracks` response into the stored per-participation tracks
 * (ICD-002 v0.3 §4.2):
 * - Full load (`fromTime === undefined`): replaces the track set, reusing previous object identities
 *   for unchanged participations (NFR-106).
 * - Incremental refresh (`fromTime !== undefined`): replaces stored points with `deviceTime >= fromTime`
 *   for each returned participation and keeps untouched participations by reference.
 */
export function mergeRawTracks(
  current: Readonly<Record<string, ParticipantTrack>>,
  incoming: readonly ParticipantTrack[],
  fromTime: string | undefined,
): { tracksById: Readonly<Record<string, ParticipantTrack>>; trackIds: readonly string[] } {
  if (fromTime === undefined) {
    const next: Record<string, ParticipantTrack> = {};
    const ids: string[] = [];
    for (const track of incoming) {
      const prev = current[track.participationId];
      next[track.participationId] = sameTrack(prev, track) ? prev! : track;
      ids.push(track.participationId);
    }
    return { tracksById: next, trackIds: ids };
  }

  const cutoffMs = Date.parse(fromTime);
  const next: Record<string, ParticipantTrack> = { ...current };
  for (const track of incoming) {
    const prev = current[track.participationId];
    const kept = prev
      ? prev.points.filter((point) => {
          const ms = Date.parse(point.deviceTime);
          return Number.isNaN(ms) || Number.isNaN(cutoffMs) ? false : ms < cutoffMs;
        })
      : [];
    const mergedPoints = [...kept, ...track.points].sort(
      (a, b) => Date.parse(a.deviceTime) - Date.parse(b.deviceTime),
    );
    const candidate: ParticipantTrack = {
      participationId: track.participationId,
      points: mergedPoints,
    };
    next[track.participationId] = sameTrack(prev, candidate) ? prev! : candidate;
  }
  return { tracksById: next, trackIds: Object.keys(next) };
}
