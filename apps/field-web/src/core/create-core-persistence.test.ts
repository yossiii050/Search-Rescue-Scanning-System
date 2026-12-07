// @vitest-environment node
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { contractCheckedGateway } from '../test/contracts';
import { createCore } from './create-core';
import { demoFixture, replayTracks } from './fixture/demo-fixture';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import { IndexedDbStorage } from './platform/indexeddb-storage';
import { type Clock, systemClock } from './platform/clock';
import { createSettableSignal } from './platform/signals';
import { ReplayLocationProvider } from './location/replay-location-provider';
import { Uplink } from './engine/uplink';
import { FixtureSessionProvider, type SessionOutcome } from './session/session-provider';
import type { FieldCore, SessionUser } from './types';

const fixture = demoFixture();
const INCIDENT_ID = fixture.incidents[0]!.incident.incidentId;
const USER = {
  userId: fixture.user.userId,
  displayName: fixture.user.displayName,
  capabilities: fixture.user.capabilities,
};
const checkedGateways: ReturnType<typeof contractCheckedGateway>[] = [];
const cores: FieldCore[] = [];
let databaseNumber = 0;
let storage: IndexedDbStorage;
let loopback: LoopbackFieldGateway;
let visible: ReturnType<typeof createSettableSignal>;

beforeEach(() => {
  vi.useRealTimers();
  storage = new IndexedDbStorage(`core-cache-test-${++databaseNumber}`, new IDBFactory(), {
    persist: async () => true,
  });
  loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
  visible = createSettableSignal(true);
});

afterEach(() => {
  for (const checked of checkedGateways) expect(checked.issues).toEqual([]);
  checkedGateways.length = 0;
  for (const core of cores) core.dispose();
  cores.length = 0;
  loopback.dispose();
  vi.useRealTimers();
});

/** A Keycloak-like session: the page reload restores the signed-in user. */
class RestoringSession extends FixtureSessionProvider {
  constructor(private readonly restored: SessionUser | Promise<SessionUser>) {
    super(undefined);
  }
  async restore(): Promise<SessionOutcome> {
    return { kind: 'signed-in', user: await this.restored };
  }
}

/** The real clock, except that the session-restore wait (OQ-136) ends at once. */
const impatientClock: Clock = {
  ...systemClock,
  setTimeout: (callback, ms) => systemClock.setTimeout(callback, ms === 15_000 ? 0 : ms),
};

function newCore(
  restoredUser?: SessionUser | Promise<SessionUser>,
  clock: Clock = systemClock,
): FieldCore {
  const checked = contractCheckedGateway(loopback);
  checkedGateways.push(checked);
  const core = createCore({
    gateway: checked.gateway,
    ...(restoredUser ? { session: new RestoringSession(restoredUser) } : {}),
    storage,
    clock,
    location: new ReplayLocationProvider(replayTracks['lane-sweep']!, systemClock),
    visibility: visible,
    user: USER,
    random: () => 0.5,
  });
  cores.push(core);
  return core;
}

async function join(core: FieldCore): Promise<void> {
  await core.ready;
  await core.signIn();
  await core.refreshIncidents();
  core.selectIncident(INCIDENT_ID);
  core.acceptDataNotice();
  expect(await core.join()).toEqual({ ok: true });
}

describe('core cache recovery (S8-04)', () => {
  test('restores participation and incident cache after pulling the downlink first', async () => {
    const first = newCore();
    await join(first);
    const cachedBeforeReload = await storage.get('core.cache.incidents');
    expect(cachedBeforeReload).toMatchObject({ status: 'ready' });
    expect(
      (cachedBeforeReload as { items: { incidentId: string }[] }).items.map(
        (item) => item.incidentId,
      ),
    ).toContain(INCIDENT_ID);
    first.dispose();

    const reloaded = newCore();
    await reloaded.ready;
    expect(reloaded.stores.participation.getSnapshot()).toMatchObject({
      phase: 'participating',
      view: { participation: { incidentId: INCIDENT_ID }, fieldDataAvailable: true },
    });
    expect(reloaded.stores.incidents.getSnapshot().items.map((item) => item.incidentId)).toContain(
      INCIDENT_ID,
    );
    expect(reloaded.stores.downlink.getSnapshot().lastProcessedSeq).toBe(0);
  }, 15_000);

  test('an offline SOS is restored and delivered after recreating the core (S8-05 AC 1)', async () => {
    const first = newCore();
    await join(first);
    loopback.setNetworkAvailable(false);
    const sent = await first.sendPriority('sos', { text: 'Need help' });
    expect(sent.ok).toBe(true);
    if (!sent.ok) throw new Error('SOS was not queued');
    expect(first.stores.outbox.getSnapshot().events).toMatchObject([
      { eventId: sent.eventId, type: 'sos', delivery: 'pending' },
    ]);
    await vi.waitFor(() => expect(first.stores.link.getSnapshot().online).toBe(false));
    first.dispose();

    loopback.setNetworkAvailable(true);
    const reloaded = newCore();
    await reloaded.ready;
    await vi.waitFor(
      () =>
        expect(reloaded.stores.outbox.getSnapshot().events).toMatchObject([
          { eventId: sent.eventId, type: 'sos', delivery: 'delivered' },
        ]),
      { timeout: 5000 },
    );
    const deliveries = checkedGateways.flatMap((checked) =>
      checked.log
        .filter((message) => message.contract === 'PriorityEvent')
        .map((message) => (message.data as { eventId: string }).eventId),
    );
    expect(deliveries).toEqual([sent.eventId, sent.eventId]);
  }, 15_000);

  test('a purge received on startup is applied before cached incident details return', async () => {
    const first = newCore();
    await join(first);
    const initial = first.stores.participation.getSnapshot();
    expect(initial.phase).toBe('participating');
    if (initial.phase !== 'participating') throw new Error('join did not create a participation');
    const checked = contractCheckedGateway(loopback);
    checkedGateways.push(checked);
    const reportWriter = new Uplink({
      gateway: checked.gateway,
      clock: systemClock,
      storage,
      newId: () => '00000000-0000-4000-8000-000000000099',
      appVersion: 'test',
      onResult: () => undefined,
      onForbidden: () => undefined,
      onReachability: () => undefined,
      onChange: () => undefined,
    });
    await reportWriter.init();
    await reportWriter.add(initial.view.participation.participationId, {
      deviceTime: Date.parse('2026-12-08T08:00:00.000Z'),
      lat: 31.7767,
      lon: 35.2345,
      accuracyM: 4.2,
    });
    loopback.trigger('participation-removed');
    first.dispose();

    const reloaded = newCore();
    await reloaded.ready;
    const participation = reloaded.stores.participation.getSnapshot();
    expect(participation).toMatchObject({
      phase: 'participating',
      disconnect: { type: 'participation-removed' },
      view: {
        participation: { incidentId: INCIDENT_ID },
        incident: { incidentId: INCIDENT_ID },
        fieldDataAvailable: false,
      },
    });
    expect(
      reloaded.stores.incidents.getSnapshot().items.map((item) => item.incidentId),
    ).not.toContain(INCIDENT_ID);
    expect(reloaded.stores.link.getSnapshot().bufferedCount).toBe(1);
    expect(await storage.entries('telemetry.report.')).toHaveLength(1);
    expect(reloaded.stores.downlink.getSnapshot().lastProcessedSeq).toBe(1);
  }, 15_000);

  test('another user signing in on the phone does not take over the cached device state (OQ-136)', async () => {
    const first = newCore(USER);
    await join(first);
    loopback.setNetworkAvailable(false);
    expect((await first.sendPriority('sos', { text: 'Need help' })).ok).toBe(true);
    await vi.waitFor(() => expect(first.stores.link.getSnapshot().online).toBe(false));
    first.dispose();
    const sourceId = await storage.get('device.sourceId');

    const sameUser = newCore(USER);
    await sameUser.ready;
    expect(sameUser.stores.participation.getSnapshot().phase).toBe('participating');
    expect(sameUser.stores.outbox.getSnapshot().events).toHaveLength(1);
    sameUser.dispose();

    const otherUser = newCore({ ...USER, userId: '00000000-0000-4000-8000-0000000000b2' });
    await otherUser.ready;
    expect(otherUser.stores.participation.getSnapshot().phase).not.toBe('participating');
    expect(otherUser.stores.outbox.getSnapshot().events).toEqual([]);
    expect(await storage.get('core.cache.participation')).not.toMatchObject({
      phase: 'participating',
    });
    expect(await storage.get('device.sourceId')).toBe(sourceId);
  }, 15_000);

  test('a session restore slower than the wait does not hand the cached state to another user (OQ-136)', async () => {
    const first = newCore(USER);
    await join(first);
    first.dispose();

    let restoreOther: (user: SessionUser) => void = () => undefined;
    const late = newCore(
      new Promise<SessionUser>((resolve) => {
        restoreOther = resolve;
      }),
      impatientClock,
    );
    await late.ready;
    restoreOther({ ...USER, userId: '00000000-0000-4000-8000-0000000000b2' });
    await vi.waitFor(() => expect(late.stores.session.getSnapshot().status).toBe('signed-in'));
    expect(await storage.get('core.cache.owner')).toBe(USER.userId);
    late.dispose();

    const next = newCore({ ...USER, userId: '00000000-0000-4000-8000-0000000000b2' });
    await next.ready;
    expect(next.stores.participation.getSnapshot().phase).not.toBe('participating');
  }, 15_000);
});
