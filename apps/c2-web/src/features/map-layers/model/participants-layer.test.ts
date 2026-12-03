import type { ParticipantPosition } from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import { P1, P2, P3, position, summary } from '../../../test/fixture-builders';
import type { Participant } from '../../incident-state';
import { MARKER_STYLES, createParticipantsLayerBuilder, markerOf } from './participants-layer';

const participant = (
  id: string,
  extra: Partial<Participant> & { pos?: ParticipantPosition } = {},
): Participant => {
  const { pos, ...rest } = extra;
  return { participationId: id, ...(pos ? { position: pos } : {}), ...rest };
};

describe('markerOf', () => {
  test('a participant without a position is not drawn (ICD-002 section 4.1)', () => {
    expect(
      markerOf(participant(P1, { commStatus: 'ok', summary: summary(P1, 'A') })),
    ).toBeUndefined();
  });

  test('the marker sits at the latest received position as [lon, lat]', () => {
    const marker = markerOf(participant(P1, { pos: position(P1, 31.2, 34.9), commStatus: 'ok' }));
    expect(marker?.position).toEqual([34.9, 31.2]);
    expect(marker?.id).toBe(P1);
  });

  test('No comms and Lost contact look different from OK and from each other (FR-703 AC 3, NFR-904)', () => {
    const look = (commStatus: string) => {
      const marker = markerOf(participant(P1, { pos: position(P1, 31), commStatus }));
      return `${marker?.shape}/${marker?.colorToken}`;
    };
    const ok = look('ok');
    const noComms = look('no-comms');
    const lost = look('lost-contact');
    expect(new Set([ok, noComms, lost]).size).toBe(3);
    // The shape differs too, so the meaning does not depend on color alone.
    const shapes = ['ok', 'no-comms', 'lost-contact'].map((s) => MARKER_STYLES[s]?.shape);
    expect(new Set(shapes).size).toBe(3);
  });

  test('probably battery depleted is shown like lost contact', () => {
    expect(
      markerOf(participant(P1, { pos: position(P1, 31), commStatus: 'probably-battery-depleted' })),
    ).toMatchObject({ shape: 'cross', colorToken: '--map-participant-lost-contact' });
  });

  test('a status code this client does not know, or none yet, is drawn as a muted dot, not hidden', () => {
    expect(
      markerOf(participant(P1, { pos: position(P1, 31), commStatus: 'something-new' })),
    ).toMatchObject({
      shape: 'dot',
      colorToken: '--map-participant-unknown',
    });
    expect(markerOf(participant(P1, { pos: position(P1, 31) }))?.colorToken).toBe(
      '--map-participant-unknown',
    );
  });

  test('simulated participants are marked (FR-308 AC 3)', () => {
    const simulated = markerOf(
      participant(P1, { pos: position(P1, 31), summary: summary(P1, 'A') }),
    );
    expect(simulated?.isSimulated).toBe(true);
    const real = markerOf(
      participant(P1, {
        pos: position(P1, 31),
        summary: { ...summary(P1, 'A'), isSimulated: false },
      }),
    );
    expect(real?.isSimulated).toBe(false);
  });

  test('low accuracy is indicated with the reported accuracy exactly when the server says so (FR-512, ICD-002 section 5.1)', () => {
    const flagged = markerOf(
      participant(P1, { pos: { ...position(P1, 31), horizontalAccuracyM: 12, lowAccuracy: true } }),
    );
    expect(flagged?.lowAccuracyM).toBe(12);
    // The threshold is configurable per incident: the client does not apply its own.
    const strict = markerOf(
      participant(P1, {
        pos: { ...position(P1, 31), horizontalAccuracyM: 45, lowAccuracy: false },
      }),
    );
    expect(strict?.lowAccuracyM).toBeUndefined();
  });

  test('incident commander double-star badge is set only for appointments containing incident-commander (S7-26 AC 3)', () => {
    const ic = markerOf(
      participant(P1, {
        pos: position(P1, 31),
        summary: { ...summary(P1, 'IC'), appointments: ['incident-commander'] },
      }),
    );
    expect(ic?.badges).toContain('commander');
    const regular = markerOf(
      participant(P2, {
        pos: position(P2, 31),
        summary: { ...summary(P2, 'Regular'), appointments: [] },
      }),
    );
    expect(regular?.badges).not.toContain('commander');
  });
});

describe('selection in the markers', () => {
  test('only the selected participant is marked selected', () => {
    const p1 = participant(P1, { pos: position(P1, 31.1), commStatus: 'ok' });
    expect(markerOf(p1, P1)?.isSelected).toBe(true);
    expect(markerOf(p1, P2)?.isSelected).toBe(false);
    expect(markerOf(p1)?.isSelected).toBe(false);
  });

  test('selecting someone changes that marker and the one that was selected, and no other', () => {
    const build = createParticipantsLayerBuilder();
    const byId = {
      [P1]: participant(P1, { pos: position(P1, 31.1), commStatus: 'ok' }),
      [P2]: participant(P2, { pos: position(P2, 31.2), commStatus: 'no-comms' }),
      [P3]: participant(P3, { pos: position(P3, 31.3), commStatus: 'lost-contact' }),
    };
    const ids = [P1, P2, P3];
    // Markers in trouble are never dimmed, so they keep their identity when the selection changes.
    const none = build(ids, byId);
    const first = build(ids, byId, P1);
    expect(first.markers.map((m) => m.isSelected)).toEqual([true, false, false]);
    expect(first.markers[1]).toBe(none.markers[1]);
    expect(first.markers[2]).toBe(none.markers[2]);
    const second = build(ids, byId, P2);
    expect(second.markers.map((m) => m.isSelected)).toEqual([false, true, false]);
    expect(second.markers[2]).toBe(first.markers[2]);
    expect(build(ids, byId, P2)).toBe(second);
  });
});

describe('createParticipantsLayerBuilder', () => {
  const state = () => {
    const p1 = participant(P1, { pos: position(P1, 31.1), commStatus: 'ok' });
    const p2 = participant(P2, { commStatus: 'ok' }); // no position
    const p3 = participant(P3, { pos: position(P3, 31.3), commStatus: 'no-comms' });
    return { ids: [P1, P2, P3], byId: { [P1]: p1, [P2]: p2, [P3]: p3 } };
  };

  test('draws only the participants that have a position, in list order', () => {
    const build = createParticipantsLayerBuilder();
    const { ids, byId } = state();
    const layer = build(ids, byId);
    expect(layer).toMatchObject({ kind: 'participants', id: 'participants' });
    expect(layer.markers.map((m) => m.id)).toEqual([P1, P3]);
  });

  test('the same state gives the same descriptor object', () => {
    const build = createParticipantsLayerBuilder();
    const { ids, byId } = state();
    expect(build(ids, byId)).toBe(build(ids, byId));
  });

  test('an unchanged participant keeps its marker when another one moves', () => {
    const build = createParticipantsLayerBuilder();
    const { ids, byId } = state();
    const before = build(ids, byId);
    const moved = {
      ...byId,
      [P3]: participant(P3, { pos: position(P3, 31.35), commStatus: 'no-comms' }),
    };
    const after = build(ids, moved);
    expect(after).not.toBe(before);
    expect(after.markers[0]).toBe(before.markers[0]);
    expect(after.markers[1]).not.toBe(before.markers[1]);
    expect(after.markers[1]?.position[1]).toBe(31.35);
  });

  test('a new object with equal content does not change the descriptor', () => {
    const build = createParticipantsLayerBuilder();
    const { ids, byId } = state();
    const before = build(ids, byId);
    const copy = { ...byId, [P1]: { ...byId[P1], participationId: P1 } as Participant };
    expect(build(ids, copy)).toBe(before);
  });

  test('a position arriving later adds the participant, a vanished one is dropped', () => {
    const build = createParticipantsLayerBuilder();
    const { ids, byId } = state();
    build(ids, byId);
    const withP2 = {
      ...byId,
      [P2]: participant(P2, { pos: position(P2, 31.2), commStatus: 'ok' }),
    };
    expect(build(ids, withP2).markers.map((m) => m.id)).toEqual([P1, P2, P3]);
    expect(build([P1], { [P1]: byId[P1] as Participant }).markers.map((m) => m.id)).toEqual([P1]);
  });
});

describe('role badges on the markers (S6U-07)', () => {
  const withRoles = (qualifications: string[]) =>
    participant(P1, {
      pos: position(P1, 31),
      commStatus: 'ok',
      summary: { ...summary(P1, 'A'), qualifications },
    });

  test('the marker carries at most two badges in order, and counts the rest', () => {
    const leaders = new Set([P1]);
    const marker = markerOf(withRoles(['firearm-licence', 'medical']), undefined, leaders);
    expect(marker?.badges).toEqual(['leader', 'medic']);
    expect(marker?.badgesMore).toBe(1);
  });

  test('without roles: no badges; an unknown qualification is ignored', () => {
    expect(markerOf(withRoles([]))).toMatchObject({ badges: [], badgesMore: 0 });
    expect(markerOf(withRoles(['climbing']))).toMatchObject({ badges: [], badgesMore: 0 });
  });

  test('badge data stays engine-neutral: plain role codes and a count (conventions §5 rule 2)', () => {
    const marker = markerOf(withRoles(['medical']));
    expect(JSON.parse(JSON.stringify(marker))).toEqual(marker);
    expect(marker?.badges.every((role) => typeof role === 'string')).toBe(true);
  });

  test('an unchanged participant keeps the same marker object; a new role makes a new one (§8 rule 2)', () => {
    const build = createParticipantsLayerBuilder();
    const first = participant(P1, {
      pos: position(P1, 31),
      commStatus: 'ok',
      summary: { ...summary(P1, 'A'), qualifications: ['medical'] },
    });
    const byId = { [P1]: first };
    const a = build([P1], byId, undefined, new Set());
    const same = build([P1], { [P1]: { ...first } }, undefined, new Set());
    expect(same.markers[0]).toBe(a.markers[0]);
    const promoted = build([P1], { [P1]: { ...first } }, undefined, new Set([P1]));
    expect(promoted.markers[0]).not.toBe(a.markers[0]);
    expect(promoted.markers[0]?.badges).toEqual(['leader', 'medic']);
  });
});

const P4 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a04';

describe('dimming while someone is selected (S6U-08, design §4.4)', () => {
  const states = (selected: string | undefined) => {
    const byId = {
      [P1]: participant(P1, { pos: position(P1, 31.1), commStatus: 'ok' }),
      [P2]: participant(P2, { pos: position(P2, 31.2), commStatus: 'ok' }),
      [P3]: participant(P3, { pos: position(P3, 31.3), commStatus: 'no-comms' }),
      [P4]: participant(P4, { pos: position(P4, 31.4), commStatus: 'lost-contact' }),
    };
    return createParticipantsLayerBuilder()([P1, P2, P3, P4], byId, selected).markers;
  };

  test('nothing is dimmed without a selection', () => {
    expect(states(undefined).map((m) => m.dimmed)).toEqual([false, false, false, false]);
  });

  test('others with normal communication are dimmed; the selected one, No comms and Lost contact are not', () => {
    expect(states(P1).map((m) => m.dimmed)).toEqual([false, true, false, false]);
  });

  test('a selected participant in No comms still dims the others, and is itself not dimmed', () => {
    expect(states(P3).map((m) => m.dimmed)).toEqual([true, true, false, false]);
  });
});
