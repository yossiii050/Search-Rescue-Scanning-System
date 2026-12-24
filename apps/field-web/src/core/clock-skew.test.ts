import { describe, expect, it } from 'vitest';
import {
  CLOCK_SKEW_WARN_MS,
  clockSkewMs,
  createClockSkewMonitor,
  isClockSkewed,
  parseServerTime,
} from './clock-skew';

// S9-07 (Sprint 9 D4, OQ-158): the field app warns when the device clock is more than 30 s off the server.

const SERVER = Date.parse('2026-12-09T08:00:00.000Z');
const DATE_HEADER = 'Wed, 09 Dec 2026 08:00:00 GMT';

/** A fake device clock the test moves by hand. */
function fakeClock(at: number) {
  const clock = { at, now: () => clock.at };
  return clock;
}

/** A `fetch` that answers with the given `Date` header (or none). */
function answering(date: string | null) {
  return () => Promise.resolve(new Response(null, { status: 204, headers: date ? { date } : {} }));
}

describe('parseServerTime', () => {
  it('reads an HTTP Date header (IMF-fixdate) and an RFC 3339 serverTime field', () => {
    expect(parseServerTime(DATE_HEADER)).toBe(SERVER);
    expect(parseServerTime('2026-12-09T08:00:00.000Z')).toBe(SERVER);
  });

  it('is null when the header is missing or unreadable', () => {
    expect(parseServerTime(null)).toBeNull();
    expect(parseServerTime(undefined)).toBeNull();
    expect(parseServerTime('')).toBeNull();
    expect(parseServerTime('not a date')).toBeNull();
    expect(parseServerTime(1_765_267_200_000)).toBeNull();
  });
});

describe('clockSkewMs and isClockSkewed', () => {
  it('is positive when the phone is ahead and warns above 30 s', () => {
    const skew = clockSkewMs(SERVER, SERVER + 94_000);
    expect(skew).toBe(94_000);
    expect(isClockSkewed(skew)).toBe(true);
  });

  it('is negative when the phone is behind and warns above 30 s', () => {
    const skew = clockSkewMs(SERVER, SERVER - 94_000);
    expect(skew).toBe(-94_000);
    expect(isClockSkewed(skew)).toBe(true);
  });

  it('does not warn at exactly 30 s, either way', () => {
    expect(CLOCK_SKEW_WARN_MS).toBe(30_000);
    expect(isClockSkewed(clockSkewMs(SERVER, SERVER + 30_000))).toBe(false);
    expect(isClockSkewed(clockSkewMs(SERVER, SERVER - 30_000))).toBe(false);
    expect(isClockSkewed(clockSkewMs(SERVER, SERVER + 30_001))).toBe(true);
    expect(isClockSkewed(clockSkewMs(SERVER, SERVER - 30_001))).toBe(true);
  });

  it('has no skew and no warning without a server time (missing header)', () => {
    expect(clockSkewMs(parseServerTime(null), SERVER + 94_000)).toBeNull();
    expect(isClockSkewed(null)).toBe(false);
  });
});

describe('createClockSkewMonitor', () => {
  it('starts with no warning', () => {
    expect(createClockSkewMonitor(fakeClock(SERVER)).state.getSnapshot().skewSec).toBeNull();
  });

  it('warns with the skew in seconds and clears when the clock is right again', () => {
    const clock = fakeClock(SERVER - 94_400);
    const monitor = createClockSkewMonitor(clock);
    let changes = 0;
    monitor.state.subscribe(() => changes++);

    monitor.observe(SERVER);
    expect(monitor.state.getSnapshot().skewSec).toBe(-95);

    // The same skew again does not notify.
    monitor.observe(SERVER);
    expect(changes).toBe(1);

    clock.at = SERVER + 2_000;
    monitor.observe(SERVER);
    expect(monitor.state.getSnapshot().skewSec).toBeNull();
    expect(changes).toBe(2);
  });

  it('rounds the shown seconds away from zero, so a skew just above 30 s never shows as 30 s', () => {
    const clock = fakeClock(SERVER + 30_001);
    const monitor = createClockSkewMonitor(clock);
    monitor.observe(SERVER);
    expect(monitor.state.getSnapshot().skewSec).toBe(31);
    clock.at = SERVER - 30_499;
    monitor.observe(SERVER);
    expect(monitor.state.getSnapshot().skewSec).toBe(-31);
    clock.at = SERVER + 30_000;
    monitor.observe(SERVER);
    expect(monitor.state.getSnapshot().skewSec).toBeNull();
  });

  it('keeps the last state when an answer has no server time', () => {
    const monitor = createClockSkewMonitor(fakeClock(SERVER + 60_000));
    monitor.observe(SERVER);
    monitor.observe(null);
    expect(monitor.state.getSnapshot().skewSec).toBe(60);
  });

  it('reads the Date header of every answer through the wrapped fetch', async () => {
    const clock = fakeClock(SERVER + 94_000);
    const monitor = createClockSkewMonitor(clock);

    await monitor.wrapFetch(answering(null))('/v1/me');
    expect(monitor.state.getSnapshot().skewSec).toBeNull();

    const response = await monitor.wrapFetch(answering(DATE_HEADER))('/v1/telemetry/downlink');
    expect(response.status).toBe(204);
    expect(monitor.state.getSnapshot().skewSec).toBe(94);
  });

  it('reads the serverTime field of an answer through observeRequest', async () => {
    const monitor = createClockSkewMonitor(fakeClock(SERVER - 61_000));
    const result = await monitor.observeRequest(
      () => Promise.resolve({ serverTime: '2026-12-09T08:00:00.000Z', acceptedCount: 1 }),
      (answer) => answer.serverTime,
    );
    expect(result.acceptedCount).toBe(1);
    expect(monitor.state.getSnapshot().skewSec).toBe(-61);
  });

  it('shows no warning when neither a serverTime field nor a readable Date is there (unknown is not a skew)', async () => {
    // A cross-origin answer: the browser hides `Date`, and the downlink body has no serverTime.
    const monitor = createClockSkewMonitor(fakeClock(SERVER + 3_600_000));
    await monitor.wrapFetch(answering(null))('/v1/telemetry/downlink');
    await monitor.observeRequest(
      () => Promise.resolve({ messages: [] as unknown[] }),
      () => undefined,
    );
    expect(monitor.state.getSnapshot().skewSec).toBeNull();
  });

  it('a failed request changes nothing', async () => {
    const monitor = createClockSkewMonitor(fakeClock(SERVER + 3_600_000));
    await expect(
      monitor.observeRequest(
        () => Promise.reject(new Error('offline')),
        () => DATE_HEADER,
      ),
    ).rejects.toThrow('offline');
    expect(monitor.state.getSnapshot().skewSec).toBeNull();
  });

  it('reads a failed answer too (the server clock is right on a 4xx)', async () => {
    const monitor = createClockSkewMonitor(fakeClock(SERVER - 45_000));
    const rejecting = () =>
      Promise.resolve(new Response(null, { status: 400, headers: { date: DATE_HEADER } }));
    await monitor.wrapFetch(rejecting)('/v1/telemetry/batches');
    expect(monitor.state.getSnapshot().skewSec).toBe(-45);
  });

  it('compares with the middle of a slow request, so latency is not taken for skew', async () => {
    // The request takes 80 s of device time and the server answered in the middle of it, at SERVER: compared with
    // the end of the request the phone would look 40 s ahead.
    const clock = fakeClock(SERVER - 40_000);
    const monitor = createClockSkewMonitor(clock);
    const slow = () => {
      clock.at += 80_000;
      return answering(DATE_HEADER)();
    };
    await monitor.wrapFetch(slow)('/v1/me');
    expect(monitor.state.getSnapshot().skewSec).toBeNull();
  });
});
