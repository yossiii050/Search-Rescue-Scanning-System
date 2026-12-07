// @vitest-environment node
// The field hub client (S8-12, ICD-001 §4.4): subscribe as the owner, a push wakes a pull, reconnect with backoff;
// and the whole path on the HTTP core: a message pushed and pulled is processed once (AC 2).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  contractExample,
  contractMockServer,
  type ContractMockServer,
} from '../../test/contract-mock-server';
import { demoFixture } from '../fixture/demo-fixture';
import { createHttpCore } from '../http-core';
import { systemClock } from '../platform/clock';
import type { FieldCore } from '../types';
import type { AnyDownlinkMessage } from './field-gateway';
import { FieldHubClient } from './field-hub';
import { LoopbackFieldGateway } from './loopback-gateway';

const fixture = demoFixture();
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const message = (recipientSeq: number): AnyDownlinkMessage => ({
  ...contractExample<AnyDownlinkMessage>('downlink.DownlinkMessage.field-notification.json'),
  recipientSeq,
});

let server: ContractMockServer;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-07T08:00:00.000Z') });
});

afterEach(() => {
  expect(server.issues).toEqual([]);
  server.dispose();
  vi.useRealTimers();
});

describe('FieldHubClient', () => {
  let token: string | null;
  let hub: FieldHubClient;
  let target: { lastProcessedSeq: number; pull: ReturnType<typeof vi.fn<() => Promise<void>>> };

  beforeEach(() => {
    server = contractMockServer(new LoopbackFieldGateway({ fixture, clock: systemClock }));
    token = 'field-token';
    hub = new FieldHubClient({
      connect: server.hub,
      getAccessToken: () => Promise.resolve(token),
      clock: systemClock,
      random: () => 0.5,
    });
    target = { lastProcessedSeq: 0, pull: vi.fn(() => Promise.resolve()) };
  });

  afterEach(() => hub.dispose());

  test('subscribes as the owner and pulls once connected (catch-up)', async () => {
    hub.follow('p1', target);
    await advance(0);
    expect(server.hubs).toHaveLength(1);
    expect([...server.hubs[0]!.subscriptions]).toEqual(['p1']);
    expect(target.pull).toHaveBeenCalledTimes(1);
  });

  test('a push wakes one pull; a push already processed or for another participation does not', async () => {
    hub.follow('p1', target);
    await advance(0);
    target.pull.mockClear();
    target.lastProcessedSeq = 4;
    server.push('p1', message(4));
    server.push('p2', message(5));
    await advance(0);
    expect(target.pull).not.toHaveBeenCalled();
    server.push('p1', message(5));
    await advance(0);
    expect(target.pull).toHaveBeenCalledTimes(1);
  });

  test('pushes during a pull cause one more pull, not one each', async () => {
    let release = () => undefined as void;
    target.pull.mockImplementation(() => new Promise<void>((r) => (release = r)));
    hub.follow('p1', target);
    await advance(0);
    expect(target.pull).toHaveBeenCalledTimes(1);
    server.push('p1', message(1));
    server.push('p1', message(2));
    server.push('p1', message(3));
    await advance(0);
    release();
    await advance(0);
    release();
    await advance(0);
    expect(target.pull).toHaveBeenCalledTimes(2);
  });

  test('a lost connection reconnects with backoff, subscribes again, and pulls', async () => {
    hub.follow('p1', target);
    await advance(0);
    target.pull.mockClear();
    server.dropHubs();
    await advance(400);
    expect(server.hubs).toHaveLength(1);
    await advance(400); // first retry after 750 ms (base 1 s, jitter 0.5)
    expect(server.hubs).toHaveLength(2);
    expect([...server.hubs[1]!.subscriptions]).toEqual(['p1']);
    expect(target.pull).toHaveBeenCalledTimes(1);
  });

  test('a refused connection is retried with a growing delay', async () => {
    server.setHubAvailable(false);
    hub.follow('p1', target);
    await advance(0);
    await advance(750);
    expect(server.hubs.length).toBe(2);
    await advance(1500);
    expect(server.hubs.length).toBe(3);
    server.setHubAvailable(true);
    await advance(3000);
    expect(server.hubs.at(-1)!.connected).toBe(true);
    expect(target.pull).toHaveBeenCalledTimes(1);
  });

  test('without a token there is no connection until one is available', async () => {
    token = null;
    hub.follow('p1', target);
    await advance(5000);
    expect(server.hubs).toHaveLength(0);
    token = 'field-token';
    await advance(30_000);
    expect(server.hubs.at(-1)!.subscriptions.has('p1')).toBe(true);
  });

  test('following another participation or none closes the old connection', async () => {
    hub.follow('p1', target);
    await advance(0);
    hub.follow('p2', target);
    await advance(0);
    expect(server.hubs[0]!.connected).toBe(false);
    expect([...server.hubs[1]!.subscriptions]).toEqual(['p2']);
    hub.follow(null, target);
    await advance(60_000);
    expect(server.hubs.every((h) => !h.connected)).toBe(true);
    expect(server.hubs).toHaveLength(2);
  });
});

describe('the HTTP core with the field hub', () => {
  let loopback: LoopbackFieldGateway;
  let core: FieldCore;

  beforeEach(() => {
    loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
    server = contractMockServer(loopback);
    core = createHttpCore({
      baseUrl: '',
      getAccessToken: () => Promise.resolve('field-token'),
      fetch: server.fetch,
      hubConnection: server.hub,
      clock: systemClock,
      user: { userId: 'u1', displayName: 'Noa Levi', capabilities: fixture.user.capabilities },
      random: () => 0.5,
    });
  });

  afterEach(() => {
    core.dispose();
    loopback.dispose();
  });

  test('a message pushed and pulled is processed once (AC 2), without waiting for the next pull', async () => {
    await core.signIn();
    await core.refreshIncidents();
    core.selectIncident(fixture.incidents[0]!.incident.incidentId);
    core.acceptDataNotice();
    expect(await core.join()).toEqual({ ok: true });
    await advance(6000);
    const before = core.stores.downlink.getSnapshot().lastProcessedSeq;
    const pulls = () => server.requests.filter((r) => r.path === '/v1/telemetry/downlink').length;
    const pullsBefore = pulls();

    loopback.trigger('critical-broadcast');
    await advance(0);
    // The push woke a pull at once: the takeover shows before the sync loop's next pull.
    expect(server.pushed.at(-1)!.message.type).toBe('critical-broadcast');
    expect(pulls()).toBe(pullsBefore + 1);
    expect(core.stores.downlink.getSnapshot().takeover).toHaveLength(1);

    // The message is pushed again (a reconnect race) and pulled again by the sync loop: still once.
    server.push(server.pushed.at(-1)!.participationId, server.pushed.at(-1)!.message);
    await advance(30_000);
    const downlink = core.stores.downlink.getSnapshot();
    expect(downlink.takeover).toHaveLength(1);
    expect(downlink.lastProcessedSeq).toBe(before + 1);
  });

  test('without a session there is no hub connection, and dispose closes it', async () => {
    expect(server.hubs).toHaveLength(0);
    await core.signIn();
    await core.refreshIncidents();
    core.selectIncident(fixture.incidents[0]!.incident.incidentId);
    core.acceptDataNotice();
    await core.join();
    await advance(0);
    expect(server.hubs.filter((h) => h.connected)).toHaveLength(1);
    core.dispose();
    expect(server.hubs.filter((h) => h.connected)).toHaveLength(0);
    core = createHttpCore({
      baseUrl: '',
      getAccessToken: () => Promise.resolve('field-token'),
      fetch: server.fetch,
      hubConnection: server.hub,
      clock: systemClock,
    });
  });
});
