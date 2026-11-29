import type { ParticipantPosition } from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import { P1, P2, summary } from '../../../test/fixture-builders';
import type { Participant } from '../../incident-state';
import { createTailsBuilder, TAIL_MAX_POINTS, TAIL_WINDOW_MS } from './tails';

const T0 = Date.parse('2026-11-25T08:00:00.000Z');
const at = (ms: number) => new Date(T0 + ms).toISOString();
const reported = (id: string, ms: number, lat = 31): Participant => ({
  participationId: id,
  summary: summary(id, 'x'),
  commStatus: 'ok',
  position: {
    participationId: id,
    lat,
    lon: 34.95,
    horizontalAccuracyM: 5,
    deviceTime: at(ms),
    receivedAt: at(ms),
    lowAccuracy: false,
    sourceType: 'phone',
  } as ParticipantPosition,
});

describe('movement tails (S6U-10 AC 1, AC 3)', () => {
  test('bounded in time: with one report every 5 s for 4 minutes only the last 2 minutes are kept', () => {
    const build = createTailsBuilder();
    let segments: readonly { from: readonly number[]; to: readonly number[] }[] = [];
    for (let s = 0; s <= 240; s += 5) {
      const now = T0 + s * 1000;
      segments = build('inc', [P1], { [P1]: reported(P1, s * 1000, 31 + s / 1e4) }, now).segments;
    }
    // 2 minutes at one report every 5 s: 24 steps; the count cap (60) does not bind here.
    expect(segments.length).toBeLessThanOrEqual(24);
    expect(segments.length).toBeGreaterThanOrEqual(23);
    expect(segments[0]!.from[1]).toBeGreaterThanOrEqual(
      31 + (240 - TAIL_WINDOW_MS / 1000) / 1e4 - 1e-9,
    );
  });

  test('bounded in count: at most 60 points per participant', () => {
    const build = createTailsBuilder();
    let segments: readonly unknown[] = [];
    for (let s = 0; s < 500; s += 1) {
      segments = build('inc', [P1], { [P1]: reported(P1, s, 31 + s / 1e6) }, T0 + s).segments;
    }
    expect(segments.length).toBeLessThanOrEqual(TAIL_MAX_POINTS - 1);
  });

  test('never extends beyond the last received position (FR-703 AC 2)', () => {
    const build = createTailsBuilder();
    build('inc', [P1], { [P1]: reported(P1, 0, 31.0) }, T0);
    const segments = build('inc', [P1], { [P1]: reported(P1, 5000, 31.5) }, T0 + 5000).segments;
    expect(segments.at(-1)?.to).toEqual([34.95, 31.5]);
  });

  test('a participant that stopped reporting loses its tail when the window has passed (wall clock)', () => {
    const build = createTailsBuilder();
    for (let s = 0; s <= 60; s += 10)
      build('inc', [P1], { [P1]: reported(P1, s * 1000) }, T0 + s * 1000);
    expect(
      build('inc', [P1], { [P1]: reported(P1, 60_000) }, T0 + 60_000 + TAIL_WINDOW_MS + 1000)
        .segments,
    ).toEqual([]);
  });

  test('the older part of a tail fades toward the oldest point, never below the minimum', () => {
    const build = createTailsBuilder();
    for (let s = 0; s <= 100; s += 10)
      build('inc', [P1], { [P1]: reported(P1, s * 1000, 31 + s / 1e4) }, T0 + s * 1000);
    const segments = build(
      'inc',
      [P1],
      { [P1]: reported(P1, 100_000, 31.01) },
      T0 + 100_000,
    ).segments;
    expect(segments.at(-1)!.alpha).toBeGreaterThan(segments[0]!.alpha);
    expect(Math.min(...segments.map((s) => s.alpha))).toBeGreaterThanOrEqual(0.08);
  });

  test('a removed participant loses its tail; an incident switch clears all tails (AC 1)', () => {
    const build = createTailsBuilder();
    const both = { [P1]: reported(P1, 0), [P2]: reported(P2, 0, 31.1) };
    build('inc', [P1, P2], both, T0);
    build('inc', [P1, P2], { [P1]: reported(P1, 1000), [P2]: reported(P2, 1000, 31.1) }, T0 + 1000);
    expect(
      build('inc', [P1], { [P1]: reported(P1, 1000) }, T0 + 1000).segments.every(
        (s) => s.from[1] === 31,
      ),
    ).toBe(true);
    expect(build('other', [P1], { [P1]: reported(P1, 1000) }, T0 + 1000).segments).toEqual([]);
  });

  test('an unchanged input at the same time returns the same descriptor object (conventions §8 rule 2)', () => {
    const build = createTailsBuilder();
    const first = build('inc', [P1], { [P1]: reported(P1, 0) }, T0);
    expect(build('inc', [P1], { [P1]: reported(P1, 0) }, T0)).toBe(first);
  });

  test('memory stays bounded: 50 participants for 30 minutes of updates (AC 3)', () => {
    const build = createTailsBuilder();
    const ids = Array.from({ length: 50 }, (_, i) => `p${i}`);
    let segments = 0;
    for (let s = 0; s < 1800; s += 1) {
      const byId = Object.fromEntries(ids.map((id) => [id, reported(id, s * 1000, 31)]));
      segments = build('inc', ids, byId, T0 + s * 1000).segments.length;
    }
    expect(segments).toBeLessThanOrEqual(50 * (TAIL_MAX_POINTS - 1));
  });
});
