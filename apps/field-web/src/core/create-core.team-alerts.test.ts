// @vitest-environment node
// S9-12a: Team Leader alert copies end to end on the loopback gateway and the Team Leader fixture, with every
// downlink message validated against contracts/schemas (docs/design/team-leader-field-actions.md §4.2, §4.5 AC 3 and
// AC 5 at core level; ADR-0025 rule 13; FR-1008, FR-1012).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { contractCheckedGateway } from '../test/contracts';
import { createCore } from './create-core';
import { teamLeaderFixture } from './fixture/demo-fixture';
import { type AnyDownlinkMessage, type FieldGateway, GatewayError } from './gateway/field-gateway';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import { systemClock } from './platform/clock';
import { createSettableSignal } from './platform/signals';
import { createMemoryStorage, type KeyValueStorage } from './platform/storage';
import { isTeamLeader, teamAlertAgeMs, teamAlertPlace } from './selectors';
import type { FieldCore } from './types';

const fixture = teamLeaderFixture();
const EXERCISE = fixture.incidents[0]!.incident.incidentId;
const SOS = '3f1d2c4b-5a6e-4f70-8b91-a2b3c4d5e601';
const FINDING = '3f1d2c4b-5a6e-4f70-8b91-a2b3c4d5e602';
const BATTERY = '3f1d2c4b-5a6e-4f70-8b91-a2b3c4d5e603';

let loopback: LoopbackFieldGateway;
let checked: ReturnType<typeof contractCheckedGateway>;
let storage: KeyValueStorage;
let core: FieldCore;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-09T09:00:00.000Z') });
  loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
  checked = contractCheckedGateway(loopback);
  storage = createMemoryStorage();
  core = newCore(checked.gateway);
});

function newCore(gateway: FieldGateway): FieldCore {
  return createCore({
    gateway,
    clock: systemClock,
    storage,
    visibility: createSettableSignal(true),
    user: {
      userId: fixture.user.userId,
      displayName: fixture.user.displayName,
      capabilities: fixture.user.capabilities,
    },
    random: () => 0.5,
  });
}

afterEach(() => {
  // Every downlink message the core consumed validates against contracts/schemas (contract-first, no change).
  expect(checked.issues).toEqual([]);
  core.dispose();
  loopback.dispose();
  vi.useRealTimers();
});

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const alerts = () => core.stores.teamAlerts.getSnapshot();
const ids = (list: readonly { alertId: string }[]) => list.map((c) => c.alertId);
const toasts = () => core.stores.downlink.getSnapshot().toasts;

/** Every alert copy still on the phone's storage (any key). */
async function storedCopies(): Promise<unknown[]> {
  const entries = await storage.entries<unknown>();
  return entries.flatMap(({ value }) => {
    const copies = (value as { teamAlerts?: unknown[] } | undefined)?.teamAlerts;
    return Array.isArray(copies) ? copies : [];
  });
}

async function joinAsLeader(): Promise<void> {
  await core.ready;
  await core.signIn();
  await core.refreshIncidents();
  core.selectIncident(EXERCISE);
  core.acceptDataNotice();
  expect(await core.join()).toEqual({ ok: true });
  await advance(6000); // leader assignment at 2 s, the three alert copies at 3 s, 3.5 s, 4 s
}

describe('Team Leader participation (OQ-178)', () => {
  test('isTeamLeader follows view.team.isLeader of the own participation, false before the team arrives', async () => {
    await core.ready;
    expect(isTeamLeader(core.stores.participation.getSnapshot())).toBe(false);
    await core.signIn();
    await core.refreshIncidents();
    core.selectIncident(EXERCISE);
    core.acceptDataNotice();
    await core.join();
    expect(isTeamLeader(core.stores.participation.getSnapshot())).toBe(false);
    await advance(6000);
    expect(isTeamLeader(core.stores.participation.getSnapshot())).toBe(true);
  });
});

describe('team alert copies (S9-12 AC 3)', () => {
  test('the fixture copies arrive: open first, newest first; resolved last; the strip lists open critical ones', async () => {
    await joinAsLeader();
    expect(ids(alerts().items)).toEqual([SOS, FINDING, BATTERY]);
    // Each copy was validated as a contract `DownlinkMessage` (AlertPayload) on its way in.
    expect(
      checked.log.filter(
        (m) => m.contract === 'DownlinkMessage' && (m.data as { type: string }).type === 'alert',
      ),
    ).toHaveLength(3);
    expect(ids(alerts().open)).toEqual([SOS, FINDING]);
    expect(ids(alerts().openCritical)).toEqual([SOS, FINDING]);
    expect(alerts().items[0]).toMatchObject({
      type: 'sos',
      level: 'critical',
      state: 'open',
      isOpen: true,
      isAcknowledged: false,
      concernsParticipationId: '6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c01',
      raisedAt: '2026-12-09T08:58:00.000Z',
    });
    expect(alerts().items[1]!.isAcknowledged).toBe(true);
    expect(alerts().items[2]).toMatchObject({ state: 'resolved', isOpen: false });
    // Time since raisedAt from the core clock.
    expect(teamAlertAgeMs(alerts().items[0]!, core.now())).toBe(2 * 60_000 + 6000);
    // Distance and direction once the user has a position.
    const place = teamAlertPlace(alerts().items[0]!, { lonLat: [34.9273, 31.782] });
    expect(place?.distanceM).toBeGreaterThan(50);
    expect(place?.bearingDeg).toBeGreaterThan(0);
    expect(place?.bearingDeg).toBeLessThan(90);
  });

  test('a later copy of the same alert replaces it: acknowledged, then resolved leaves the open lists', async () => {
    await joinAsLeader();
    loopback.trigger('team-alert-sos-acknowledged');
    await advance(6000);
    expect(alerts().items.filter((c) => c.alertId === SOS)).toHaveLength(1);
    expect(alerts().items.find((c) => c.alertId === SOS)).toMatchObject({
      isAcknowledged: true,
      isOpen: true,
    });
    loopback.trigger('team-alert-sos-resolved');
    await advance(6000);
    expect(ids(alerts().open)).toEqual([FINDING]);
    expect(ids(alerts().openCritical)).toEqual([FINDING]);
    expect(ids(alerts().items)).toEqual([FINDING, SOS, BATTERY]);
  });

  test('each new or changed copy queues an alert toast with the alert type as code; an unknown type stays open', async () => {
    await joinAsLeader();
    expect(toasts().map((t) => [t.kind, t.code])).toEqual([
      ['field-notification', 'team-changed'],
      ['alert', 'sos'],
    ]);
    expect(core.stores.downlink.getSnapshot().queuedToasts).toBe(2); // finding, battery: at most 2 visible
    loopback.trigger('team-alert-unknown-type');
    await advance(30_000);
    expect(alerts().open.find((c) => c.type === 'gas-leak')).toMatchObject({
      level: 'unknown-level',
      position: null,
      concernsParticipationId: null,
    });
  });

  test('the copies survive a reload of the page with the downlink checkpoint', async () => {
    await joinAsLeader();
    core.dispose();
    core = newCore(checked.gateway);
    await core.ready;
    expect(ids(alerts().items)).toEqual([SOS, FINDING, BATTERY]);
  });
});

describe('clearing the copies (S9-12 AC 5, FR-1008, FR-1012)', () => {
  test('a purge-type message clears the store and the phone storage; the leader gate closes', async () => {
    await joinAsLeader();
    expect(await storedCopies()).toHaveLength(3);
    loopback.trigger('participation-removed');
    await advance(6000);
    expect(alerts().items).toEqual([]);
    expect(await storedCopies()).toEqual([]);
    expect(toasts().filter((t) => t.kind === 'alert')).toEqual([]);
    expect(isTeamLeader(core.stores.participation.getSnapshot())).toBe(false);
  });

  test('an incident-wide disconnect clears them too', async () => {
    await joinAsLeader();
    loopback.trigger('incident-disconnect');
    await advance(6000);
    expect(alerts().items).toEqual([]);
    expect(await storedCopies()).toEqual([]);
    expect(isTeamLeader(core.stores.participation.getSnapshot())).toBe(false);
  });

  test('the check-out confirmation clears them, and a new participation starts with none', async () => {
    await joinAsLeader();
    expect(await core.checkOut()).toEqual({ ok: true });
    await advance(30_000);
    expect(core.stores.participation.getSnapshot().phase).toBe('checked-out');
    expect(alerts().items).toEqual([]);
    expect(await storedCopies()).toEqual([]);
    core.finishCheckOut();
    expect(isTeamLeader(core.stores.participation.getSnapshot())).toBe(false);

    await core.refreshIncidents();
    core.selectIncident(EXERCISE);
    core.acceptDataNotice();
    expect(await core.join()).toEqual({ ok: true });
    expect(alerts().items).toEqual([]);
    // Only the new participation's checkpoint is left on the phone.
    expect(await storage.keys('downlink.sequence.')).toHaveLength(1);
  });

  test('a copy in the same response as a purge, or after it, is not kept (blocking 1)', async () => {
    let extra: AnyDownlinkMessage[] = [];
    const gateway: FieldGateway = {
      ...checked.gateway,
      pullDownlink: async (id, afterSeq) => {
        const downlink = await checked.gateway.pullDownlink(id, afterSeq);
        const next = Math.max(afterSeq ?? 0, ...downlink.messages.map((m) => m.recipientSeq));
        const injected = extra.map((m, i) => ({ ...m, recipientSeq: next + i + 1 }));
        extra = [];
        return { ...downlink, messages: [...downlink.messages, ...injected] };
      },
    };
    core.dispose();
    core = newCore(gateway);
    await joinAsLeader();
    const copy = (seq: number) =>
      ({
        recipientSeq: seq,
        messageId: `00000000-0000-4000-8000-0000000009${String(seq).padStart(2, '0')}`,
        createdAt: '2026-12-09T09:00:10.000Z',
        requiresAck: false,
        type: 'alert',
        payload: {
          alertId: '3f1d2c4b-5a6e-4f70-8b91-a2b3c4d5e699',
          type: 'sos',
          level: 'critical',
          state: 'open',
          isAcknowledged: false,
          position: { lat: 31.7826, lon: 34.9281 },
          raisedAt: '2026-12-09T09:00:05.000Z',
        },
      }) as AnyDownlinkMessage;
    // The loopback's removal is queued first; the copy is injected after it in the same pulled response.
    loopback.trigger('participation-removed');
    extra = [copy(0)];
    await advance(6000);
    expect(alerts().items).toEqual([]);
    expect(await storedCopies()).toEqual([]);
    expect(core.stores.downlink.getSnapshot().fieldDataAvailable).toBe(false);
  });

  test('a check-out the server rejects as ended (OQ-094) clears memory and storage too (blocking 2)', async () => {
    core.dispose();
    const ended = checked.gateway;
    core = newCore({
      ...ended,
      sendPriorityEvent: async (event) => {
        if (event.type === 'check-out') throw new GatewayError(403, 'participation.ended');
        return ended.sendPriorityEvent(event);
      },
    });
    await joinAsLeader();
    expect(await storedCopies()).toHaveLength(3);
    expect(await core.checkOut()).toEqual({ ok: true });
    await advance(1000);
    expect(core.stores.participation.getSnapshot().phase).toBe('checked-out');
    expect(alerts().items).toEqual([]);
    expect(await storedCopies()).toEqual([]);
  });

  test('a check-out-confirmed that does not match the pending check-out keeps the copies (nit 2)', async () => {
    let stray: AnyDownlinkMessage | null = null;
    const gateway: FieldGateway = {
      ...checked.gateway,
      pullDownlink: async (id, afterSeq) => {
        const downlink = await checked.gateway.pullDownlink(id, afterSeq);
        if (!stray) return downlink;
        const next = Math.max(afterSeq ?? 0, ...downlink.messages.map((m) => m.recipientSeq)) + 1;
        const message = { ...stray, recipientSeq: next };
        stray = null;
        return { ...downlink, messages: [...downlink.messages, message] };
      },
    };
    core.dispose();
    core = newCore(gateway);
    await joinAsLeader();
    stray = {
      recipientSeq: 0,
      messageId: '00000000-0000-4000-8000-000000000999',
      createdAt: '2026-12-09T09:00:10.000Z',
      requiresAck: false,
      type: 'check-out-confirmed',
      payload: { eventId: '00000000-0000-4000-8000-000000000998' },
    } as AnyDownlinkMessage;
    await advance(6000); // the next pull brings the stray confirmation; no check-out is pending
    expect(stray).toBeNull();
    expect(core.stores.participation.getSnapshot().phase).toBe('participating');
    expect(ids(alerts().items)).toEqual([SOS, FINDING, BATTERY]);
    expect(await storedCopies()).toHaveLength(3);
  });
});
