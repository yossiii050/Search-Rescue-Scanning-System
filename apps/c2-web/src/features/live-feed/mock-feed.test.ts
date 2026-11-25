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
  test('describes the incident and the streams it serves; coverage only with a coverage snapshot', async () => {
    const { feed } = timed(sample());
    expect(await feed.describe()).toEqual({
      incidentId: sample().incidentId,
      streams: ['telemetry', 'operations'],
    });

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

  test('serves the fixture snapshots, and rejects a stream the fixture does not have', async () => {
    const { feed } = timed(sample());
    const telemetry = await feed.loadSnapshot('telemetry');
    expect(telemetry).toEqual({ stream: 'telemetry', snapshot: sample().snapshots.telemetry });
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
