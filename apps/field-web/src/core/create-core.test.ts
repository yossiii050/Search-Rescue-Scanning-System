// @vitest-environment node
// The core end to end on the loopback gateway and the field fixture (sprint-08.md §5 steps 4 to 13), with every
// message the core produces or consumes validated against contracts/schemas (S8-02 AC 2).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { contractCheckedGateway } from '../test/contracts';
import { createCore } from './create-core';
import { demoFixture, replayTracks } from './fixture/demo-fixture';
import { GatewayError } from './gateway/field-gateway';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import { FixtureLocationFeed } from './location/fixture-location-feed';
import { systemClock } from './platform/clock';
import { createSettableSignal } from './platform/signals';
import type { FieldCore } from './types';

const fixture = demoFixture();
const EXERCISE = fixture.incidents[0]!.incident.incidentId;
const DEMOBILIZING = fixture.incidents[1]!.incident.incidentId;

let loopback: LoopbackFieldGateway;
let checked: ReturnType<typeof contractCheckedGateway>;
let core: FieldCore;
let visible: ReturnType<typeof createSettableSignal>;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-07T08:00:00.000Z') });
  loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
  checked = contractCheckedGateway(loopback);
  visible = createSettableSignal(true);
  core = createCore({
    gateway: checked.gateway,
    clock: systemClock,
    location: new FixtureLocationFeed(replayTracks['lane-sweep']!, systemClock),
    visibility: visible,
    user: { userId: 'u1', displayName: 'Noa Levi', capabilities: fixture.user.capabilities },
    random: () => 0.5,
  });
});

afterEach(() => {
  core.dispose();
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
});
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
  test('SOS: pending, delivered, details held, cancel as false alarm, resolved', async () => {
    await scanning();
    const sent = await core.sendPriority('sos');
    expect(sent.ok).toBe(true);
    const eventId = sent.ok ? sent.eventId : '';
    expect(s().outbox.events.at(-1)).toMatchObject({ eventId, type: 'sos', delivery: 'pending' });
    await advance(0);
    expect(s().outbox.events.at(-1)).toMatchObject({ delivery: 'delivered' });

    expect(core.addPriorityText(eventId, 'Twisted ankle near the pines')).toEqual({ ok: true });
    expect(s().outbox.events.at(-1)?.details).toEqual({
      text: 'Twisted ankle near the pines',
      delivery: 'held',
    });

    expect(await core.cancelAsFalseAlarm(eventId)).toEqual({ ok: true });
    expect(s().outbox.events.at(-1)?.cancellation?.delivery).toBe('pending');
    await advance(8000);
    const view = s().outbox.events.at(-1)!;
    expect(view.cancellation?.delivery).toBe('delivered');
    expect(view.resolution?.cause).toBe('false-alarm');
    expect(s().downlink.toasts.some((t) => t.kind === 'priority-event-resolved')).toBe(true);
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
      details: { delivery: 'sent' },
    });
    const ids = checked.log
      .filter((m) => m.contract === 'PriorityEvent')
      .map((m) => (m.data as { eventId: string }).eventId);
    expect(new Set(ids)).toEqual(new Set([sent.ok ? sent.eventId : '']));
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
    expect((await core.sendPriority('sos')).ok).toBe(true);
    expect(await core.checkOut()).toEqual({ ok: true });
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
    const ended = contractCheckedGateway(loopback).gateway;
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
