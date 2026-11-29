import type { ParticipantTrack, TrackPoint } from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import { createSelectedTrailBuilder, selectedTrailOf } from './selected-trail-layer';

const P = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a01';
const point = (lon: number, lat: number, status: string): TrackPoint =>
  ({
    lon,
    lat,
    status,
    deviceTime: '2026-11-25T08:00:00.000Z',
    horizontalAccuracyM: 5,
  }) as TrackPoint;
const track = (points: TrackPoint[]): ParticipantTrack => ({ participationId: P, points });

describe('selectedTrailOf (S6U-09 AC 2)', () => {
  test('draws used and low-accuracy reports only; excluded and outside-window ones are not part of it', () => {
    const trail = selectedTrailOf(
      P,
      track([
        point(34.9, 31.0, 'used'),
        point(34.91, 31.01, 'excluded-accuracy'),
        point(34.92, 31.02, 'low-accuracy'),
        point(34.93, 31.03, 'outside-window'),
        point(34.94, 31.04, 'excluded-jump'),
      ]),
      undefined,
    );
    expect(trail?.path).toEqual([
      [34.9, 31.0],
      [34.92, 31.02],
    ]);
  });

  test('the line ends at the latest known position, never beyond it', () => {
    const trail = selectedTrailOf(
      P,
      track([point(34.9, 31.0, 'used'), point(34.92, 31.02, 'used')]),
      [34.95, 31.05],
    );
    expect(trail?.path.at(-1)).toEqual([34.95, 31.05]);
    const same = selectedTrailOf(
      P,
      track([point(34.9, 31.0, 'used'), point(34.92, 31.02, 'used')]),
      [34.92, 31.02],
    );
    expect(same?.path).toHaveLength(2);
  });

  test('fewer than two points make no line', () => {
    expect(selectedTrailOf(P, track([point(34.9, 31.0, 'used')]), undefined)).toBeUndefined();
    expect(selectedTrailOf(P, undefined, undefined)).toBeUndefined();
  });

  test('the descriptor keeps its identity while its data does not change (conventions §8 rule 2)', () => {
    const build = createSelectedTrailBuilder();
    const t = track([point(34.9, 31.0, 'used'), point(34.92, 31.02, 'used')]);
    const first = build(P, t, undefined);
    expect(
      build(P, track([point(34.9, 31.0, 'used'), point(34.92, 31.02, 'used')]), undefined),
    ).toBe(first);
    expect(build(P, track([point(34.9, 31.0, 'used')]), undefined)).toBeUndefined();
    expect(build(undefined, t, undefined)).toBeUndefined();
  });
});
