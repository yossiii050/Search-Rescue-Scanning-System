import { describe, expect, test } from 'vitest';
import { P1, P2, P3, summary } from '../../../test/fixture-builders';
import type { Participant } from '../../incident-state';
import { filterParticipantIdsByState, splitAwaitingTeam } from './participant-filters';

const participants: Readonly<Record<string, Participant>> = {
  [P1]: { participationId: P1, summary: { ...summary(P1, 'Alpha'), state: 'scanning' } },
  [P2]: {
    participationId: P2,
    summary: { ...summary(P2, 'Bravo'), state: 'awaiting-team', trustLevel: 'casual' },
  },
  [P3]: {
    participationId: P3,
    summary: { ...summary(P3, 'Charlie'), state: 'pending-approval', trustLevel: 'casual' },
  },
};
const ids = [P1, P2, P3];

describe('participant-filters (S6-21)', () => {
  test('returns all ids when stateFilter is empty, otherwise only matching state', () => {
    expect(filterParticipantIdsByState(ids, participants, '')).toEqual(ids);
    expect(filterParticipantIdsByState(ids, participants, 'scanning')).toEqual([P1]);
    expect(filterParticipantIdsByState(ids, participants, 'awaiting-team')).toEqual([P2]);
    expect(filterParticipantIdsByState(ids, participants, 'removed')).toEqual([]);
  });

  test('splits awaiting-team participants into a distinct group while preserving order', () => {
    expect(splitAwaitingTeam(ids, participants)).toEqual({
      awaitingTeam: [P2],
      others: [P1, P3],
    });
  });
});
