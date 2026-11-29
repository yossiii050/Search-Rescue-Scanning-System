import type { ParticipantPosition } from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import { P1, P2, P3, summary } from '../../../test/fixture-builders';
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
  test('bounded in time: positions older than the window are dropped', () => {
    const build = createTailsBuilder();
    const ids = [P1];
    for (let s = 0; s <= 240; s += 1)
      build('inc', ids, { [P1]: reported(P1, s * 1000, 31 + s / 10000) });
    const segments = build('inc', ids, { [P1]: reported(P1, 240_000, 31.024) }).segments;
    // Only points within 2 minutes of the newest one remain: at most 120 steps, and the oldest kept
    // point is no older than the window.
    expect(segments.length).toBeLessThanOrEqual(120);
    expect(segments[0]!.from[1]).toBeGreaterThanOrEqual(
      31 + (240_000 - TAIL_WINDOW_MS) / 1000 / 10000 - 1e-9,
    );
  });

  test('bounded in count: at most 60 points per participant', () => {
    const build = createTailsBuilder();
    for (let s = 0; s < 500; s += 1) build('inc', [P1], { [P1]: reported(P1, s, 31 + s / 1e6) });
    const segments = build('inc', [P1], { [P1]: reported(P1, 499, 31 + 499 / 1e6) }).segments;
    expect(segments.length).toBeLessThanOrEqual(TAIL_MAX_POINTS - 1);
  });

  test('never extends beyond the last received position (FR-703 AC 2)', () => {
    const build = createTailsBuilder();
    build('inc', [P1], { [P1]: reported(P1, 0, 31.0) });
    const segments = build('inc', [P1], { [P1]: reported(P1, 5000, 31.5) }).segments;
    expect(segments.at(-1)?.to).toEqual([34.95, 31.5]);
  });

  test('the older part of a tail fades toward the oldest point, never below the minimum', () => {
    const build = createTailsBuilder();
    for (let s = 0; s <= 100; s += 10)
      build('inc', [P1], { [P1]: reported(P1, s * 1000, 31 + s / 1e4) });
    const segments = build('inc', [P1], { [P1]: reported(P1, 100_000, 31.01) }).segments;
    expect(segments.at(-1)!.alpha).toBe(1);
    expect(segments[0]!.alpha).toBeLessThan(segments.at(-1)!.alpha);
    expect(Math.min(...segments.map((s) => s.alpha))).toBeGreaterThanOrEqual(0.08);
  });

  test('a removed participant loses its tail; an incident switch clears all tails (AC 1)', () => {
    const build = createTailsBuilder();
    const both = { [P1]: reported(P1, 0), [P2]: reported(P2, 0, 31.1) };
    build('inc', [P1, P2], both);
    build('inc', [P1, P2], { [P1]: reported(P1, 1000), [P2]: reported(P2, 1000, 31.1) });
    expect(
      build('inc', [P1], { [P1]: reported(P1, 1000) }).segments.every((s) => s.from[1] === 31),
    ).toBe(true);
    expect(build('other', [P1], { [P1]: reported(P1, 1000) }).segments).toEqual([]);
  });

  test('an unchanged input returns the same descriptor object (conventions §8 rule 2)', () => {
    const build = createTailsBuilder();
    const first = build('inc', [P1], { [P1]: reported(P1, 0) });
    expect(build('inc', [P1], { [P1]: reported(P1, 0) })).toBe(first);
  });

  test('memory stays bounded: 50 participants for 30 minutes of updates (AC 3)', () => {
    const build = createTailsBuilder();
    const ids = Array.from({ length: 50 }, (_, i) => `p${i}`);
    let segments = 0;
    for (let s = 0; s < 1800; s += 1) {
      const byId = Object.fromEntries(ids.map((id) => [id, reported(id, s * 1000, 31)]));
      segments = build('inc', ids, byId).segments.length;
    }
    expect(segments).toBeLessThanOrEqual(50 * (TAIL_MAX_POINTS - 1));
    void P3;
  });
});
