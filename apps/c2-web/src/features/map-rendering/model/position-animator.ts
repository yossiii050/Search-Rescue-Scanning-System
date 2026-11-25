import type { ParticipantMarker } from '../../map-layers';

/** Time to glide from one received position to the next: the gateway batch window (ICD-002 section 5.1). */
export const ANIMATION_MS = 500;

type LonLat = readonly [lon: number, lat: number];

interface Track {
  from: LonLat;
  to: LonLat;
  start: number;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function at(track: Track, now: number, durationMs: number): LonLat {
  // t never exceeds 1: a marker can reach its last received position and stop there, never go past
  // it (FR-703 AC 2). There is no extrapolation from speed or heading.
  const t = clamp01((now - track.start) / durationMs);
  if (t >= 1) return track.to;
  return [
    track.from[0] + (track.to[0] - track.from[0]) * t,
    track.from[1] + (track.to[1] - track.from[1]) * t,
  ];
}

export interface PositionAnimator {
  /** Register the latest received positions. A new participant appears at once; a moved one starts gliding from where it is drawn now. */
  update(markers: readonly ParticipantMarker[], now: number): void;
  /** Where every marker is drawn at `now`, and whether any still moves. */
  positionsAt(now: number): { positions: ReadonlyMap<string, LonLat>; animating: boolean };
}

/** Pure animation state: the caller owns the time (an injected clock) and the render loop. */
export function createPositionAnimator(durationMs = ANIMATION_MS): PositionAnimator {
  const tracks = new Map<string, Track>();
  return {
    update(markers, now) {
      const present = new Set<string>();
      for (const marker of markers) {
        present.add(marker.id);
        const track = tracks.get(marker.id);
        if (!track) {
          tracks.set(marker.id, { from: marker.position, to: marker.position, start: now });
        } else if (track.to[0] !== marker.position[0] || track.to[1] !== marker.position[1]) {
          // Start from the drawn position, so a new update in mid-glide never makes the marker jump.
          tracks.set(marker.id, {
            from: at(track, now, durationMs),
            to: marker.position,
            start: now,
          });
        }
      }
      for (const id of [...tracks.keys()]) if (!present.has(id)) tracks.delete(id);
    },
    positionsAt(now) {
      const positions = new Map<string, LonLat>();
      let animating = false;
      for (const [id, track] of tracks) {
        positions.set(id, at(track, now, durationMs));
        if (
          now - track.start < durationMs &&
          (track.from[0] !== track.to[0] || track.from[1] !== track.to[1])
        ) {
          animating = true;
        }
      }
      return { positions, animating };
    },
  };
}
