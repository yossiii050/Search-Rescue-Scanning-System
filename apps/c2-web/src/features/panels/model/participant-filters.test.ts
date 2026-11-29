import { describe, expect, test } from 'vitest';
import { P1, P2, P3, summary } from '../../../test/fixture-builders';
import type { Participant } from '../../incident-state';
import {
  collectQualificationCodes,
  filterParticipantIds,
  filterParticipantIdsByState,
  isTerminalParticipantState,
  splitAwaitingTeam,
} from './participant-filters';

const participants: Readonly<Record<string, Participant>> = {
  [P1]: {
    participationId: P1,
    summary: { ...summary(P1, 'Alpha'), state: 'scanning', qualifications: ['medical', 'trained'] },
  },
  [P2]: {
    participationId: P2,
    summary: {
      ...summary(P2, 'Bravo'),
      state: 'awaiting-team',
      trustLevel: 'casual',
      qualifications: ['medical'],
    },
  },
  [P3]: {
    participationId: P3,
    summary: { ...summary(P3, 'Charlie'), state: 'pending-approval', trustLevel: 'casual' },
  },
};
const ids = [P1, P2, P3];

describe('participant-filters (S6-21, S6-23)', () => {
  test('returns all ids when stateFilter is empty, otherwise only matching state', () => {
    expect(filterParticipantIdsByState(ids, participants, '')).toEqual(ids);
    expect(filterParticipantIdsByState(ids, participants, 'scanning')).toEqual([P1]);
    expect(filterParticipantIdsByState(ids, participants, 'awaiting-team')).toEqual([P2]);
    expect(filterParticipantIdsByState(ids, participants, 'removed')).toEqual([]);
  });

  test('collects distinct sorted qualification codes and filters by state + qualification (FR-308 AC 2)', () => {
    expect(collectQualificationCodes(ids, participants)).toEqual(['medical', 'trained']);
    expect(filterParticipantIds(ids, participants, { qualification: 'medical' })).toEqual([P1, P2]);
    expect(filterParticipantIds(ids, participants, { qualification: 'trained' })).toEqual([P1]);
    expect(
      filterParticipantIds(ids, participants, { state: 'awaiting-team', qualification: 'medical' }),
    ).toEqual([P2]);
    expect(
      filterParticipantIds(ids, participants, { state: 'scanning', qualification: 'unknown' }),
    ).toEqual([]);
  });

  test('identifies terminal participation states', () => {
    expect(isTerminalParticipantState('checked-out')).toBe(true);
    expect(isTerminalParticipantState('removed')).toBe(true);
    expect(isTerminalParticipantState('rejected')).toBe(true);
    expect(isTerminalParticipantState('scanning')).toBe(false);
    expect(isTerminalParticipantState('pending-approval')).toBe(false);
  });

  test('splits awaiting-team participants into a distinct group while preserving order', () => {
    expect(splitAwaitingTeam(ids, participants)).toEqual({
      awaitingTeam: [P2],
      others: [P1, P3],
    });
  });
});
