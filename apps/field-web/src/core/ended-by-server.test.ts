// @vitest-environment node
// What a release, a closure, and a removal do to the phone, seen through the participation view (FR-318, FR-319,
// FR-214; OQ-214).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createCore } from './create-core';
import { demoFixture, replayTracks } from './fixture/demo-fixture';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import { ReplayLocationProvider } from './location/replay-location-provider';
import { systemClock } from './platform/clock';
import type { FieldCore } from './types';

const fixture = demoFixture();
const LONG_ENOUGH_FOR_A_VIEW_READ = 180_000;

let loopback: LoopbackFieldGateway;
let core: FieldCore;

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-07T08:00:00.000Z') });
  loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
  core = createTestCore(loopback);
  await core.signIn();
  await core.refreshIncidents();
  core.selectIncident(fixture.incidents[0]!.incident.incidentId);
  core.acceptDataNotice();
  expect(await core.join()).toEqual({ ok: true });
  await vi.advanceTimersByTimeAsync(6000);
});

function createTestCore(gateway: LoopbackFieldGateway): FieldCore {
  return createCore({
    gateway,
    clock: systemClock,
    location: new ReplayLocationProvider(replayTracks['lane-sweep']!, systemClock),
    user: { userId: 'u1', displayName: 'Noa Levi', capabilities: fixture.user.capabilities },
    random: () => 0.5,
  });
}

afterEach(() => {
  core.dispose();
  loopback.dispose();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const phase = () => core.stores.participation.getSnapshot();
const collecting = () => core.stores.collection.getSnapshot().state;

function viewSays(state: string, fieldDataAvailable = true): void {
  const real = loopback.getParticipation.bind(loopback);
  vi.spyOn(loopback, 'getParticipation').mockImplementation(async (id) => {
    const view = await real(id);
    return {
      ...view,
      participation: { ...view.participation, state: state as 'joined' },
      fieldDataAvailable,
    };
  });
}

describe('ended by the server', () => {
  test('a release or a closure ends the participation and stops collecting', async () => {
    viewSays('checked-out');
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
    const snapshot = phase();
    expect(snapshot.phase).toBe('checked-out');
    expect(snapshot.phase === 'checked-out' && snapshot.summary.kind).toBe('ended-by-command');
    expect(collecting()).toBe('not-collecting');
    core.finishCheckOut();
    expect(phase().phase).toBe('browsing');
  });

  test('a removal shows the removal notice and stops collecting', async () => {
    viewSays('removed', false);
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
    const snapshot = phase();
    expect(snapshot.phase === 'participating' && snapshot.disconnect?.type).toBe(
      'participation-removed',
    );
    expect(snapshot.phase === 'participating' && snapshot.view.fieldDataAvailable).toBe(false);
    expect(collecting()).toBe('not-collecting');
  });

  test('a removal message that arrives before the view stops collecting and location', async () => {
    expect(await core.startScan()).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(collecting()).toBe('scanning');
    viewSays('scanning', false); // the view does not say `removed` yet
    loopback.trigger('participation-removed');
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
    const snapshot = phase();
    expect(snapshot.phase === 'participating' && snapshot.disconnect?.type).toBe(
      'participation-removed',
    );
    expect(collecting()).toBe('not-collecting');
    expect(core.stores.collection.getSnapshot().location).toBe('off');
  });

  test('reports buffered at the release still go out (FR-214 AC 3)', async () => {
    const upload = loopback.uploadBatch.bind(loopback);
    let reachable = false;
    let delivered = 0;
    vi.spyOn(loopback, 'uploadBatch').mockImplementation(async (batch) => {
      if (!reachable) throw new TypeError('offline');
      const result = await upload(batch);
      delivered += batch.reports.length;
      return result;
    });
    await core.startScan();
    await vi.advanceTimersByTimeAsync(60_000);
    viewSays('checked-out');
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
    const snapshot = phase();
    expect(snapshot.phase === 'checked-out' && snapshot.summary.unsentReports).toBeGreaterThan(0);

    reachable = true;
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
    expect(delivered).toBeGreaterThan(0);
    expect(collecting()).toBe('not-collecting');
  });

  test('a request that command closed is told to the searcher', async () => {
    core.dispose();
    loopback.dispose();
    loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
    loopback.setJoinAnswer('pending-approval');
    core = createTestCore(loopback);
    await core.signIn();
    await core.refreshIncidents();
    core.selectIncident(fixture.incidents[0]!.incident.incidentId);
    core.acceptDataNotice();
    await core.join();
    const before = phase();
    expect(before.phase === 'participating' && before.view.participation.state).toBe(
      'pending-approval',
    );
    viewSays('checked-out');
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
    const snapshot = phase();
    expect(snapshot.phase === 'checked-out' && snapshot.summary.kind).toBe('request-closed');
  });

  test('cancelling one’s own request, confirmed by the view, stays a cancelled request', async () => {
    core.dispose();
    loopback.dispose();
    loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
    loopback.setJoinAnswer('pending-approval');
    core = createTestCore(loopback);
    await core.signIn();
    await core.refreshIncidents();
    core.selectIncident(fixture.incidents[0]!.incident.incidentId);
    core.acceptDataNotice();
    await core.join();
    viewSays('checked-out');
    await core.cancelJoin();
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
    const snapshot = phase();
    expect(snapshot.phase === 'checked-out' && snapshot.summary.kind).toBe('request-cancelled');
  });

  test('a removed participant can leave without a confirmation from the server', async () => {
    viewSays('removed', false);
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
    // The real server queues no `check-out-confirmed` for a removed participation.
    vi.spyOn(loopback, 'sendPriorityEvent').mockRejectedValue(new TypeError('offline'));
    expect(await core.checkOut()).toEqual({ ok: true });
    expect(phase().phase).toBe('checked-out');
    core.finishCheckOut();
    expect(phase().phase).toBe('browsing');
  });

  test('a check-out of one’s own that the view confirms is completed once', async () => {
    viewSays('checked-out');
    await core.checkOut('completed');
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
    const snapshot = phase();
    expect(snapshot.phase === 'checked-out' && snapshot.summary.taskOutcome).toBe('completed');
  });
});
