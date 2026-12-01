import type { Participant } from '../../incident-state';
import type { TailSegment, TailsLayerDescriptor } from './layer-descriptors';

/** Movement tails cover the last 2 minutes of received positions, at most 60 points (design §4.5). */
export const TAIL_WINDOW_MS = 120_000;
export const TAIL_MAX_POINTS = 60;
/** The oldest part of a tail stays faintly visible rather than vanishing (design §4.5). */
const MIN_ALPHA = 0.08;

interface TailPoint {
  lon: number;
  lat: number;
  at: number;
}

const EMPTY: TailsLayerDescriptor = { kind: 'tails', id: 'tails', segments: [] };

/**
 * Keeps the recent movement of each participant, from the positions the client already receives.
 * History only grows with new received positions (never beyond the last one, FR-703 AC 2), is bounded
 * in time and count, is dropped with the participant and with the incident, and is memoized: an
 * unchanged input returns the same descriptor (conventions §8 rule 2).
 */
export function createTailsBuilder() {
  let incident: string | undefined;
  const histories = new Map<string, TailPoint[]>();
  let last: TailsLayerDescriptor = EMPTY;

  let lastNow: number | undefined;

  return (
    incidentId: string | undefined,
    ids: readonly string[],
    byId: Readonly<Record<string, Participant>>,
    now: number,
  ): TailsLayerDescriptor => {
    let changed = now !== lastNow;
    lastNow = now;
    if (incidentId !== incident) {
      incident = incidentId;
      histories.clear();
      changed = true;
    }
    for (const id of ids) {
      const position = byId[id]?.position;
      if (!position) continue;
      const at = Date.parse(position.receivedAt);
      if (Number.isNaN(at)) continue;
      const points = histories.get(id) ?? [];
      const newest = points[points.length - 1];
      if (!newest || at > newest.at) {
        points.push({ lon: position.lon, lat: position.lat, at });
        changed = true;
      }
      let drop = 0;
      while (drop < points.length && points[drop]!.at < at - TAIL_WINDOW_MS) drop += 1;
      drop = Math.max(drop, points.length - TAIL_MAX_POINTS);
      // A tail is also dropped by the wall clock, so a participant that stopped reporting fades away.
      while (drop < points.length && points[drop]!.at < now - TAIL_WINDOW_MS) drop += 1;
      if (drop > 0) {
        points.splice(0, drop);
        changed = true;
      }
      histories.set(id, points);
    }
    const present = new Set(ids);
    for (const id of [...histories.keys()]) {
      if (!present.has(id)) {
        histories.delete(id);
        changed = true;
      }
    }
    if (!changed) return last;
    last = { kind: 'tails', id: 'tails', segments: segmentsOf(histories, now) };
    return last;
  };
}

function segmentsOf(
  histories: ReadonlyMap<string, readonly TailPoint[]>,
  now: number,
): TailSegment[] {
  const segments: TailSegment[] = [];
  for (const points of histories.values()) {
    for (let i = 1; i < points.length; i += 1) {
      const from = points[i - 1]!;
      const to = points[i]!;
      const age = (now - to.at) / TAIL_WINDOW_MS;
      segments.push({
        from: [from.lon, from.lat],
        to: [to.lon, to.lat],
        alpha: Math.min(Math.max(1 - age, MIN_ALPHA), 1),
      });
    }
  }
  return segments;
}
