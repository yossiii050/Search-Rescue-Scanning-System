import { describe, expect, test } from 'vitest';
import type { ParticipantMarker } from '../../map-layers';
import { ANIMATION_MS, createPositionAnimator } from './position-animator';

const marker = (id: string, lon: number, lat: number): ParticipantMarker => ({
  id,
  position: [lon, lat],
  shape: 'dot',
  colorToken: '--map-participant-ok',
  isSimulated: false,
  isSelected: false,
  lowAccuracyM: undefined,
  badges: [],
  badgesMore: 0,
  dimmed: false,
});

describe('position animator (FR-703 AC 2, S1-08 AC 1 and 2)', () => {
  test('a new participant appears at its position at once, without gliding from anywhere', () => {
    const animator = createPositionAnimator();
    animator.update([marker('a', 35, 31)], 1000);
    const { positions, animating } = animator.positionsAt(1000);
    expect(positions.get('a')).toEqual([35, 31]);
    expect(animating).toBe(false);
  });

  test('an update starts moving the marker within the next frame, from where it was drawn', () => {
    const animator = createPositionAnimator();
    animator.update([marker('a', 35, 31)], 0);
    animator.update([marker('a', 35.001, 31)], 1000);
    const frame = animator.positionsAt(1016); // one 60 Hz frame later
    const lon = frame.positions.get('a')?.[0] ?? 0;
    expect(lon).toBeGreaterThan(35);
    expect(lon).toBeLessThan(35.001);
    expect(frame.animating).toBe(true);
  });

  test('moves in a straight line at a steady pace and ends exactly at the received position', () => {
    const animator = createPositionAnimator(500);
    animator.update([marker('a', 35, 31)], 0);
    animator.update([marker('a', 35.002, 31.004)], 1000);
    const middle = animator.positionsAt(1250).positions.get('a') ?? [];
    expect(middle[0]).toBeCloseTo(35.001, 9);
    expect(middle[1]).toBeCloseTo(31.002, 9);
    expect(animator.positionsAt(1500).positions.get('a')).toEqual([35.002, 31.004]);
    expect(animator.positionsAt(1500).animating).toBe(false);
  });

  test('never goes beyond the last received position, however late the frame is', () => {
    const animator = createPositionAnimator(500);
    animator.update([marker('a', 35, 31)], 0);
    animator.update([marker('a', 35.002, 31.004)], 1000);
    for (const later of [1500, 1501, 2000, 60_000, 1e12]) {
      expect(animator.positionsAt(later).positions.get('a')).toEqual([35.002, 31.004]);
    }
    // And never before the starting point, even if a clock steps back.
    expect(animator.positionsAt(900).positions.get('a')).toEqual([35, 31]);
  });

  test('stays put when no new position arrives: no extrapolation from speed or heading', () => {
    const animator = createPositionAnimator();
    animator.update([marker('a', 35, 31)], 0);
    animator.update([marker('a', 35.001, 31)], 100);
    const end = animator.positionsAt(100 + ANIMATION_MS).positions.get('a');
    expect(animator.positionsAt(100 + ANIMATION_MS * 100).positions.get('a')).toEqual(end);
    expect(end).toEqual([35.001, 31]);
  });

  test('an update in the middle of a glide continues from the drawn position, without a jump', () => {
    const animator = createPositionAnimator(500);
    animator.update([marker('a', 0, 0)], 0);
    animator.update([marker('a', 10, 0)], 1000);
    const drawn = animator.positionsAt(1250).positions.get('a');
    expect(drawn).toEqual([5, 0]);
    animator.update([marker('a', 5, 10)], 1250);
    expect(animator.positionsAt(1250).positions.get('a')).toEqual([5, 0]);
    expect(animator.positionsAt(1750).positions.get('a')).toEqual([5, 10]);
  });

  test('the same position again does not restart the glide', () => {
    const animator = createPositionAnimator(500);
    animator.update([marker('a', 0, 0)], 0);
    animator.update([marker('a', 10, 0)], 1000);
    animator.update([marker('a', 10, 0)], 1250);
    expect(animator.positionsAt(1500).positions.get('a')).toEqual([10, 0]);
  });

  test('markers are independent and removed ones disappear', () => {
    const animator = createPositionAnimator(500);
    animator.update([marker('a', 0, 0), marker('b', 1, 1)], 0);
    animator.update([marker('a', 10, 0), marker('b', 1, 1)], 1000);
    expect(animator.positionsAt(1250).positions.get('b')).toEqual([1, 1]);
    animator.update([marker('b', 1, 1)], 1300);
    expect([...animator.positionsAt(1300).positions.keys()]).toEqual(['b']);
  });

  test('is deterministic: the same updates and times give the same positions', () => {
    const run = () => {
      const animator = createPositionAnimator(500);
      animator.update([marker('a', 0, 0)], 0);
      animator.update([marker('a', 3, 6)], 700);
      return [800, 950, 1200, 5000].map((t) => animator.positionsAt(t).positions.get('a'));
    };
    expect(run()).toEqual(run());
  });
});
