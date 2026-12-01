import { describe, expect, test } from 'vitest';
import { MAP_BADGE_LIMIT, mapBadges, roleBadges, ROLE_COLOR_TOKEN } from './role-badges';

describe('roleBadges (S6U-07, design §4.3)', () => {
  test('medic from the medical qualification, armed from the firearm licence', () => {
    expect(roleBadges({ qualifications: ['medical'] })).toEqual(['medic']);
    expect(roleBadges({ qualifications: ['firearm-licence'] })).toEqual(['armed']);
  });

  test('a team leader gets the star', () => {
    expect(roleBadges({ isTeamLeader: true })).toEqual(['leader']);
  });

  test('combinations come in the order commander, leader, medic, armed, whatever the input order', () => {
    expect(
      roleBadges({ qualifications: ['firearm-licence', 'medical'], isTeamLeader: true }),
    ).toEqual(['leader', 'medic', 'armed']);
    expect(
      roleBadges({
        qualifications: ['firearm-licence', 'medical'],
        isTeamLeader: true,
        isIncidentCommander: true,
      }),
    ).toEqual(['commander', 'leader', 'medic', 'armed']);
  });

  test('an unknown qualification (open catalog) gives no badge; duplicates give one', () => {
    expect(roleBadges({ qualifications: ['climbing', 'medical', 'medical'] })).toEqual(['medic']);
    expect(roleBadges({ qualifications: ['climbing'] })).toEqual([]);
    expect(roleBadges({})).toEqual([]);
  });

  test('the incident commander badge is prepared but nothing shows it without the data (OQ-042)', () => {
    expect(roleBadges({ qualifications: ['medical'], isTeamLeader: true })).not.toContain(
      'commander',
    );
  });

  test('every role has a color token and the two command roles share one', () => {
    expect(ROLE_COLOR_TOKEN.medic).toBe('--role-medic');
    expect(ROLE_COLOR_TOKEN.armed).toBe('--role-armed');
    expect(ROLE_COLOR_TOKEN.leader).toBe(ROLE_COLOR_TOKEN.commander);
  });
});

describe('mapBadges: at most two next to a marker, then a "+" (design §4.3)', () => {
  test('up to the limit nothing is left over', () => {
    expect(MAP_BADGE_LIMIT).toBe(2);
    expect(mapBadges([])).toEqual({ shown: [], more: 0 });
    expect(mapBadges(['medic', 'armed'])).toEqual({ shown: ['medic', 'armed'], more: 0 });
  });

  test('more roles show the first two in order and count the rest', () => {
    expect(mapBadges(['commander', 'leader', 'medic', 'armed'])).toEqual({
      shown: ['commander', 'leader'],
      more: 2,
    });
    expect(mapBadges(['leader', 'medic', 'armed'])).toEqual({
      shown: ['leader', 'medic'],
      more: 1,
    });
  });
});
