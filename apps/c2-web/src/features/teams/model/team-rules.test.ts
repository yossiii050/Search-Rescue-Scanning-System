import { describe, expect, test } from 'vitest';
import {
  P1,
  P2,
  P3,
  TASK_1,
  TEAM_1,
  TEAM_2,
  summary,
  taskFixture,
  teamFixture,
} from '../../../test/fixture-builders';
import type { Participant } from '../../incident-state';
import {
  canMoveOutOfTeam,
  currentTaskForTeam,
  eligibleInviteesForTeam,
  eligibleLeadersForTeam,
  movableParticipantsIntoTeam,
} from './team-rules';

const P4 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a04';
const P5 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a05';

const participants: Readonly<Record<string, Participant>> = {
  [P1]: {
    participationId: P1,
    summary: { ...summary(P1, 'TL Alpha'), trustLevel: 'tl-qualified', teamId: TEAM_1 },
  },
  [P2]: {
    participationId: P2,
    summary: { ...summary(P2, 'TL Free'), trustLevel: 'tl-qualified', state: 'joined' },
  },
  [P3]: {
    participationId: P3,
    summary: {
      ...summary(P3, 'Casual Scanning'),
      trustLevel: 'casual',
      state: 'scanning',
      teamId: TEAM_1,
    },
  },
  [P4]: {
    participationId: P4,
    summary: { ...summary(P4, 'Casual Awaiting'), trustLevel: 'casual', state: 'awaiting-team' },
  },
  [P5]: {
    participationId: P5,
    summary: { ...summary(P5, 'Pending Casual'), trustLevel: 'casual', state: 'pending-approval' },
  },
};
const ids = [P1, P2, P3, P4, P5];

describe('team-rules (S6-24)', () => {
  test('eligibleLeadersForTeam returns only TL-qualified non-terminal participants not leading this team and not in another team (FR-309 AC 1)', () => {
    const alpha = teamFixture(TEAM_1, 'Alpha', { leaderParticipationId: P1 });
    expect(eligibleLeadersForTeam(ids, participants, alpha).map((p) => p.participationId)).toEqual([
      P2,
    ]);

    const bravo = teamFixture(TEAM_2, 'Bravo');
    expect(eligibleLeadersForTeam(ids, participants, bravo).map((p) => p.participationId)).toEqual([
      P2,
    ]);
  });

  test('eligibleInviteesForTeam excludes team members, pending-approval, and already-invited participants (FR-310 AC 4)', () => {
    const alpha = teamFixture(TEAM_1, 'Alpha', {
      invitations: [
        {
          invitationId: 'inv-1',
          participationId: P4,
          invitedBy: 'u-1',
          invitedAt: '2026-11-28T09:00:00.000Z',
        },
      ],
    });
    expect(eligibleInviteesForTeam(ids, participants, alpha).map((p) => p.participationId)).toEqual(
      [P2],
    );
  });

  test('canMoveOutOfTeam blocks scanning or paused Casual participants (FR-311 AC 3)', () => {
    expect(canMoveOutOfTeam(participants[P3]!)).toBe(false);
    expect(
      canMoveOutOfTeam({
        participationId: P3,
        summary: { ...participants[P3]!.summary!, state: 'paused' },
      }),
    ).toBe(false);
    expect(
      canMoveOutOfTeam({
        participationId: P3,
        summary: { ...participants[P3]!.summary!, state: 'joined' },
      }),
    ).toBe(true);
    expect(canMoveOutOfTeam(participants[P1]!)).toBe(true);
  });

  test('movableParticipantsIntoTeam offers approved non-terminal participants not already in the team (FR-313)', () => {
    const bravo = teamFixture(TEAM_2, 'Bravo');
    expect(
      movableParticipantsIntoTeam(ids, participants, bravo).map((p) => p.participationId),
    ).toEqual([P1, P2, P3, P4]);
  });

  test('currentTaskForTeam finds accepted or offered active task for the team (FR-315)', () => {
    const active = taskFixture(TASK_1, 'North ridge', {
      state: 'in-progress',
      assignments: [
        {
          assignmentId: 'a-1',
          assignee: { kind: 'team', id: TEAM_1 },
          state: 'accepted',
          assignedAt: '2026-11-28T09:00:00.000Z',
          assignedBy: 'u-1',
        },
      ],
    });
    expect(currentTaskForTeam(TEAM_1, { [TASK_1]: active }, [TASK_1])?.name).toBe('North ridge');
    expect(currentTaskForTeam(TEAM_2, { [TASK_1]: active }, [TASK_1])).toBeUndefined();
  });
});
