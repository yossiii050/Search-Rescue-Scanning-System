import type { Participant } from '../../incident-state';
import type {
  MarkerShape,
  ParticipantMarker,
  ParticipantsLayerDescriptor,
} from './layer-descriptors';

interface MarkerStyle {
  shape: MarkerShape;
  colorToken: string;
}

/**
 * How each communication status looks (FR-703 AC 3): a filled dot, a hollow ring, and a ring with a
 * cross are three different shapes, and each has its own color. `probably-battery-depleted` is a
 * kind of lost contact for the eye (FR-511). A code this client does not know is shown as a muted
 * dot, never hidden (ADR-0017: open catalogs).
 */
export const MARKER_STYLES: Readonly<Record<string, MarkerStyle>> = {
  ok: { shape: 'dot', colorToken: '--map-participant-ok' },
  'no-comms': { shape: 'ring', colorToken: '--map-participant-no-comms' },
  'lost-contact': { shape: 'cross', colorToken: '--map-participant-lost-contact' },
  'probably-battery-depleted': { shape: 'cross', colorToken: '--map-participant-lost-contact' },
};
const UNKNOWN_STYLE: MarkerStyle = { shape: 'dot', colorToken: '--map-participant-unknown' };

/** Accuracy worse than this is drawn as an accuracy circle (NFR-402 default low-accuracy threshold, FR-512). */
export const LOW_ACCURACY_THRESHOLD_M = 20;

export function markerOf(participant: Participant): ParticipantMarker | undefined {
  const { position } = participant;
  if (!position) return undefined; // listed in the participant list, not drawn (ICD-002 section 4.1)
  const style =
    (participant.commStatus ? MARKER_STYLES[participant.commStatus] : undefined) ?? UNKNOWN_STYLE;
  return {
    id: participant.participationId,
    position: [position.lon, position.lat],
    shape: style.shape,
    colorToken: style.colorToken,
    isSimulated: participant.summary?.isSimulated ?? false,
    lowAccuracyM:
      position.lowAccuracy || position.horizontalAccuracyM > LOW_ACCURACY_THRESHOLD_M
        ? position.horizontalAccuracyM
        : undefined,
  };
}

const sameMarker = (a: ParticipantMarker, b: ParticipantMarker) =>
  a.id === b.id &&
  a.position[0] === b.position[0] &&
  a.position[1] === b.position[1] &&
  a.shape === b.shape &&
  a.colorToken === b.colorToken &&
  a.isSimulated === b.isSimulated &&
  a.lowAccuracyM === b.lowAccuracyM;

/**
 * Builds the participants layer from the incident state. A participant that did not change keeps its
 * marker object, and the whole descriptor is reused when nothing changed, so a renderer can update
 * incrementally (conventions §8 rule 2).
 */
export function createParticipantsLayerBuilder() {
  let lastIds: readonly string[] | undefined;
  let lastParticipants: Readonly<Record<string, Participant>> | undefined;
  let last: ParticipantsLayerDescriptor = { kind: 'participants', id: 'participants', markers: [] };
  const previous = new Map<string, ParticipantMarker>();

  return (
    participantIds: readonly string[],
    participants: Readonly<Record<string, Participant>>,
  ): ParticipantsLayerDescriptor => {
    if (participantIds === lastIds && participants === lastParticipants) return last;
    lastIds = participantIds;
    lastParticipants = participants;
    const markers: ParticipantMarker[] = [];
    let changed = false;
    for (const id of participantIds) {
      const participant = participants[id];
      const fresh = participant ? markerOf(participant) : undefined;
      if (!fresh) continue;
      const before = previous.get(id);
      const marker = before && sameMarker(before, fresh) ? before : fresh;
      if (marker !== before) changed = true;
      previous.set(id, marker);
      markers.push(marker);
    }
    for (const id of [...previous.keys()]) {
      if (!markers.some((m) => m.id === id)) {
        previous.delete(id);
        changed = true;
      }
    }
    if (!changed && markers.length === last.markers.length) return last;
    last = { kind: 'participants', id: 'participants', markers };
    return last;
  };
}
