import type { Participant } from '../../incident-state';
import type {
  MarkerShape,
  ParticipantMarker,
  ParticipantsLayerDescriptor,
} from './layer-descriptors';
import { mapBadges, roleBadges, type RoleCode } from './role-badges';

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
const NO_LEADERS: ReadonlySet<string> = new Set();
const NO_DISTRESS: ReadonlySet<string> = new Set();
const UNKNOWN_STYLE: MarkerStyle = { shape: 'dot', colorToken: '--map-participant-unknown' };

export function markerOf(
  participant: Participant,
  selectedId?: string,
  leaderIds: ReadonlySet<string> = NO_LEADERS,
  inDistressIds: ReadonlySet<string> = NO_DISTRESS,
): ParticipantMarker | undefined {
  const { position } = participant;
  if (!position) return undefined; // listed in the participant list, not drawn (ICD-002 section 4.1)
  const style =
    (participant.commStatus ? MARKER_STYLES[participant.commStatus] : undefined) ?? UNKNOWN_STYLE;
  const inDistress = inDistressIds.has(participant.participationId);
  return {
    id: participant.participationId,
    position: [position.lon, position.lat],
    shape: style.shape,
    colorToken: style.colorToken,
    isSimulated: participant.summary?.isSimulated ?? false,
    isSelected: participant.participationId === selectedId,
    dimmed:
      !inDistress &&
      selectedId !== undefined &&
      participant.participationId !== selectedId &&
      participant.commStatus === 'ok',
    inDistress,
    // The server decides what is low accuracy: its threshold is configurable per incident (FR-512, NFR-402).
    lowAccuracyM: position.lowAccuracy ? position.horizontalAccuracyM : undefined,
    ...badgesOf(participant, leaderIds),
  };
}

function badgesOf(participant: Participant, leaderIds: ReadonlySet<string>) {
  const roles = roleBadges({
    qualifications: participant.summary?.qualifications,
    isTeamLeader: leaderIds.has(participant.participationId),
    isIncidentCommander: participant.summary?.appointments?.includes('incident-commander') === true,
  });
  const { shown, more } = mapBadges(roles);
  return { badges: shown, badgesMore: more };
}

const sameBadges = (a: readonly RoleCode[], b: readonly RoleCode[]) =>
  a.length === b.length && a.every((role, index) => role === b[index]);

const sameMarker = (a: ParticipantMarker, b: ParticipantMarker) =>
  a.id === b.id &&
  a.position[0] === b.position[0] &&
  a.position[1] === b.position[1] &&
  a.shape === b.shape &&
  a.colorToken === b.colorToken &&
  a.isSimulated === b.isSimulated &&
  a.isSelected === b.isSelected &&
  a.dimmed === b.dimmed &&
  a.inDistress === b.inDistress &&
  a.lowAccuracyM === b.lowAccuracyM &&
  a.badgesMore === b.badgesMore &&
  sameBadges(a.badges, b.badges);

/**
 * Builds the participants layer from the incident state. A participant that did not change keeps its
 * marker object, and the whole descriptor is reused when nothing changed, so a renderer can update
 * incrementally (conventions §8 rule 2).
 */
export function createParticipantsLayerBuilder() {
  let lastIds: readonly string[] | undefined;
  let lastParticipants: Readonly<Record<string, Participant>> | undefined;
  let lastSelected: string | undefined;
  let lastLeaders: ReadonlySet<string> | undefined;
  let lastDistress: ReadonlySet<string> | undefined;
  let last: ParticipantsLayerDescriptor = { kind: 'participants', id: 'participants', markers: [] };
  const previous = new Map<string, ParticipantMarker>();

  return (
    participantIds: readonly string[],
    participants: Readonly<Record<string, Participant>>,
    selectedId?: string,
    leaderIds: ReadonlySet<string> = NO_LEADERS,
    inDistressIds: ReadonlySet<string> = NO_DISTRESS,
  ): ParticipantsLayerDescriptor => {
    if (
      participantIds === lastIds &&
      participants === lastParticipants &&
      selectedId === lastSelected &&
      leaderIds === lastLeaders &&
      inDistressIds === lastDistress
    ) {
      return last;
    }
    lastIds = participantIds;
    lastParticipants = participants;
    lastSelected = selectedId;
    lastLeaders = leaderIds;
    lastDistress = inDistressIds;
    const markers: ParticipantMarker[] = [];
    let changed = false;
    for (const id of participantIds) {
      const participant = participants[id];
      const fresh = participant
        ? markerOf(participant, selectedId, leaderIds, inDistressIds)
        : undefined;
      if (!fresh) continue;
      const before = previous.get(id);
      const marker = before && sameMarker(before, fresh) ? before : fresh;
      if (marker !== before) changed = true;
      previous.set(id, marker);
      markers.push(marker);
    }
    const present = new Set(markers.map((m) => m.id));
    for (const id of [...previous.keys()]) {
      if (!present.has(id)) {
        previous.delete(id);
        changed = true;
      }
    }
    if (!changed && markers.length === last.markers.length) return last;
    last = { kind: 'participants', id: 'participants', markers };
    return last;
  };
}
