import { describe, expect, test } from 'vitest';
import { ServerClockTracker } from './server-clock';

describe('ServerClockTracker (ICD-002 §2.1, D3, OQ-017)', () => {
  test('computes offset from serverTime minus the subscription call midpoint', () => {
    const tracker = new ServerClockTracker();
    const serverMs = Date.parse('2026-11-25T10:00:10.000Z');
    // Local clock is 5000 ms behind server; call took 200 ms (midpoint = serverMs - 5000).
    const changed = tracker.recordSubscription(
      serverMs - 5_100,
      serverMs - 4_900,
      '2026-11-25T10:00:10.000Z',
    );
    expect(changed).toBe(true);
    expect(tracker.getOffsetMs()).toBe(5_000);
  });

  test('treats absent serverTime as offset 0 (OQ-017)', () => {
    const tracker = new ServerClockTracker();
    expect(tracker.recordSubscription(1_000, 1_100, undefined)).toBe(false);
    expect(tracker.getOffsetMs()).toBe(0);
  });

  test('refines offset forward from live message time and never moves backward', () => {
    const tracker = new ServerClockTracker();
    const base = Date.parse('2026-11-25T10:00:00.000Z');
    tracker.recordSubscription(base, base, '2026-11-25T10:00:02.000Z');
    expect(tracker.getOffsetMs()).toBe(2_000);

    // Older message time than current estimate (base + 2000) does not move offset backward.
    expect(tracker.observeMessageTime(base, '2026-11-25T10:00:01.500Z')).toBe(false);
    expect(tracker.getOffsetMs()).toBe(2_000);

    // Newer message time advances estimate forward.
    expect(tracker.observeMessageTime(base, '2026-11-25T10:00:03.250Z')).toBe(true);
    expect(tracker.getOffsetMs()).toBe(3_250);
  });
});
