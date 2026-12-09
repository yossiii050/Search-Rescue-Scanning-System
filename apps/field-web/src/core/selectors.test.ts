// @vitest-environment node
// S9-12a selectors: the Team Leader gate (OQ-178, ADR-0013: data, not a role name), the place of an alert copy,
// and its age on the core clock.
import { describe, expect, test } from 'vitest';
import { compassPoint, isTeamLeader, teamAlertAgeMs, teamAlertPlace } from './selectors';
import type { ParticipationSnapshot, ParticipationView } from './types';

const view = (change: Partial<ParticipationView> = {}): ParticipationView => ({
  participation: {
    participationId: 'p1',
    incidentId: 'i1',
    displayName: 'Dana',
    state: 'joined',
    trustLevel: 'tl-qualified',
    isSimulated: false,
    version: 1,
  },
  incident: { incidentId: 'i1', mode: 'exercise' },
  team: { teamId: 't1', name: 'Team 3', isLeader: true },
  fieldDataAvailable: true,
  ...change,
});
const participating = (v: ParticipationView): ParticipationSnapshot => ({
  phase: 'participating',
  view: v,
  checkOut: { status: 'none' },
  disconnect: null,
});

describe('isTeamLeader', () => {
  test('true only while participating, with field data, as the leader of the own team', () => {
    expect(isTeamLeader(participating(view()))).toBe(true);
    expect(isTeamLeader(participating({ ...view(), team: undefined }))).toBe(false);
    expect(
      isTeamLeader(participating(view({ team: { teamId: 't1', name: 'T', isLeader: false } }))),
    ).toBe(false);
    expect(isTeamLeader(participating(view({ fieldDataAvailable: false })))).toBe(false);
    expect(
      isTeamLeader({
        phase: 'browsing',
        selectedIncidentId: null,
        dataNoticeAcceptedAt: null,
        joinError: null,
      }),
    ).toBe(false);
    expect(isTeamLeader({ phase: 'requesting', incidentId: 'i1' })).toBe(false);
  });

  test('ignores role-like data such as appointments or trust level (ADR-0013)', () => {
    const v = view({ team: { teamId: 't1', name: 'T', isLeader: false } });
    const appointed = {
      ...v,
      participation: {
        ...v.participation,
        appointments: ['team-leader'],
        trustLevel: 'tl-qualified',
      },
    };
    expect(isTeamLeader(participating(appointed))).toBe(false);
  });
});

describe('teamAlertPlace', () => {
  const copy = { position: { lonLat: [34.9273, 31.7829] as const, accuracyM: 5 } };

  test('distance and bearing from the user to the alert', () => {
    const north = teamAlertPlace(copy, { lonLat: [34.9273, 31.782] });
    expect(north!.distanceM).toBeCloseTo(100, 0);
    expect(north!.bearingDeg).toBeCloseTo(0, 3);
    const west = teamAlertPlace(
      { position: { lonLat: [34.9263, 31.782], accuracyM: null } },
      { lonLat: [34.9273, 31.782] },
    );
    expect(west!.bearingDeg).toBeCloseTo(270, 1);
  });

  test('null when either position is missing', () => {
    expect(teamAlertPlace(copy, null)).toBeNull();
    expect(teamAlertPlace({ position: null }, { lonLat: [34.9273, 31.782] })).toBeNull();
  });
});

describe('teamAlertAgeMs and compassPoint', () => {
  test('age from the given clock value, never negative', () => {
    const raisedAt = '2026-12-09T08:58:00.000Z';
    expect(teamAlertAgeMs({ raisedAt }, Date.parse('2026-12-09T09:00:00.000Z'))).toBe(120_000);
    expect(teamAlertAgeMs({ raisedAt }, Date.parse('2026-12-09T08:57:00.000Z'))).toBe(0);
  });

  test('the nearest of 8 compass points', () => {
    expect([0, 22, 23, 90, 180, 225, 315, 338, 359, -45, 720].map(compassPoint)).toEqual([
      'n',
      'n',
      'ne',
      'e',
      's',
      'sw',
      'nw',
      'n',
      'n',
      'nw',
      'n',
    ]);
  });
});
