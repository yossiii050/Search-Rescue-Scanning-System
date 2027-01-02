// @vitest-environment node
// The core end to end on the loopback gateway and the field fixture (sprint-08.md §5 steps 4 to 13), with every
// message the core produces or consumes validated against contracts/schemas (S8-02 AC 2).
import type { LocationReport, PriorityEvent } from '@sar/contracts';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { contractCheckedGateway } from '../test/contracts';
import { type ServerUnderTest, serverUnderTest } from '../test/server-under-test';
import { createCore } from './create-core';
import { demoFixture, replayTracks } from './fixture/demo-fixture';
import { type FieldDownlink, GatewayError, NetworkError } from './gateway/field-gateway';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import { ReplayLocationProvider } from './location/replay-location-provider';
import { createMemoryDevice } from './platform/device';
import { systemClock } from './platform/clock';
import { createMemoryStorage } from './platform/storage';
import { liveScanningMs } from './selectors';
import { createSettableSignal } from './platform/signals';
import type { FieldCore } from './types';

const fixture = demoFixture();
const USER = { userId: 'u1', displayName: 'Noa Levi', capabilities: fixture.user.capabilities };
const EXERCISE = fixture.incidents[0]!.incident.incidentId;
const DEMOBILIZING = fixture.incidents[1]!.incident.incidentId;

let loopback: LoopbackFieldGateway;
let server: ServerUnderTest;
let checked: ReturnType<typeof contractCheckedGateway>;
let core: FieldCore;
let visible: ReturnType<typeof createSettableSignal>;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-07T08:00:00.000Z') });
  loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
  // The loopback itself, or HTTP against a mocked server in front of it (create-core.http.test.ts, S8-12 AC 1).
  server = serverUnderTest(loopback);
  checked = contractCheckedGateway(server.gateway);
  visible = createSettableSignal(true);
  core = createCore({
    gateway: checked.gateway,
    ...server.coreOptions,
    clock: systemClock,
    location: new ReplayLocationProvider(replayTracks['lane-sweep']!, systemClock),
    visibility: visible,
    user: { userId: 'u1', displayName: 'Noa Levi', capabilities: fixture.user.capabilities },
    random: () => 0.5,
  });
});

afterEach(() => {
  // S8-02 AC 2: every message produced or consumed in every test validates against contracts/schemas.
  expect(checked.issues).toEqual([]);
  expect(server.issues).toEqual([]);
  core.dispose();
  server.dispose();
  loopback.dispose();
  vi.useRealTimers();
});

const s = () => ({
  session: core.stores.session.getSnapshot(),
  incidents: core.stores.incidents.getSnapshot(),
  participation: core.stores.participation.getSnapshot(),
  collection: core.stores.collection.getSnapshot(),
  link: core.stores.link.getSnapshot(),
  outbox: core.stores.outbox.getSnapshot(),
  downlink: core.stores.downlink.getSnapshot(),
  map: core.stores.mapData.getSnapshot(),
  readiness: core.stores.readiness.getSnapshot(),
});
const inbound = (type: string) =>
  checked.log.filter(
    (m) => m.contract === 'DownlinkMessage' && (m.data as { type: string }).type === type,
  );
const participationId = () => {
  const p = core.stores.participation.getSnapshot();
  return p.phase === 'participating' ? p.view.participation.participationId : '';
};
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function joinExercise(): Promise<void> {
  await core.signIn();
  await core.refreshIncidents();
  core.selectIncident(EXERCISE);
  core.acceptDataNotice();
  expect(await core.join()).toEqual({ ok: true });
}

async function scanning(): Promise<void> {
  await joinExercise();
  await advance(6000); // task assignment arrives
  expect(await core.startScan()).toEqual({ ok: true });
  await advance(12_000);
}

describe('resume after a restart (ICD-004 §1.21 myParticipation)', () => {
  test('a fresh core on the same server resumes the active participation instead of staying behind already-active', async () => {
    await joinExercise();
    const id = participationId();
    const restarted = createCore({
      gateway: checked.gateway,
      ...server.coreOptions,
      clock: systemClock,
      visibility: visible,
      user: USER,
      random: () => 0.5,
    });
    try {
      await restarted.signIn();
      expect(restarted.stores.participation.getSnapshot().phase).toBe('browsing');
      await restarted.refreshIncidents();
      const p = restarted.stores.participation.getSnapshot();
      expect(p.phase === 'participating' && p.view.participation.participationId).toBe(id);
      expect(restarted.stores.incidents.getSnapshot().status).toBe('ready');
    } finally {
      restarted.dispose();
    }
  });
});

describe('join (demo steps 4 and 5)', () => {
  test('incidents, notice, join: joined with the task area and search area', async () => {
    expect(s().session.status).toBe('signed-out');
    await core.signIn();
    expect(s().session).toMatchObject({ status: 'signed-in', user: { displayName: 'Noa Levi' } });
    await core.refreshIncidents();
    expect(s().incidents.items.map((i) => [i.incidentId, i.acceptingJoins])).toEqual([
      [EXERCISE, true],
      [DEMOBILIZING, false],
    ]);

    core.selectIncident(DEMOBILIZING);
    core.acceptDataNotice();
    expect(await core.join()).toEqual({ ok: false, reasonCode: 'incident.not-accepting-joins' });

    core.selectIncident(EXERCISE);
    expect(await core.join()).toEqual({ ok: false, reasonCode: 'join.data-notice-required' });
    core.acceptDataNotice();
    expect(await core.join()).toEqual({ ok: true });
    const p = s().participation;
    expect(p.phase === 'participating' && p.view.participation.state).toBe('joined');
    expect(s().map.searchArea?.shape).toEqual({ type: 'circle', radiusM: 1000 });

    await advance(6000); // the assignment, then the notification that makes the core read the view again
    const after = s().participation;
    expect(after.phase === 'participating' && after.view.assignment?.taskName).toBe(
      'North grove, lane sweep',
    );
    expect(s().map.taskArea).toMatchObject({ sweepWidthM: 20 });
    expect(s().downlink.toasts.map((t) => [t.kind, t.code])).toEqual([
      ['field-notification', 'team-changed'],
    ]);
    expect(checked.issues).toEqual([]);
  });

  test('a join without the network fails and keeps the request id for the retry', async () => {
    await core.signIn();
    await core.refreshIncidents();
    core.selectIncident(EXERCISE);
    core.acceptDataNotice();
    loopback.setNetworkAvailable(false);
    expect(await core.join()).toEqual({ ok: false, reasonCode: 'network.unavailable' });
    expect(s().link.online).toBe(false);
    loopback.setNetworkAvailable(true);
    expect(await core.join()).toEqual({ ok: true });
  });
});

describe('scanning (demo steps 7 to 9)', () => {
  test('own position, track, and uploads; collection follows the participation state (FR-515)', async () => {
    await joinExercise();
    await advance(5000);
    expect(s().collection).toMatchObject({ state: 'not-collecting', location: 'ok' });
    expect(s().map.ownPosition).not.toBeNull();
    expect(s().link.bufferedCount).toBe(0); // joined: position shown, nothing collected

    await core.startScan();
    await advance(11_000);
    expect(s().collection.state).toBe('scanning');
    expect(s().collection.mode).toBe('scanning');
    expect(s().map.ownTrack[0]!.length).toBeGreaterThan(3);
    expect(s().link.lastUploadAt).not.toBeNull();
    expect(loopback.state.getSnapshot().acceptedReports).toBeGreaterThan(3);
    expect(s().collection.distanceM).toBeGreaterThan(0);

    await core.pause();
    const buffered = loopback.state.getSnapshot().acceptedReports + s().link.bufferedCount;
    await advance(20_000);
    expect(s().collection.state).toBe('paused');
    expect(loopback.state.getSnapshot().acceptedReports).toBe(buffered);
    await core.resume();
    await advance(10_000);
    expect(s().map.ownTrack).toHaveLength(2); // no line across the pause
    expect(checked.issues).toEqual([]);
  });

  test('offline: reports are saved locally and sent after reconnection (demo step 8)', async () => {
    await scanning();
    loopback.setNetworkAvailable(false);
    await advance(30_000);
    expect(s().link.online).toBe(false);
    expect(s().link.bufferedCount).toBeGreaterThan(10);
    loopback.setNetworkAvailable(true);
    await advance(60_000);
    expect(s().link).toMatchObject({ online: true, bufferedCount: expect.any(Number) });
    expect(s().link.bufferedCount).toBeLessThan(5);
    const batches = checked.log.filter((m) => m.contract === 'LocationBatch');
    const seqs = batches.flatMap((m) =>
      (m.data as { reports: { seq: number }[] }).reports.map((r) => r.seq),
    );
    expect(new Set(seqs).size).toBe(Math.max(...seqs) + 1); // every seq sent, none lost
    expect(checked.issues).toEqual([]);
  });

  test('a hidden page records nothing and shows how long tracking stopped (demo step 9)', async () => {
    await scanning();
    visible.set(false);
    await advance(30_000);
    visible.set(true);
    expect(s().collection.hiddenTime).toMatchObject({ hiddenMs: 30_000 });
    core.dismissHiddenTimeNotice();
    expect(s().collection.hiddenTime).toBeNull();
    await advance(5000);
    expect(s().map.ownTrack.length).toBe(2);
  });
});

describe('critical actions (demo step 10)', () => {
  test('SOS: pending, delivered, details sent, cancel as false alarm, resolved', async () => {
    await scanning();
    const sent = await core.sendPriority('sos');
    expect(sent.ok).toBe(true);
    const eventId = sent.ok ? sent.eventId : '';
    expect(s().outbox.events.at(-1)).toMatchObject({ eventId, type: 'sos', delivery: 'pending' });
    await advance(0);
    expect(s().outbox.events.at(-1)).toMatchObject({ delivery: 'delivered' });

    expect(core.addPriorityText(eventId, 'Twisted ankle near the pines')).toEqual({ ok: true });
    const detail = {
      text: 'Twisted ankle near the pines',
      addedAt: expect.any(String),
      eventId: expect.any(String),
    };
    expect(s().outbox.events.at(-1)?.details).toEqual([{ ...detail, delivery: 'pending' }]);
    await advance(0);
    expect(s().outbox.events.at(-1)?.details).toEqual([{ ...detail, delivery: 'sent' }]);

    expect(await core.cancelAsFalseAlarm(eventId)).toEqual({ ok: true });
    expect(s().outbox.events.at(-1)?.cancellation?.delivery).toBe('pending');
    // Over HTTP the field hub brings the resolution at once, so its 5 s toast may be gone after 8 s: record it.
    const toastKinds = new Set<string>();
    const stopToasts = core.stores.downlink.subscribe(() => {
      for (const t of s().downlink.toasts) toastKinds.add(t.kind);
    });
    await advance(8000);
    stopToasts();
    const view = s().outbox.events.at(-1)!;
    expect(view.cancellation?.delivery).toBe('delivered');
    expect(view.resolution?.cause).toBe('false-alarm');
    expect(toastKinds.has('priority-event-resolved')).toBe(true);
    expect(await core.cancelAsFalseAlarm(eventId)).toEqual({
      ok: false,
      reasonCode: 'command.not-allowed',
    });
    expect(checked.issues).toEqual([]);
  });

  test('an SOS sent offline stays pending and is delivered with the same eventId later', async () => {
    await scanning();
    loopback.setNetworkAvailable(false);
    const sent = await core.sendPriority('sos', { text: 'Need help' });
    await advance(10_000);
    expect(s().outbox.events.at(-1)?.delivery).toBe('pending');
    loopback.setNetworkAvailable(true);
    await advance(70_000);
    expect(s().outbox.events.at(-1)).toMatchObject({
      delivery: 'delivered',
      details: [{ text: 'Need help', delivery: 'sent' }],
    });
    const ids = checked.log
      .filter((m) => m.contract === 'PriorityEvent')
      .map((m) => (m.data as { eventId: string }).eventId);
    expect(new Set(ids)).toEqual(new Set([sent.ok ? sent.eventId : '']));
  });

  test('S16-05, FR-806 AC 3: a text added after a sent text goes out as its own event', async () => {
    await scanning();
    const sent = await core.sendPriority('critical-finding', { text: 'Backpack by the well' });
    await advance(0);
    const eventId = sent.ok ? sent.eventId : '';
    expect(core.addPriorityText(eventId, 'Blue, with a red strap')).toEqual({ ok: true });
    await advance(0);
    expect(s().outbox.events).toHaveLength(1); // it is part of the event, not another one
    expect(s().outbox.events.at(-1)).toMatchObject({
      delivery: 'delivered',
      details: [
        { text: 'Backpack by the well', delivery: 'sent' },
        { text: 'Blue, with a red strap', delivery: 'sent' },
      ],
    });
    const sentEvents = checked.log
      .filter((m) => m.contract === 'PriorityEvent')
      .map((m) => m.data as { type: string; payload?: unknown });
    expect(sentEvents.at(-1)).toMatchObject({
      type: 'priority-event-details',
      payload: { detailsForEventId: eventId, text: 'Blue, with a red strap' },
    });
    expect(core.addPriorityText(eventId, '   ')).toEqual({
      ok: false,
      reasonCode: 'command.not-allowed',
    });
  });

  test('S16-05: a text added offline is queued and sent after its event', async () => {
    await scanning();
    loopback.setNetworkAvailable(false);
    const sent = await core.sendPriority('sos');
    const eventId = sent.ok ? sent.eventId : '';
    expect(core.addPriorityText(eventId, 'Behind the ridge')).toEqual({ ok: true });
    await advance(10_000);
    expect(s().outbox.events.at(-1)?.details).toMatchObject([{ delivery: 'pending' }]);

    const before = checked.log.length;
    loopback.setNetworkAvailable(true);
    await advance(70_000);
    expect(s().outbox.events.at(-1)?.details).toMatchObject([{ delivery: 'sent' }]);
    const types = checked.log
      .slice(before)
      .filter((m) => m.contract === 'PriorityEvent')
      .map((m) => (m.data as { type: string }).type);
    expect(types.indexOf('sos')).toBeLessThan(types.indexOf('priority-event-details'));
    expect(checked.issues).toEqual([]);
  });

  test('the dev resolution clears an open SOS', async () => {
    await scanning();
    await core.sendPriority('sos');
    await advance(0);
    loopback.trigger('sos-resolved');
    await advance(6000);
    expect(s().outbox.events.at(-1)?.resolution?.cause).toBe('resolved');
  });
});

describe('downlink (demo steps 11 to 13)', () => {
  test('a critical broadcast takes over until acknowledged; unknown types do not stall the queue', async () => {
    await scanning();
    loopback.trigger('unknown-type');
    loopback.trigger('critical-broadcast');
    await advance(6000);
    const takeover = s().downlink.takeover;
    expect(takeover).toHaveLength(1);
    expect(takeover[0]).toMatchObject({
      kind: 'critical-broadcast',
      templateCode: 'search-ended-return',
    });
    expect(s().downlink.toasts).toEqual([]); // never over a takeover
    expect(s().downlink.lastProcessedSeq).toBe(3);

    expect(await core.acknowledge(takeover[0]!.messageId)).toEqual({ ok: true });
    expect(s().downlink.takeover).toEqual([]);
    // The team-changed toast of the assignment expired before; the unknown type shows now.
    expect(s().downlink.toasts.map((t) => t.kind)).toEqual(['unknown']);
    await advance(100);
    expect(loopback.userAcknowledged(participationId())).toEqual([takeover[0]!.messageId]);
    await advance(5000); // 5 s per toast
    expect(s().downlink.toasts.map((t) => t.kind)).not.toContain('unknown');
    expect(checked.log.some((m) => m.contract === 'unknown-downlink-type')).toBe(true);
    expect(checked.issues).toEqual([]);
  });

  test('check-out: pending, then confirmed with a summary and purged incident data (FR-317)', async () => {
    await scanning();
    loopback.setNetworkAvailable(false);
    await advance(10_000);
    expect(await core.checkOut('partially-completed')).toEqual({ ok: true });
    const pending = s().participation;
    expect(pending.phase === 'participating' && pending.checkOut).toMatchObject({
      status: 'pending',
      taskOutcome: 'partially-completed',
      delivered: false,
    });
    expect(s().collection.state).toBe('not-collecting');
    loopback.setNetworkAvailable(true);
    await advance(30_000);
    const done = s().participation;
    expect(done.phase).toBe('checked-out');
    expect(done.phase === 'checked-out' && done.summary).toMatchObject({
      kind: 'checked-out',
      taskOutcome: 'partially-completed',
      unsentReports: 0,
    });
    expect(s().map).toMatchObject({
      ownTrack: [],
      taskArea: null,
      searchArea: null,
      ownPosition: null,
    });
    expect(s().link.bufferedCount).toBe(0);
    // FR-317 AC 3: every buffered report was uploaded before the check-out was sent.
    const order = checked.log.filter((m) => m.direction === 'out').map((m) => m.contract);
    expect(order.lastIndexOf('LocationBatch')).toBeLessThan(order.lastIndexOf('PriorityEvent'));
    core.finishCheckOut();
    expect(s().participation.phase).toBe('browsing');
    expect(checked.issues).toEqual([]);
  });

  test('participation-removed purges first and keeps check-out and critical actions (FR-1008 AC 3)', async () => {
    await scanning();
    loopback.trigger('participation-removed');
    loopback.trigger('critical-broadcast');
    await advance(6000);
    const p = s().participation;
    expect(p.phase === 'participating' && p.disconnect?.type).toBe('participation-removed');
    expect(p.phase === 'participating' && p.view).toMatchObject({
      fieldDataAvailable: false,
      incident: { incidentId: EXERCISE, mode: 'exercise' },
    });
    expect(s().map.taskArea).toBeNull();
    expect(s().downlink.fieldDataAvailable).toBe(false);
    expect(s().collection.state).toBe('not-collecting');
    // FR-1009: the incident is gone from the cached list too.
    expect(s().incidents.items.map((i) => i.incidentId)).not.toContain(EXERCISE);
    expect(inbound('participation-removed')).toHaveLength(1); // validated as a DownlinkMessage
    expect((await core.sendPriority('sos')).ok).toBe(true);
    expect(await core.checkOut()).toEqual({ ok: true });
    await advance(5000);
  });

  test('an incident-wide disconnect switches to safety tracking', async () => {
    await scanning();
    await core.pause();
    loopback.trigger('incident-disconnect');
    await advance(6000);
    expect(s().collection).toMatchObject({ mode: 'safety', state: 'safety' });
    const before = loopback.state.getSnapshot().acceptedReports;
    await advance(12_000);
    expect(loopback.state.getSnapshot().acceptedReports).toBeGreaterThan(before);
    expect(inbound('incident-disconnect')).toHaveLength(1); // validated as a DownlinkMessage
    expect(s().incidents.items.map((i) => i.incidentId)).not.toContain(EXERCISE);
  });
});

describe('preconditions', () => {
  test('commands outside their state are rejected with a code, never thrown', async () => {
    expect(await core.join()).toEqual({ ok: false, reasonCode: 'command.not-allowed' });
    expect(await core.startScan()).toEqual({ ok: false, reasonCode: 'command.not-allowed' });
    expect((await core.sendPriority('sos')).ok).toBe(false);
    expect(await core.checkOut()).toEqual({ ok: false, reasonCode: 'command.not-allowed' });
    await joinExercise();
    expect(await core.signOut()).toEqual({ ok: false, reasonCode: 'session.check-out-first' });
    expect(await core.cancelJoin()).toEqual({ ok: false, reasonCode: 'command.not-allowed' });
  });

  test('a pending request can be cancelled; it ends as request-cancelled', async () => {
    loopback.setJoinAnswer('pending-approval');
    await joinExercise();
    expect((await core.sendPriority('sos')).ok).toBe(false); // FR-806 AC 2: from Awaiting team only
    expect(await core.cancelJoin()).toEqual({ ok: true });
    await advance(7000);
    const p = s().participation;
    expect(p.phase === 'checked-out' && p.summary.kind).toBe('request-cancelled');
  });

  test('an approved request moves from pending-approval to joined', async () => {
    loopback.setJoinAnswer('pending-approval');
    await joinExercise();
    loopback.trigger('approve-join');
    await advance(6000);
    const p = s().participation;
    expect(p.phase === 'participating' && p.view.participation.state).toBe('joined');
  });

  test('a check-out the server rejects as ended ends the participation on the phone (OQ-094)', async () => {
    core.dispose();
    checked = contractCheckedGateway(server.gateway);
    const ended = checked.gateway;
    core = createCore({
      gateway: {
        ...ended,
        sendPriorityEvent: async (event) => {
          if (event.type === 'check-out') throw new GatewayError(403, 'participation.ended');
          return ended.sendPriorityEvent(event);
        },
      },
      clock: systemClock,
      user: { userId: 'u1', displayName: 'Noa Levi', capabilities: fixture.user.capabilities },
    });
    await joinExercise();
    expect(await core.checkOut()).toEqual({ ok: true });
    await advance(100);
    const p = s().participation;
    expect(p.phase === 'checked-out' && p.summary.kind).toBe('checked-out');
  });
});

describe('downlink config (ICD-001 §5: intervals never hard-coded)', () => {
  test('nothing is collected before a downlink brings the config', async () => {
    core.dispose();
    let hold = true;
    let withheld: FieldDownlink['config'];
    // Withholds the config of the downlinks until released, then delivers it once (as a server would).
    const release = (downlink: FieldDownlink): FieldDownlink => {
      const rest: FieldDownlink = { ...downlink };
      delete (rest as { config?: unknown }).config;
      if (hold) {
        withheld = downlink.config ?? withheld;
        return rest;
      }
      const config = downlink.config ?? withheld;
      withheld = undefined;
      return config ? { ...rest, config } : rest;
    };
    const inner = checked.gateway;
    core = createCore({
      gateway: {
        ...inner,
        pullDownlink: async (id, after) => release(await inner.pullDownlink(id, after)),
        uploadBatch: async (batch) => {
          const result = await inner.uploadBatch(batch);
          return { ...result, downlink: release(result.downlink) };
        },
      },
      clock: systemClock,
      location: new ReplayLocationProvider(replayTracks['lane-sweep']!, systemClock),
      user: USER,
    });
    await joinExercise();
    await advance(6000);
    expect(s().collection.config).toBeNull();
    expect(await core.startScan()).toEqual({ ok: true });
    await advance(12_000);
    expect(s().collection).toMatchObject({
      mode: 'scanning',
      state: 'not-collecting',
      config: null,
    });
    expect(s().collection.settling).toBe(false);
    expect(s().link.bufferedCount).toBe(0);
    expect(s().map).toMatchObject({ ownTrack: [], lowAccuracyThresholdM: null });
    expect(s().map.ownPosition?.lowAccuracy).toBe(false);

    hold = false;
    await advance(12_000);
    expect(s().collection.state).toBe('scanning');
    expect(s().collection.config).toMatchObject({ samplingIntervalSec: 2, uploadIntervalSec: 5 });
    expect(s().map.lowAccuracyThresholdM).toBe(20);
    expect(loopback.state.getSnapshot().acceptedReports).toBeGreaterThan(0);
  });

  test('the config ends with the participation', async () => {
    await scanning();
    expect(s().collection.config).not.toBeNull();
    await core.checkOut();
    await advance(10_000);
    expect(s().participation.phase).toBe('checked-out');
    expect(s().collection).toMatchObject({ config: null, mode: null });
  });
});

describe('readiness (inputs of the readiness check)', () => {
  test('fed by the device adapters and the location source; an unknown battery stays null', async () => {
    core.dispose();
    const device = createMemoryDevice({ locationPermission: 'prompt' });
    core = createCore({
      gateway: checked.gateway,
      clock: systemClock,
      location: new ReplayLocationProvider(replayTracks['lane-sweep']!, systemClock),
      device,
      user: USER,
    });
    expect(s().readiness).toEqual({
      locationPermission: 'prompt',
      positionFix: false,
      accuracyM: null,
      wakeLock: 'unsupported',
      standalone: false,
      soundEnabled: false,
      batteryLevel: null,
      appKeepOpenAcknowledged: false,
      // No server time seen yet: no clock warning (S9-07).
      clockSkewSec: null,
    });
    expect(await core.enableLocation()).toEqual({ ok: true });
    await advance(2000);
    expect(s().readiness).toMatchObject({
      locationPermission: 'granted',
      positionFix: true,
      accuracyM: expect.any(Number),
    });
    device.wakeLock.set('active');
    device.standalone.set(true);
    device.battery.set(64);
    expect(s().readiness).toMatchObject({ wakeLock: 'active', standalone: true, batteryLevel: 64 });
    expect(core.acknowledgeKeepOpen()).toEqual({ ok: true });

    device.toneResult = false;
    expect(await core.enableSound()).toEqual({ ok: false, reasonCode: 'sound.unavailable' });
    expect(s().readiness.soundEnabled).toBe(false);
    device.toneResult = true;
    expect(await core.enableSound()).toEqual({ ok: true });
    expect(s().readiness).toMatchObject({ soundEnabled: true, appKeepOpenAcknowledged: true });
    expect(device.tonesPlayed).toBe(2);
  });

  test('enableLocation without a location source is rejected', async () => {
    core.dispose();
    core = createCore({ gateway: checked.gateway, clock: systemClock, user: USER });
    expect(await core.enableLocation()).toEqual({ ok: false, reasonCode: 'command.not-allowed' });
  });
});

describe('time and track (map and screen helpers)', () => {
  test('core.now() is the core clock and liveScanningMs uses it', async () => {
    await scanning();
    expect(core.now()).toBe(Date.now());
    const c = s().collection;
    expect(c.scanningSince).not.toBeNull();
    expect(liveScanningMs(c, core.now())).toBe(
      c.scanningMs + core.now() - Date.parse(c.scanningSince!),
    );
    await core.pause();
    const paused = s().collection;
    expect(paused.scanningSince).toBeNull();
    expect(liveScanningMs(paused, core.now() + 60_000)).toBe(paused.scanningMs);
  });

  test('trackVersion grows with every track change; earlier segments keep their identity', async () => {
    await scanning();
    expect(s().map.trackVersion).toBeGreaterThan(0);
    await core.pause();
    await advance(3000);
    await core.resume();
    await advance(8000);
    const map = s().map;
    expect(map.ownTrack).toHaveLength(2);
    await advance(4000);
    expect(s().map.trackVersion).toBeGreaterThan(map.trackVersion);
    expect(s().map.ownTrack[0]).toBe(map.ownTrack[0]);
    const beforeCheckOut = s().map.trackVersion;
    await core.checkOut();
    await advance(10_000);
    expect(s().map.ownTrack).toEqual([]);
    expect(s().map.trackVersion).toBeGreaterThan(beforeCheckOut);
  });
});

describe('session and mode', () => {
  test('a 401 ends the session as expired; signing in again restores it', async () => {
    core.dispose();
    let unauthenticated = true;
    const inner = checked.gateway;
    core = createCore({
      gateway: {
        ...inner,
        listIncidents: async () => {
          if (unauthenticated) throw new GatewayError(401, 'auth.unauthenticated');
          return inner.listIncidents();
        },
      },
      clock: systemClock,
      user: USER,
    });
    expect(await core.signIn({ register: true })).toEqual({ ok: true });
    expect(await core.refreshIncidents()).toEqual({
      ok: false,
      reasonCode: 'auth.unauthenticated',
    });
    expect(s().session).toEqual({
      status: 'expired',
      reasonCode: 'auth.unauthenticated',
      user: USER,
    });
    expect(await core.refreshIncidents()).toEqual({ ok: false, reasonCode: 'command.not-allowed' });
    unauthenticated = false;
    await core.signIn();
    expect(s().session.status).toBe('signed-in');
    expect(await core.refreshIncidents()).toEqual({ ok: true });
  });

  test('an expired session keeps the critical actions while participating (FR-806 AC 2)', async () => {
    core.dispose();
    let unauthenticated = false;
    const inner = checked.gateway;
    core = createCore({
      gateway: {
        ...inner,
        listIncidents: async () => {
          if (unauthenticated) throw new GatewayError(401, 'auth.unauthenticated');
          return inner.listIncidents();
        },
      },
      clock: systemClock,
      user: USER,
    });
    await joinExercise();
    unauthenticated = true;
    await core.refreshIncidents();
    expect(s().session.status).toBe('expired');
    const sent = await core.sendPriority('sos');
    expect(sent.ok).toBe(true);
    expect(s().outbox.events.map((e) => e.type)).toContain('sos');
    expect(await core.join()).toEqual({ ok: false, reasonCode: 'command.not-allowed' });
  });

  test('the incident mode is never guessed: undefined until the list or the view gives it', async () => {
    core.dispose();
    let failView = true;
    const inner = checked.gateway;
    core = createCore({
      gateway: {
        ...inner,
        getParticipation: async (id) => {
          if (failView) throw new NetworkError();
          return inner.getParticipation(id);
        },
      },
      clock: systemClock,
      user: USER,
    });
    await core.signIn();
    core.selectIncident(EXERCISE); // the incident list was not loaded
    core.acceptDataNotice();
    expect(await core.join()).toEqual({ ok: true });
    const before = s().participation;
    expect(before.phase).toBe('participating');
    expect(before.phase === 'participating' ? before.view.incident.mode : 'x').toBeUndefined();
    failView = false;
    await advance(6000);
    const after = s().participation;
    expect(after.phase === 'participating' && after.view.incident.mode).toBe('exercise');
  });
});

describe('battery reporting (FR-510)', () => {
  function buildCore(
    device: ReturnType<typeof createMemoryDevice>,
    storage = createMemoryStorage(),
  ) {
    const sent: PriorityEvent[] = [];
    const batches: LocationReport[] = [];
    const inner = checked.gateway;
    const built = createCore({
      gateway: {
        ...inner,
        uploadBatch: async (batch) => {
          batches.push(...batch.reports);
          return inner.uploadBatch(batch);
        },
        sendPriorityEvent: async (event) => {
          sent.push(event);
          return inner.sendPriorityEvent(event);
        },
      },
      clock: systemClock,
      location: new ReplayLocationProvider(replayTracks['lane-sweep']!, systemClock),
      visibility: visible,
      device,
      storage,
      user: USER,
    });
    return { core: built, sent, batches };
  }

  async function joinWithBattery(
    level: number | null,
    charging: boolean | null,
    storage = createMemoryStorage(),
  ) {
    core.dispose();
    const device = createMemoryDevice({ battery: level, charging });
    const built = buildCore(device, storage);
    core = built.core;
    await joinExercise();
    await core.startScan();
    await advance(60_000);
    return { device, sent: built.sent, batches: built.batches };
  }

  const critical = (sent: PriorityEvent[]) => sent.filter((e) => e.type === 'battery-critical');

  test('reports carry the level and the charging state the platform tells', async () => {
    const { batches, sent } = await joinWithBattery(64, false);
    expect(batches.length).toBeGreaterThan(0);
    expect(batches.at(-1)).toMatchObject({ batteryPct: 64, isCharging: false });
    expect(critical(sent)).toEqual([]);
  });

  test('crossing the critical threshold sends one event, and again only after it recovered', async () => {
    const { device, sent } = await joinWithBattery(40, false);
    const threshold = s().collection.config!.criticalBatteryPct;
    device.battery.set(threshold);
    await advance(30_000);
    device.battery.set(threshold - 1);
    await advance(30_000);
    expect(critical(sent)).toHaveLength(1);
    expect(critical(sent)[0]).toMatchObject({ batteryPct: threshold });

    device.battery.set(threshold + 20);
    device.battery.set(threshold - 2);
    await advance(30_000);
    expect(critical(sent)).toHaveLength(2);
  });

  test('charging clears the state, so unplugging at a critical level sends the event again', async () => {
    const { device, sent } = await joinWithBattery(40, false);
    const threshold = s().collection.config!.criticalBatteryPct;
    device.battery.set(threshold);
    await advance(30_000);
    device.charging.set(true);
    await advance(30_000);
    expect(critical(sent)).toHaveLength(1);
    device.charging.set(false);
    await advance(30_000);
    expect(critical(sent)).toHaveLength(2);
  });

  test('a reload with the level still critical sends nothing again', async () => {
    const storage = createMemoryStorage();
    const first = await joinWithBattery(40, false, storage);
    first.device.battery.set(s().collection.config!.criticalBatteryPct);
    await advance(30_000);
    expect(critical(first.sent)).toHaveLength(1);

    core.dispose();
    const { core: reloaded, sent } = buildCore(
      createMemoryDevice({ battery: 3, charging: false }),
      storage,
    );
    core = reloaded;
    await core.ready;
    await advance(60_000);
    expect(s().participation.phase).toBe('participating');
    expect(critical(sent)).toEqual([]);
  });

  test('a platform that tells no battery reports none', async () => {
    const { batches, sent } = await joinWithBattery(null, null);
    expect(batches.length).toBeGreaterThan(0);
    expect(batches.at(-1)).not.toHaveProperty('batteryPct');
    expect(batches.at(-1)).not.toHaveProperty('isCharging');
    expect(critical(sent)).toEqual([]);
  });
});
