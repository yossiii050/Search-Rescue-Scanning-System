import type { ParticipantTrack, TrackPoint } from '@sar/contracts';
import type {
  MarkerShape,
  ParticipantRawTrackDescriptor,
  RawTrackDashStyle,
  RawTrackPointDescriptor,
  RawTrackSegmentDescriptor,
  RawTracksLayerDescriptor,
} from './layer-descriptors';

interface PointStyle {
  shape: MarkerShape;
  colorToken: string;
}

interface SegmentStyle {
  dashStyle: RawTrackDashStyle;
  colorToken: string;
}

const EXCLUDED_STATUSES = new Set(['excluded-accuracy', 'excluded-jump', 'outside-window']);

/** Map an open-catalog `TrackPoint.status` to a distinct shape and color token (never color alone, NFR-904). */
function pointStyleOf(status: string): PointStyle {
  switch (status) {
    case 'used':
      return { shape: 'dot', colorToken: '--map-track-used' };
    case 'low-accuracy':
      return { shape: 'ring', colorToken: '--map-track-low-accuracy' };
    case 'excluded-accuracy':
      return { shape: 'cross', colorToken: '--map-track-excluded-accuracy' };
    case 'excluded-jump':
      return { shape: 'diamond', colorToken: '--map-track-excluded-jump' };
    case 'outside-window':
      return { shape: 'square', colorToken: '--map-track-outside-window' };
    default:
      // Open catalog (ICD-002 §4.2): unknown future statuses still render distinctly without crashing.
      return { shape: 'triangle', colorToken: '--map-track-other' };
  }
}

/** Map an open-catalog `TrackPoint.segmentFromPrevious` to a distinct dash pattern and color token. */
function segmentStyleOf(kind: string): SegmentStyle {
  switch (kind) {
    case 'coverage':
      return { dashStyle: 'solid', colorToken: '--map-track-segment-coverage' };
    case 'gap':
      return { dashStyle: 'long-dash', colorToken: '--map-track-segment-gap' };
    case 'over-foot-speed':
      return { dashStyle: 'short-dash', colorToken: '--map-track-segment-over-foot-speed' };
    default:
      return { dashStyle: 'dot-dash', colorToken: '--map-track-other' };
  }
}

function buildParticipantRawTrack(track: ParticipantTrack): ParticipantRawTrackDescriptor {
  const points: RawTrackPointDescriptor[] = [];
  const segments: RawTrackSegmentDescriptor[] = [];
  let prevKept: TrackPoint | undefined;

  for (const point of track.points) {
    const style = pointStyleOf(point.status);
    const position: readonly [number, number] = [point.lon, point.lat];
    points.push({
      position,
      shape: style.shape,
      colorToken: style.colorToken,
      status: point.status,
    });

    if (point.segmentFromPrevious !== undefined && prevKept !== undefined) {
      const segStyle = segmentStyleOf(point.segmentFromPrevious);
      segments.push({
        from: [prevKept.lon, prevKept.lat],
        to: position,
        dashStyle: segStyle.dashStyle,
        colorToken: segStyle.colorToken,
        kind: point.segmentFromPrevious,
      });
    }

    // Track the previous kept point for segmentFromPrevious (ICD-002 §4.2, ADR-0018 rule 4).
    if (!EXCLUDED_STATUSES.has(point.status) || point.segmentFromPrevious !== undefined) {
      prevKept = point;
    }
  }

  return {
    participationId: track.participationId,
    points,
    segments,
  };
}

/**
 * Memoized builder for `RawTracksLayerDescriptor`. Caches each participant's descriptor by its
 * `ParticipantTrack` reference so refreshing one searcher preserves object identity for every other
 * searcher (NFR-106).
 */
export function createRawTracksLayerBuilder() {
  const cache = new Map<
    string,
    { track: ParticipantTrack; descriptor: ParticipantRawTrackDescriptor }
  >();
  let lastIds: readonly string[] | undefined;
  let lastById: Readonly<Record<string, ParticipantTrack>> | undefined;
  let lastLayer: RawTracksLayerDescriptor | undefined;

  return (
    ids: readonly string[],
    byId: Readonly<Record<string, ParticipantTrack>>,
  ): RawTracksLayerDescriptor => {
    if (lastLayer && lastIds === ids && lastById === byId) return lastLayer;

    const tracks: ParticipantRawTrackDescriptor[] = [];
    const seen = new Set<string>();
    let changed = !lastLayer || lastLayer.tracks.length !== ids.length;

    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i]!;
      const track = byId[id];
      if (!track) continue;
      seen.add(id);
      const cached = cache.get(id);
      let descriptor: ParticipantRawTrackDescriptor;
      if (cached && cached.track === track) {
        descriptor = cached.descriptor;
      } else {
        descriptor = buildParticipantRawTrack(track);
        cache.set(id, { track, descriptor });
        changed = true;
      }
      if (!changed && lastLayer?.tracks[tracks.length] !== descriptor) {
        changed = true;
      }
      tracks.push(descriptor);
    }

    for (const cachedId of cache.keys()) {
      if (!seen.has(cachedId)) cache.delete(cachedId);
    }

    lastIds = ids;
    lastById = byId;
    if (!changed && lastLayer) return lastLayer;
    lastLayer = { kind: 'raw-tracks', id: 'raw-tracks', tracks };
    return lastLayer;
  };
}
