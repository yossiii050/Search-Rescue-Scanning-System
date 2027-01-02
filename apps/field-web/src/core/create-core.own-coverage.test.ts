// @vitest-environment node
// S15-04 (#450): the searcher's own coverage on the device, on the loopback gateway (FR-613, FR-610, FR-1008,
// FR-1009; ICD-002 §4.3).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { contractCheckedGateway } from '../test/contracts';
import { createCore } from './create-core';
import { teamLeaderFixture } from './fixture/demo-fixture';
import type { FieldFixture } from './fixture/field-fixture';
import {
  type FieldGateway,
  GatewayError,
  NetworkError,
  type OwnCoverageArea,
} from './gateway/field-gateway';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import type { LocationListener } from './location/location-provider';
import { systemClock } from './platform/clock';
import { createSettableSignal } from './platform/signals';
import { createMemoryStorage } from './platform/storage';
import { FixtureSessionProvider } from './session/session-provider';
import type { FieldCore } from './types';

const base = teamLeaderFixture();
// The two ways command ends the field data (FR-319, FR-1008), fired by the tests.
const fixture: FieldFixture = {
  ...base,
  events: [
    ...base.events,
    { id: 'test-remove', trigger: { on: 'manual' }, action: { kind: 'remove-participation' } },
    { id: 'test-disconnect', trigger: { on: 'manual' }, action: { kind: 'disconnect-incident' } },
  ],
};
const EXERCISE = fixture.incidents[0]!.incident.incidentId;

const AREA: OwnCoverageArea = {
  quality: 'normal',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [35, 31],
        [35.001, 31],
        [35.001, 31.001],
        [35, 31],
      ],
    ],
  },
};

let loopback: LoopbackFieldGateway;
let answer: () => Promise<{ items: OwnCoverageArea[] }>;
let reads: number;
let core: FieldCore;
/** While set, every server call answers 403, as for a blocked user. */
let blocked: boolean;
/** The reason code of that 403. */
let refusalCode: string;
let memory: ReturnType<typeof createMemoryStorage>;
/** What the identity provider says when it ends the session. */
let endSession: (reasonCode: string) => void;
/** While set, the next write of a location report waits for `releaseWrite`. */
let holdWrite: boolean;
let releaseWrite: () => void;
let location: LocationListener | undefined;
/** The next read of the participation view answers with the data once this resolves. */
let slowView: Promise<void> | undefined;
/** While set, the next read of the participation view waits, and then answers that the participation ended. */
let holdView: boolean;
let answerCheckedOut: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-29T09:00:00.000Z') });
  loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
  reads = 0;
  answer = () => Promise.resolve({ items: [AREA] });
  blocked = false;
  refusalCode = 'auth.forbidden';
  holdWrite = false;
  releaseWrite = () => {};
  location = undefined;
  holdView = false;
  slowView = undefined;
  answerCheckedOut = undefined;
  const inner = contractCheckedGateway(loopback).gateway;
  const refuse = () => Promise.reject(new GatewayError(403, refusalCode));
  const gateway: FieldGateway = {
    ...inner,
    sendPriorityEvent: (event) => (blocked ? refuse() : inner.sendPriorityEvent(event)),
    uploadBatch: (batch, options) => (blocked ? refuse() : inner.uploadBatch(batch, options)),
    pullDownlink: (id, after) => (blocked ? refuse() : inner.pullDownlink(id, after)),
    getParticipation: async (id) => {
      if (blocked) return refuse();
      if (slowView) {
        const wait = slowView;
        slowView = undefined;
        const view = await inner.getParticipation(id);
        await wait;
        return view;
      }
      if (!holdView) return inner.getParticipation(id);
      holdView = false;
      const view = await inner.getParticipation(id);
      await new Promise<void>((resolve) => (answerCheckedOut = resolve));
      const participation = { ...view.participation, state: 'checked-out' as const };
      return {
        ...view,
        fieldDataAvailable: false,
        participation: { ...participation, version: participation.version + 1 },
      };
    },
    getOwnCoverage: () => {
      reads += 1;
      return blocked ? refuse() : answer();
    },
  };
  memory = createMemoryStorage();
  const signIn = new FixtureSessionProvider({
    userId: fixture.user.userId,
    displayName: fixture.user.displayName,
    capabilities: fixture.user.capabilities,
  });
  core = createCore({
    session: {
      signIn: () => signIn.signIn(),
      signOut: () => signIn.signOut(),
      getAccessToken: () => signIn.getAccessToken(),
      subscribe: (listener) => {
        endSession = (reasonCode) => listener({ type: 'ended', reasonCode });
        return () => {};
      },
    },
    gateway,
    clock: systemClock,
    storage: {
      ...memory,
      setMany: async (values) => {
        if (holdWrite && values.some((v) => v.key.startsWith('telemetry.report.'))) {
          holdWrite = false;
          await new Promise<void>((resolve) => (releaseWrite = resolve));
        }
        return memory.setMany(values);
      },
    },
    location: {
      start: (listener) => (location = listener),
      stop: () => {},
      setCollecting: () => {},
    },
    visibility: createSettableSignal(true),
    random: () => 0.5,
  });
});

afterEach(() => {
  core.dispose();
  loopback.dispose();
  vi.useRealTimers();
});

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const coverage = () => core.stores.mapData.getSnapshot().ownCoverage;

async function join(): Promise<void> {
  await core.ready;
  await core.signIn();
  await core.refreshIncidents();
  core.selectIncident(EXERCISE);
  core.acceptDataNotice();
  expect(await core.join()).toEqual({ ok: true });
  await advance(6000);
}

describe('own coverage (FR-613)', () => {
  test('is read at most every 15 s and shown on the map', async () => {
    await join();
    expect(coverage()).toEqual([AREA]);

    const before = reads;
    await advance(60_000);
    expect(reads - before).toBeGreaterThanOrEqual(1);
    expect(reads - before).toBeLessThanOrEqual(4);
  });

  test('a failed read keeps the last answer: offline and a server error', async () => {
    await join();
    for (const error of [new NetworkError(), new GatewayError(503, 'server.unavailable')]) {
      answer = () => Promise.reject(error);
      await advance(60_000);
      expect(coverage()).toEqual([AREA]);
    }
  });

  test.each(['incident.disconnected', 'participation.terminal'])(
    'the refusal %s takes the coverage away (FR-1008, FR-1009)',
    async (reason) => {
      await join();
      answer = () => Promise.reject(new GatewayError(422, reason));
      await advance(60_000);
      expect(coverage()).toEqual([]);
    },
  );

  test('nothing is left after a check-out, also when an answer arrives late', async () => {
    await join();
    let release: (value: { items: OwnCoverageArea[] }) => void = () => {};
    answer = () => new Promise((resolve) => (release = resolve));
    await advance(60_000);

    await core.checkOut();
    await advance(60_000);
    release({ items: [AREA] });
    await advance(1000);
    expect(coverage()).toEqual([]);
  });

  test('a block takes the coverage away, also an answer already on its way (FR-1009)', async () => {
    await join();
    expect(coverage()).toEqual([AREA]);
    let release: (value: { items: OwnCoverageArea[] }) => void = () => {};
    answer = () => new Promise((resolve) => (release = resolve));
    await advance(20_000);

    blocked = true;
    await advance(120_000);
    expect(coverage()).toEqual([]);
    release({ items: [AREA] });
    await advance(1000);
    expect(coverage()).toEqual([]);
  });

  test.each(['test-remove', 'test-disconnect'])(
    'the purge of %s leaves no coverage (FR-319, FR-1008)',
    async (eventId) => {
      await join();
      expect(coverage()).toEqual([AREA]);
      expect(loopback.trigger(eventId)).toBe(true);
      await advance(60_000);
      expect(coverage()).toEqual([]);
    },
  );

  test('a report still being stored when the data goes does not bring the map back (FR-1009)', async () => {
    await join();
    expect((await core.startScan()).ok).toBe(true);
    await advance(20_000);
    expect(coverage()).toEqual([AREA]);

    holdView = true;
    await advance(35_000);
    expect(answerCheckedOut).toBeDefined(); // the view read is on its way

    holdWrite = true;
    location!.onSample({ lat: 31, lon: 35, accuracyM: 5, deviceTime: Date.now() });
    await advance(10);
    expect(holdWrite).toBe(false); // the report is waiting to be stored
    answerCheckedOut!();
    await advance(10);
    expect(coverage()).toEqual([]);
    releaseWrite();
    await advance(1); // at once: a later read of the view must not be what cleans up

    const map = core.stores.mapData.getSnapshot();
    expect(map.ownCoverage).toEqual([]);
    expect(map.taskArea).toBeNull();
    expect(map.searchArea).toBeNull();
    expect(map.ownTrack).toEqual([]);
  });
});

describe('a refused phone loses the incident data (FR-1009, #453)', () => {
  const map = () => core.stores.mapData.getSnapshot();
  const participating = () => {
    const p = core.stores.participation.getSnapshot();
    if (p.phase !== 'participating') throw new Error('not participating');
    return p;
  };
  const cachedView = async () =>
    (await memory.get<{ view: Record<string, unknown> }>('core.cache.participation'))!.view;

  test.each(['auth.user-blocked', 'user.blocked'])(
    '%s leaves no area, task, team or incident on screen or in storage, until unblocked',
    async (code) => {
      await join();
      expect(map().searchArea).not.toBeNull();
      expect(coverage()).toEqual([AREA]);

      refusalCode = code;
      blocked = true;
      await advance(120_000);

      expect(map().searchArea).toBeNull();
      expect(map().taskArea).toBeNull();
      expect(coverage()).toEqual([]);
      expect(participating().view.fieldDataAvailable).toBe(false);
      expect(participating().disconnect?.type).toBe('user-blocked');
      expect(core.stores.incidents.getSnapshot().items).toEqual([]);
      const view = await cachedView();
      expect(view['fieldDataAvailable']).toBe(false);
      expect(view['assignment']).toBeUndefined();
      expect(view['team']).toBeUndefined();
      expect(view['incident']).not.toHaveProperty('searchArea');
      const incidents = await memory.get<{ items: unknown[] }>('core.cache.incidents');
      expect(incidents!.items).toEqual([]);

      blocked = false;
      await advance(120_000);
      expect(participating().disconnect).toBeNull();
      expect(map().searchArea).not.toBeNull();
    },
  );

  test('a session ended by a block takes the data at once', async () => {
    await join();
    expect(map().searchArea).not.toBeNull();
    endSession('auth.user-blocked');
    await advance(1);
    expect(map().searchArea).toBeNull();
    expect(participating().disconnect?.type).toBe('user-blocked');
    expect((await cachedView())['fieldDataAvailable']).toBe(false);
  });

  test('a view already on its way does not bring the data back after a block', async () => {
    await join();
    let release: (() => void) | undefined;
    slowView = new Promise<void>((resolve) => (release = resolve));
    await advance(35_000); // a view read is waiting
    endSession('auth.user-blocked');
    await advance(1);
    release!();
    await advance(10);
    expect(map().searchArea).toBeNull();
    expect(participating().view.fieldDataAvailable).toBe(false);
    expect(participating().disconnect?.type).toBe('user-blocked');
  });

  test('a block stops collection, keeps unsent reports, and an unblock resumes (FR-113 AC 4)', async () => {
    await join();
    await core.enableLocation();
    expect((await core.startScan()).ok).toBe(true);
    await advance(20_000);
    const walk = async () => {
      location!.onSample({ lat: 31, lon: 35, accuracyM: 5, deviceTime: Date.now() });
      await advance(2000);
    };
    loopback.setNetworkAvailable(false);
    for (let i = 0; i < 5; i += 1) await walk();
    const buffered = core.stores.link.getSnapshot().bufferedCount;
    expect(buffered).toBeGreaterThan(0);

    refusalCode = 'auth.user-blocked';
    blocked = true;
    loopback.setNetworkAvailable(true);
    await advance(120_000);
    expect(core.stores.collection.getSnapshot().state).toBe('not-collecting');
    expect(core.stores.link.getSnapshot().bufferedCount).toBe(buffered);

    blocked = false;
    await advance(120_000);
    expect(core.stores.link.getSnapshot().bufferedCount).toBe(0);
    expect(core.stores.collection.getSnapshot().state).toBe('scanning');
  });

  test('an SOS refused by a block waits through the removal and is sent after the unblock', async () => {
    await join();
    refusalCode = 'auth.user-blocked';
    blocked = true;
    await advance(120_000);
    const sent = await core.sendPriority('sos');
    if (!sent.ok) throw new Error(sent.reasonCode);
    await advance(10_000);
    expect(core.stores.outbox.getSnapshot().events.map((e) => e.delivery)).toEqual(['pending']);

    expect(loopback.trigger('test-remove')).toBe(true); // what the server did when it saw the block
    blocked = false;
    await advance(120_000);
    expect(participating().disconnect?.type).toBe('participation-removed');
    expect(map().searchArea).toBeNull();
    expect(core.stores.outbox.getSnapshot().events.map((e) => e.delivery)).toEqual(['delivered']);
  });

  test('another 403 removes the areas and the cached data, which return when the server accepts again', async () => {
    await join();
    expect(map().searchArea).not.toBeNull();

    blocked = true;
    await advance(120_000);
    expect(map().searchArea).toBeNull();
    expect(map().taskArea).toBeNull();
    expect((await cachedView())['fieldDataAvailable']).toBe(false);
    expect(participating().disconnect).toBeNull();

    blocked = false;
    await advance(120_000);
    expect(map().searchArea).not.toBeNull();
  });
});
