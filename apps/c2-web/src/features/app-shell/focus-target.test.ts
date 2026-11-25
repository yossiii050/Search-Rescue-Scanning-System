import type { IncidentSummary } from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import { P1, P2, position, summary } from '../../test/fixture-builders';
import { incidentSummary } from '../../test/static-incident-store';
import { participantTarget, SEARCH_AREA_TARGET } from '../../shared/ui-state/ui-state';
import { resolveFocus } from './focus-target';

type Pos = [number, number];
type Ring = [Pos, Pos, Pos, Pos, ...Pos[]];
const ring: Ring = [
  [34.9, 31.0],
  [35.0, 31.0],
  [35.0, 31.04],
  [34.9, 31.04],
  [34.9, 31.0],
];
const ring2: Ring = [
  [35.1, 31.1],
  [35.2, 31.1],
  [35.2, 31.2],
  [35.1, 31.1],
];
const incident: IncidentSummary = {
  ...incidentSummary('x', 'exercise'),
  searchArea: { type: 'Polygon', coordinates: [ring] },
};
const state = {
  incident,
  participants: {
    [P1]: { participationId: P1, summary: summary(P1, 'A'), position: position(P1, 31.01, 34.95) },
    [P2]: { participationId: P2, summary: summary(P2, 'B') },
  },
};

describe('resolveFocus (FR-711)', () => {
  test('the search area is framed by the bounds of its outline', () => {
    expect(resolveFocus(SEARCH_AREA_TARGET, 3, state)).toEqual({
      requestId: 3,
      kind: 'bounds',
      bounds: [34.9, 31.0, 35.0, 31.04],
    });
  });

  test('a multi-polygon area is framed by all of its parts', () => {
    const multi: IncidentSummary = {
      ...incident,
      searchArea: {
        type: 'MultiPolygon',
        coordinates: [[ring], [ring2]],
      },
    };
    expect(resolveFocus(SEARCH_AREA_TARGET, 1, { ...state, incident: multi })).toMatchObject({
      bounds: [34.9, 31.0, 35.2, 31.2],
    });
  });

  test('an area without an outline falls back to the reference point', () => {
    // The static incident has a Point geometry: nothing to outline.
    expect(
      resolveFocus(SEARCH_AREA_TARGET, 1, { ...state, incident: incidentSummary('x', 'exercise') }),
    ).toEqual({ requestId: 1, kind: 'point', position: [34.95, 31.01] });
  });

  test('a participant is framed at its last received position', () => {
    expect(resolveFocus(participantTarget(P1), 2, state)).toEqual({
      requestId: 2,
      kind: 'point',
      position: [34.95, 31.01],
    });
  });

  test('nothing is framed for a participant without a position, an unknown one, or an unknown target', () => {
    expect(resolveFocus(participantTarget(P2), 1, state)).toBeUndefined();
    expect(resolveFocus(participantTarget('nobody'), 1, state)).toBeUndefined();
    expect(resolveFocus('something-else', 1, state)).toBeUndefined();
  });

  test('nothing is framed before the incident is known', () => {
    expect(
      resolveFocus(SEARCH_AREA_TARGET, 1, { incident: undefined, participants: {} }),
    ).toBeUndefined();
  });
});
