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
  core = createCore({
    gateway: loopback,
    clock: systemClock,
    location: new ReplayLocationProvider(replayTracks['lane-sweep']!, systemClock),
    user: { userId: 'u1', displayName: 'Noa Levi', capabilities: fixture.user.capabilities },
    random: () => 0.5,
  });
  await core.signIn();
  await core.refreshIncidents();
  core.selectIncident(fixture.incidents[0]!.incident.incidentId);
  core.acceptDataNotice();
  expect(await core.join()).toEqual({ ok: true });
  await vi.advanceTimersByTimeAsync(6000);
});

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
    expect(snapshot.phase === 'checked-out' && snapshot.summary.kind).toBe('checked-out');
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

  test('a check-out of one’s own that the view confirms is completed once', async () => {
    viewSays('checked-out');
    await core.checkOut('completed');
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
    const snapshot = phase();
    expect(snapshot.phase === 'checked-out' && snapshot.summary.taskOutcome).toBe('completed');
  });
});
