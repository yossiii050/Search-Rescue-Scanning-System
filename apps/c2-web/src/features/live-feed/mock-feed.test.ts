import { validateFixture, type AnyLiveMessage, type MockFixture } from '@sar/contracts';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  P1,
  P2,
  baseFixture,
  commStatusMessage,
  position,
  positionsMessage,
} from '../../test/fixture-builders';
import { createManualClock } from '../../test/manual-clock';
import { readRepoJson } from '../../test/repo-files';
import { MockFeed, parseFixture } from './mock-feed';

afterEach(() => vi.unstubAllGlobals());

const timed = (fixture: MockFixture) => {
  const clock = createManualClock(1_000);
  const feed = new MockFeed(fixture, clock);
  const delivered: { at: number; seq: number | undefined; type: string }[] = [];
  const record = (m: AnyLiveMessage) =>
    delivered.push({ at: clock.now() - 1_000, seq: m.seq, type: m.type });
  return { clock, feed, delivered, record };
};

const sample = () =>
  baseFixture([
    { offsetMs: 0, message: positionsMessage(1, position(P1, 31.011)) },
    { offsetMs: 500, message: commStatusMessage(2, P2, 'no-comms') },
    { offsetMs: 500, message: positionsMessage(3, position(P2, 31.012)) },
    { offsetMs: 1200, message: positionsMessage(4, position(P1, 31.013)) },
  ]);

describe('fixtures used in tests are valid contracts (conventions §9 rule 7)', () => {
  test.each([
    'contracts/examples/c2.MockFixture.minimal.json',
    'packages/contracts/test-fixtures/valid-rich.fixture.json',
  ])('%s', (file) => {
    expect(validateFixture(readRepoJson(file)).ok).toBe(true);
  });

  test('the builders produce a valid fixture', () => {
    expect(validateFixture(sample()).ok).toBe(true);
  });
});

describe('MockFeed playback (S1-05 AC 2)', () => {
  test('delivers each message at its offset from subscribe, in fixture order', async () => {
    const { clock, feed, delivered, record } = timed(sample());
    feed.subscribe(record);
    await feed.describe(); // let the fixture load
    expect(delivered).toEqual([]);

    clock.advance(0);
    expect(delivered.map((d) => d.seq)).toEqual([1]);
    clock.advance(499);
    expect(delivered.map((d) => d.seq)).toEqual([1]);
    clock.advance(1);
    expect(delivered.map((d) => d.seq)).toEqual([1, 2, 3]);
    clock.advance(10_000);
    expect(delivered).toEqual([
      { at: 0, seq: 1, type: 'participant.positions.v1' },
      { at: 500, seq: 2, type: 'participant.comm-status.v1' },
      { at: 500, seq: 3, type: 'participant.positions.v1' },
      { at: 1200, seq: 4, type: 'participant.positions.v1' },
    ]);
    expect(clock.pending()).toBe(0);
  });

  test('is deterministic: the same fixture and clock steps give the same output, however time is stepped', async () => {
    const run = async (steps: number[]) => {
      const { clock, feed, delivered, record } = timed(sample());
      feed.subscribe(record);
      await feed.describe();
      for (const step of steps) clock.advance(step);
      return delivered;
    };
    const once = await run([2000]);
    expect(await run([2000])).toEqual(once);
    expect(await run([1, 1, 498, 700, 800])).toEqual(once);
    expect(await run(Array.from({ length: 200 }, () => 10))).toEqual(once);
    expect(once).toHaveLength(4);
  });

  test('does not use real timers: only the injected clock moves playback', async () => {
    vi.useFakeTimers();
    try {
      const { clock, feed, delivered, record } = timed(sample());
      feed.subscribe(record);
      await feed.describe();
      vi.advanceTimersByTime(60_000);
      expect(delivered).toEqual([]);
      clock.advance(60_000);
      expect(delivered).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  test('delivers nothing before subscribe and stops after the last unsubscribe', async () => {
    const { clock, feed, delivered, record } = timed(sample());
    await feed.describe();
    clock.advance(5000);
    expect(delivered).toEqual([]);

    const unsubscribe = feed.subscribe(record);
    await feed.describe();
    clock.advance(500);
    expect(delivered.map((d) => d.seq)).toEqual([1, 2, 3]);
    unsubscribe();
    clock.advance(5000);
    expect(delivered.map((d) => d.seq)).toEqual([1, 2, 3]);
    expect(clock.pending()).toBe(0);
  });

  test('every subscriber gets every message', async () => {
    const { clock, feed } = timed(sample());
    const a: number[] = [];
    const b: number[] = [];
    feed.subscribe((m) => a.push(m.seq ?? -1));
    feed.subscribe((m) => b.push(m.seq ?? -1));
    await feed.describe();
    clock.advance(5000);
    expect(a).toEqual([1, 2, 3, 4]);
    expect(b).toEqual(a);
  });

  test('plays a real fixture file', async () => {
    const fixture = readRepoJson(
      'packages/contracts/test-fixtures/valid-rich.fixture.json',
    ) as MockFixture;
    const { clock, feed, delivered, record } = timed(fixture);
    feed.subscribe(record);
    await feed.describe();
    clock.advance(10_000);
    expect(delivered.map((d) => d.type)).toEqual(fixture.messages.map((m) => m.message.type));
  });
});

describe('MockFeed information and snapshots', () => {
  test('describes the incident, the streams it serves, and serverTime = local time (ICD-002 sections 2.1 and 6)', async () => {
    const { clock, feed } = timed(sample());
    expect(await feed.describe()).toEqual({
      incidentId: sample().incidentId,
      streams: ['telemetry', 'operations'],
      serverTime: '1970-01-01T00:00:01.000Z',
      // The recorded run opens when playback starts (OQ-044).
      openedAt: '1970-01-01T00:00:01.000Z',
    });

    clock.advance(5_000);
    expect((await feed.describe()).serverTime).toBe('1970-01-01T00:00:06.000Z');

    const withCoverage: MockFixture = {
      ...sample(),
      snapshots: {
        ...sample().snapshots,
        coverage: {
          asOfSeq: 0,
          items: [],
          stats: {
            searchArea: { coveredPct: 0, lowAccuracySharePct: 0 },
            tasks: [],
            isEstimate: true,
          },
        },
      },
    };
    const feed2 = new MockFeed(withCoverage, createManualClock());
    expect((await feed2.describe()).streams).toEqual(['telemetry', 'operations', 'coverage']);
  });

  test('serves the rebased fixture snapshots, and rejects a stream the fixture does not have', async () => {
    const fixture = sample();
    const { feed } = timed(fixture);
    const telemetry = await feed.loadSnapshot('telemetry');
    expect(telemetry.stream).toBe('telemetry');
    if (telemetry.stream === 'telemetry') {
      expect(telemetry.snapshot.asOfSeq).toBe(fixture.snapshots.telemetry.asOfSeq);
      expect(telemetry.snapshot.participants[0]?.position?.receivedAt).toBe(
        '1970-01-01T00:00:01.000Z',
      );
      expect(telemetry.snapshot.participants[1]).toEqual({
        participationId: P2,
        commStatus: 'ok',
      });
    }
    await expect(feed.loadSnapshot('coverage')).rejects.toThrow('no coverage snapshot');
  });

  test('a snapshot load re-delivers the messages of that stream that were already played', async () => {
    const { clock, feed } = timed(sample());
    const seen: number[] = [];
    feed.subscribe((m) => seen.push(m.seq ?? -1));
    await feed.describe();
    clock.advance(600); // seq 1, 2, 3 played
    seen.length = 0;

    await feed.loadSnapshot('operations');
    expect(seen).toEqual([]); // no operations messages in the fixture
    await feed.loadSnapshot('telemetry');
    expect(seen).toEqual([1, 2, 3]);
  });
});

describe('MockFeed time rebasing (S2-18, ICD-002 section 6)', () => {
  const oldFixture = (): MockFixture =>
    baseFixture(
      [
        {
          offsetMs: 0,
          message: {
            ...positionsMessage(1, {
              ...position(P1, 31.011),
              deviceTime: '2026-10-26T07:59:59.500Z',
              receivedAt: '2026-10-26T07:59:59.800Z',
            }),
            time: '2026-10-26T08:00:00.000Z',
          },
        },
        {
          offsetMs: 15_000,
          message: {
            ...commStatusMessage(2, P2, 'no-comms'),
            time: '2026-10-26T08:00:15.000Z',
            data: {
              participationId: P2,
              commStatus: 'no-comms',
              lastDataReceivedAt: '2026-10-26T08:00:00.000Z',
            },
          } as AnyLiveMessage,
        },
      ],
      [
        {
          participationId: P1,
          commStatus: 'ok',
          lastDataReceivedAt: '2026-10-26T07:59:57.000Z',
          position: {
            ...position(P1, 31.01),
            deviceTime: '2026-10-26T07:59:56.600Z',
            receivedAt: '2026-10-26T07:59:57.000Z',
          },
        },
        {
          participationId: P2,
          commStatus: 'ok',
        },
      ],
    );

  test('AC 1: a fixture generated days ago shows accurate elapsed time since last update', async () => {
    const fixture = oldFixture();
    expect(validateFixture(fixture).ok).toBe(true);

    const playbackStart = Date.parse('2026-11-25T12:00:00.000Z'); // 30 days after the fixture
    const clock = createManualClock(playbackStart);
    const feed = new MockFeed(fixture, clock);
    const received: AnyLiveMessage[] = [];

    const info = await feed.describe();
    expect(info.serverTime).toBe('2026-11-25T12:00:00.000Z');

    feed.subscribe((m) => received.push(m));
    const snapshot = await feed.loadSnapshot('telemetry');
    expect(snapshot.stream).toBe('telemetry');
    if (snapshot.stream === 'telemetry') {
      const p1 = snapshot.snapshot.participants[0];
      // Snapshot P1 was 3 s before T0 -> 3 s before playbackStart (not 30 days).
      expect(clock.now() - Date.parse(p1!.position!.receivedAt)).toBe(3_000);
      expect(clock.now() - Date.parse(p1!.lastDataReceivedAt!)).toBe(3_000);
      expect(Date.parse(p1!.position!.receivedAt) - Date.parse(p1!.position!.deviceTime)).toBe(400);
    }

    clock.advance(0);
    expect(received).toHaveLength(1);
    const first = received[0]!;
    expect(first.time).toBe('2026-11-25T12:00:00.000Z');
    if (first.type === 'participant.positions.v1') {
      expect(clock.now() - Date.parse(first.data.items[0].receivedAt)).toBe(200);
      expect(
        Date.parse(first.data.items[0].receivedAt) - Date.parse(first.data.items[0].deviceTime),
      ).toBe(300);
    } else {
      expect.unreachable();
    }

    clock.advance(15_000);
    expect(received).toHaveLength(2);
    const second = received[1]!;
    expect(second.time).toBe('2026-11-25T12:00:15.000Z');
    if (second.type === 'participant.comm-status.v1') {
      expect(clock.now() - Date.parse(second.data.lastDataReceivedAt)).toBe(15_000);
    } else {
      expect.unreachable();
    }
  });

  test('AC 1: a message-less fixture generated days ago rebases snapshots from their latest timestamp', async () => {
    const fixture = baseFixture(
      [],
      [
        {
          participationId: P1,
          commStatus: 'ok',
          lastDataReceivedAt: '2026-10-26T08:00:00.000Z',
          position: {
            ...position(P1, 31.01),
            deviceTime: '2026-10-26T07:59:59.000Z',
            receivedAt: '2026-10-26T08:00:00.000Z',
          },
        },
        {
          participationId: P2,
          commStatus: 'no-comms',
          lastDataReceivedAt: '2026-10-26T07:59:48.000Z',
        },
      ],
    );
    expect(validateFixture(fixture).ok).toBe(true);

    const playbackStart = Date.parse('2026-11-25T12:00:00.000Z');
    const clock = createManualClock(playbackStart);
    const feed = new MockFeed(fixture, clock);
    feed.subscribe(() => undefined);
    const snapshot = await feed.loadSnapshot('telemetry');

    if (snapshot.stream === 'telemetry') {
      expect(
        clock.now() - Date.parse(snapshot.snapshot.participants[0]!.position!.receivedAt),
      ).toBe(0);
      expect(clock.now() - Date.parse(snapshot.snapshot.participants[1]!.lastDataReceivedAt!)).toBe(
        12_000,
      );
    } else {
      expect.unreachable();
    }
  });

  test('AC 1: a mid-playback resync keeps the original playbackStart without shifting times forward', async () => {
    const playbackStart = Date.parse('2026-11-25T12:00:00.000Z');
    const clock = createManualClock(playbackStart);
    const feed = new MockFeed(oldFixture(), clock);
    const replayed: AnyLiveMessage[] = [];

    feed.subscribe((m) => replayed.push(m));
    await feed.describe();
    clock.advance(5_000); // first message played; 5 s elapsed
    replayed.length = 0;

    const snapshot = await feed.loadSnapshot('telemetry');
    expect(replayed).toHaveLength(1);
    expect(replayed[0]?.time).toBe('2026-11-25T12:00:00.000Z');
    if (snapshot.stream === 'telemetry') {
      // Snapshot P1 was 3 s before playbackStart -> now 8 s before clock.now().
      expect(snapshot.snapshot.participants[0]?.position?.receivedAt).toBe(
        '2026-11-25T11:59:57.000Z',
      );
      expect(
        clock.now() - Date.parse(snapshot.snapshot.participants[0]!.position!.receivedAt),
      ).toBe(8_000);
    } else {
      expect.unreachable();
    }
  });

  test('AC 2: rebased playback is deterministic for a given fixture and clock start, however time is stepped', async () => {
    const run = async (startMs: number, steps: number[]) => {
      const clock = createManualClock(startMs);
      const feed = new MockFeed(oldFixture(), clock);
      const messages: { elapsedMs: number; message: AnyLiveMessage }[] = [];
      feed.subscribe((message) => messages.push({ elapsedMs: clock.now() - startMs, message }));
      const snapshot = await feed.loadSnapshot('telemetry');
      for (const step of steps) clock.advance(step);
      return { snapshot, messages };
    };

    const startA = Date.parse('2026-11-25T12:00:00.000Z');
    const runA1 = await run(startA, [20_000]);
    const runA2 = await run(startA, [0, 500, 4_500, 10_000, 5_000]);
    expect(runA2).toEqual(runA1);

    // Starting 7 days later shifts every timestamp by exactly 7 days and keeps relative ages identical.
    const shiftMs = 7 * 24 * 60 * 60 * 1000;
    const runB = await run(startA + shiftMs, [20_000]);
    expect(runB.messages.map((m) => m.elapsedMs)).toEqual(runA1.messages.map((m) => m.elapsedMs));
    for (let i = 0; i < runA1.messages.length; i += 1) {
      expect(
        Date.parse(runB.messages[i]!.message.time) - Date.parse(runA1.messages[i]!.message.time),
      ).toBe(shiftMs);
    }
  });

  test('re-subscribing after full unsubscribe rebases to the new playback start', async () => {
    const start1 = Date.parse('2026-11-25T12:00:00.000Z');
    const clock = createManualClock(start1);
    const feed = new MockFeed(oldFixture(), clock);
    const seen: AnyLiveMessage[] = [];

    const unsub1 = feed.subscribe((m) => seen.push(m));
    await feed.describe();
    clock.advance(0);
    expect(seen[0]?.time).toBe('2026-11-25T12:00:00.000Z');
    unsub1();

    seen.length = 0;
    clock.advance(60_000);
    feed.subscribe((m) => seen.push(m));
    await feed.describe();
    clock.advance(0);
    expect(seen[0]?.time).toBe('2026-11-25T12:01:00.000Z');
  });

  test('unsubscribe and re-subscribe before an async fetch resolves plays once from the active subscription', async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const start = Date.parse('2026-11-25T12:00:00.000Z');
    const clock = createManualClock(start);
    const feed = new MockFeed('/fixtures/demo.json', clock);
    const a: AnyLiveMessage[] = [];
    const b: AnyLiveMessage[] = [];

    const unsubA = feed.subscribe((m) => a.push(m));
    unsubA();
    clock.advance(5_000);
    feed.subscribe((m) => b.push(m));

    resolveFetch?.(Response.json(oldFixture()));
    await feed.describe();
    clock.advance(20_000);

    expect(a).toEqual([]);
    expect(b).toHaveLength(2);
    expect(b[0]?.time).toBe('2026-11-25T12:00:05.000Z');
  });
});

describe('fixture loading from a URL', () => {
  test('fetches once and plays it', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(Response.json(sample())));
    vi.stubGlobal('fetch', fetchMock);
    const clock = createManualClock();
    const feed = new MockFeed('/fixtures/demo.json', clock);
    const seen: number[] = [];
    feed.subscribe((m) => seen.push(m.seq ?? -1));
    await feed.describe();
    await feed.loadSnapshot('telemetry');
    clock.advance(5000);
    expect(seen).toEqual([1, 2, 3, 4]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('a failed load rejects describe and snapshot loading with a clear error', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('nope', { status: 404 })));
    const feed = new MockFeed('/fixtures/missing.json', createManualClock());
    feed.subscribe(() => undefined);
    await expect(feed.describe()).rejects.toThrow('HTTP 404');
    await expect(feed.loadSnapshot('telemetry')).rejects.toThrow('/fixtures/missing.json');
  });
});

describe('parseFixture', () => {
  test('accepts a MockFixture and rejects other shapes', () => {
    expect(parseFixture(sample()).incidentId).toBe(sample().incidentId);
    for (const bad of [
      null,
      {},
      { ...sample(), fixtureVersion: '2' },
      { ...sample(), messages: 1 },
    ]) {
      expect(() => parseFixture(bad, 'x.json')).toThrow('x.json');
    }
  });
});

describe('MockFeed health and server clock offset (ICD-002 §6, D3)', () => {
  test('keeps serverClockOffsetMs at 0 and updates stream health as snapshots load', async () => {
    const feed = new MockFeed(sample(), createManualClock(5_000));
    expect(feed.getHealth().serverClockOffsetMs).toBe(0);
    expect(feed.getHealth().connection).toBe('connected');

    await feed.describe();
    await feed.loadSnapshot('telemetry');
    await feed.loadSnapshot('operations');

    expect(feed.getHealth()).toEqual({
      connection: 'connected',
      streams: { telemetry: 'live', operations: 'live', coverage: 'unavailable' },
      serverClockOffsetMs: 0,
    });
  });
});

describe('Sprint 7 alerts scenario (S7-02 AC 2)', () => {
  test('the recorded alerts fixture is a valid contract and plays without errors', async () => {
    const raw = readRepoJson('tools/fixture-gen/samples/alerts.fixture.json');
    expect(validateFixture(raw).ok).toBe(true);
    const fixture = parseFixture(raw);
    const { clock, feed, delivered, record } = timed(fixture);
    feed.subscribe(record);
    await feed.describe();
    clock.advance(130_000);
    const types = new Set(delivered.map((d) => d.type));
    expect(types).toContain('alert.upserted.v1');
    expect(types).toContain('broadcast.upserted.v1');
    expect(types).toContain('alerts.summary-changed.v1');
    expect(delivered.length).toBe(fixture.messages.length);
  });
});
