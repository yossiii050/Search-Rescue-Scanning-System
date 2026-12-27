// @vitest-environment node
// Who the search is for, and when it must leave the phone (FR-209, FR-1009, FR-1010).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createCore } from './create-core';
import { demoFixture, replayTracks } from './fixture/demo-fixture';
import { type FieldSubject, GatewayError, NetworkError } from './gateway/field-gateway';
import { HttpFieldGateway } from './gateway/http-field-gateway';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import { ReplayLocationProvider } from './location/replay-location-provider';
import { systemClock } from './platform/clock';
import type { FieldCore } from './types';

const fixture = demoFixture();
const DANA: FieldSubject = {
  subjectId: 'subject-1',
  displayLabel: 'Dana',
  hasPhoto: true,
  photoVersion: 1,
};

let loopback: LoopbackFieldGateway;
let core: FieldCore;

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-07T08:00:00.000Z') });
  loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
  loopback.setSubjects([DANA]);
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
  expect((await core.getSubjects())?.items).toHaveLength(1);
});

afterEach(() => {
  core.dispose();
  loopback.dispose();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const LONG_ENOUGH_FOR_A_VIEW_READ = 180_000;

/** What is left on the phone: with no network, only what was kept can be answered. */
function held() {
  vi.spyOn(loopback, 'listSubjects').mockRejectedValue(new NetworkError());
  return core.getSubjects();
}

async function viewSays(change: { state?: string; fieldDataAvailable?: boolean }): Promise<void> {
  const real = loopback.getParticipation.bind(loopback);
  const spy = vi.spyOn(loopback, 'getParticipation').mockImplementation(async (id) => {
    const view = await real(id);
    return {
      ...view,
      participation: {
        ...view.participation,
        ...(change.state ? { state: change.state as 'joined' } : {}),
      },
      fieldDataAvailable: change.fieldDataAvailable ?? view.fieldDataAvailable,
    };
  });
  await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
  expect(spy).toHaveBeenCalled();
  spy.mockRestore();
  await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
}

describe('subject data on the phone', () => {
  test('stays through a lost network', async () => {
    expect((await held())?.stale).toBe(true);
  });

  test('is dropped when the view says the participant was removed', async () => {
    await viewSays({ fieldDataAvailable: false });
    expect(await held()).toBeUndefined();
  });

  test('is dropped when the view says they were released or the incident closed', async () => {
    await viewSays({ state: 'checked-out' });
    expect(await held()).toBeUndefined();
  });

  test('is dropped when the server refuses the view (a blocked user)', async () => {
    const spy = vi
      .spyOn(loopback, 'getParticipation')
      .mockRejectedValue(new GatewayError(403, 'auth.user-blocked'));
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_FOR_A_VIEW_READ);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(await held()).toBeUndefined();
  });

  test('is not stored by a read that a check-out overtook', async () => {
    let answer: (value: { items: FieldSubject[] }) => void = () => undefined;
    vi.spyOn(loopback, 'listSubjects').mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const reading = core.getSubjects();
    await core.checkOut();
    await vi.advanceTimersByTimeAsync(30_000);
    answer({ items: [DANA] });
    expect(await reading).toBeUndefined();
  });

  test('asks for the photo again only when its version changed', async () => {
    const photo = vi.spyOn(loopback, 'getSubjectPhoto');
    await core.getSubjects();
    expect(photo).not.toHaveBeenCalled();
    loopback.setSubjects([{ ...DANA, clothing: 'Blue coat', photoVersion: 2 }]);
    const next = await core.getSubjects();
    expect(next?.items[0]?.clothing).toBe('Blue coat');
    expect(photo).toHaveBeenCalledTimes(1);
  });
});

test('every request for subject data bypasses the browser cache (FR-1009 AC 1)', async () => {
  const caching: (string | undefined)[] = [];
  const fetch = (url: string, init?: RequestInit) => {
    expect(url).toContain('https://edge.example/v1/');
    caching.push(init?.cache);
    return Promise.resolve(new Response('{"items":[]}', { status: 200 }));
  };
  const gateway = new HttpFieldGateway({
    baseUrl: 'https://edge.example',
    getAccessToken: () => Promise.resolve('token'),
    fetch,
  });
  await gateway.listSubjects('incident-1');
  await gateway.getSubjectPhoto('subject-1');
  expect(caching).toEqual(['no-store', 'no-store']);
});
