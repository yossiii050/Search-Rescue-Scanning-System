import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createLoopbackCore,
  createMemoryDevice,
  createMemoryStorage,
  demoFixture,
  systemClock,
} from '.';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-09T09:00:00.000Z') });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('re-reads the view while participating, so a new leader or team offer appears (FR-404)', async () => {
  const read = vi.spyOn(LoopbackFieldGateway.prototype, 'getParticipation');
  const fixture = demoFixture();
  const core = createLoopbackCore({
    fixture,
    clock: systemClock,
    storage: createMemoryStorage(),
    device: createMemoryDevice(),
    fixIntervalMs: 1000,
  });
  await core.ready;
  await core.signIn();
  await core.refreshIncidents();
  core.selectIncident(fixture.incidents[0]!.incident.incidentId);
  core.acceptDataNotice();
  await core.join();
  await vi.advanceTimersByTimeAsync(40_000);
  const before = read.mock.calls.length;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(read.mock.calls.length).toBeGreaterThan(before);
  core.dispose();
});
