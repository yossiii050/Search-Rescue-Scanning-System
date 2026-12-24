// @vitest-environment node
// S9-12a: Team Leader alert copies in the downlink processor (ADR-0025 rule 13, ICD-001 §4.2 `alert`), and their
// clearing (FR-1008, FR-1012). The end-to-end flow is in create-core.team-alerts.test.ts.
import { describe, expect, test, vi } from 'vitest';
import { check } from '../../test/contracts';
import type { AnyDownlinkMessage, FieldDownlink, FieldGateway } from '../gateway/field-gateway';
import { systemClock } from '../platform/clock';
import { createMemoryStorage, type KeyValueStorage } from '../platform/storage';
import { DownlinkProcessor } from './downlink';
import { alertCopyOf, teamAlertsSnapshot } from './team-alerts';

const A = '3f1d2c4b-5a6e-4f70-8b91-a2b3c4d5e601';
const B = '3f1d2c4b-5a6e-4f70-8b91-a2b3c4d5e602';
const MEMBER = '6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c01';

const message = (
  recipientSeq: number,
  type: string,
  payload: Record<string, unknown> = {},
  requiresAck = false,
): AnyDownlinkMessage =>
  ({
    recipientSeq,
    messageId: `00000000-0000-4000-8000-${String(recipientSeq).padStart(12, '0')}`,
    createdAt: `2026-12-09T09:00:${String(recipientSeq).padStart(2, '0')}.000Z`,
    requiresAck,
    type,
    payload,
  }) as AnyDownlinkMessage;

const alert = (seq: number, change: Record<string, unknown> = {}) =>
  message(seq, 'alert', {
    alertId: A,
    type: 'sos',
    level: 'critical',
    state: 'open',
    isAcknowledged: false,
    concernsParticipationId: MEMBER,
    position: { lat: 31.7826, lon: 34.9281, horizontalAccuracyM: 8 },
    raisedAt: '2026-12-09T08:58:00.000Z',
    ...change,
  });

const downlinkOf = (...messages: AnyDownlinkMessage[]): FieldDownlink => ({
  messages,
  collection: { mode: 'scanning' },
  configVersion: 1,
});

async function setup(storage: KeyValueStorage = createMemoryStorage()) {
  const acks: { throughSeq: number }[] = [];
  const gateway = {
    pullDownlink: vi.fn(async () => downlinkOf()),
    ackDownlink: vi.fn(async (ack: { throughSeq: number }) => {
      acks.push(ack);
    }),
  } as unknown as FieldGateway;
  const processor = new DownlinkProcessor({
    gateway,
    clock: systemClock,
    storage,
    handlers: {
      onCollection: () => undefined,
      onPurge: () => undefined,
      onCheckOutConfirmed: () => undefined,
      onResolved: () => undefined,
      onFieldNotification: () => undefined,
    },
  });
  await processor.reset('p1');
  const copies = () => processor.teamAlertsStore.getSnapshot();
  const alertToasts = () => {
    const d = processor.store.getSnapshot();
    return d.toasts.filter((t) => t.kind === 'alert').length + d.queuedToasts;
  };
  return { processor, acks, storage, copies, alertToasts };
}

describe('the test messages follow the contract', () => {
  test('the alert copy used here is a valid DownlinkMessage', () => {
    expect(check('DownlinkMessage', alert(1))).toEqual([]);
  });
});

describe('alertCopyOf (AlertPayload)', () => {
  test('maps the contract payload; position becomes [lon, lat]', () => {
    expect(alertCopyOf(alert(4))).toEqual({
      alertId: A,
      type: 'sos',
      level: 'critical',
      state: 'open',
      isOpen: true,
      isAcknowledged: false,
      concernsParticipationId: MEMBER,
      position: { lonLat: [34.9281, 31.7826], accuracyM: 8 },
      raisedAt: '2026-12-09T08:58:00.000Z',
      updatedAt: '2026-12-09T09:00:04.000Z',
      recipientSeq: 4,
    });
  });

  test('optional fields may be absent; an out-of-range position is dropped, the rest kept', () => {
    const bare = alertCopyOf(
      message(1, 'alert', {
        alertId: A,
        type: 'lost-contact',
        level: 'warning',
        state: 'open',
        isAcknowledged: false,
        raisedAt: '2026-12-09T08:58:00.000Z',
      }),
    );
    expect(bare).toMatchObject({ concernsParticipationId: null, position: null });
    expect(alertCopyOf(alert(1, { position: { lat: 95, lon: 34 } }))?.position).toBeNull();
  });

  test('a payload without the required fields is not a copy', () => {
    for (const missing of ['alertId', 'type', 'level', 'state', 'isAcknowledged', 'raisedAt']) {
      const m = alert(1);
      delete (m.payload as Record<string, unknown>)[missing];
      expect(alertCopyOf(m), missing).toBeNull();
    }
    expect(alertCopyOf(alert(1, { isAcknowledged: 'yes' }))).toBeNull();
    expect(alertCopyOf(alert(1, { raisedAt: 'not a time' }))).toBeNull();
    expect(alertCopyOf(message(1, 'field-notification', { code: 'x' }))).toBeNull();
  });

  test('a state other than resolved counts as open, so it is never hidden', () => {
    expect(alertCopyOf(alert(1, { state: 'escalated' }))?.isOpen).toBe(true);
    expect(alertCopyOf(alert(1, { state: 'resolved' }))?.isOpen).toBe(false);
  });
});

describe('teamAlertsSnapshot ordering', () => {
  test('open first, then resolved; newest raisedAt first; openCritical by level', () => {
    const copy = (id: string, raisedAt: string, state: string, level = 'critical') =>
      alertCopyOf(alert(1, { alertId: id, raisedAt, state, level }))!;
    const snapshot = teamAlertsSnapshot([
      copy('r-new', '2026-12-09T08:59:00.000Z', 'resolved'),
      copy('o-old', '2026-12-09T08:00:00.000Z', 'open'),
      copy('o-warn', '2026-12-09T08:30:00.000Z', 'open', 'warning'),
      copy('o-new', '2026-12-09T08:50:00.000Z', 'open'),
    ]);
    expect(snapshot.items.map((c) => c.alertId)).toEqual(['o-new', 'o-warn', 'o-old', 'r-new']);
    expect(snapshot.open.map((c) => c.alertId)).toEqual(['o-new', 'o-warn', 'o-old']);
    expect(snapshot.openCritical.map((c) => c.alertId)).toEqual(['o-new', 'o-old']);
  });
});

describe('DownlinkProcessor team alerts (ADR-0025 rule 13)', () => {
  test('a later copy of the same alertId replaces the earlier one', async () => {
    const { processor, copies } = await setup();
    await processor.process(
      downlinkOf(alert(1), message(2, 'alert', { ...alert(2).payload, alertId: B })),
    );
    expect(copies().items).toHaveLength(2);
    await processor.process(downlinkOf(alert(3, { isAcknowledged: true })));
    expect(copies().items).toHaveLength(2);
    expect(copies().items.find((c) => c.alertId === A)).toMatchObject({
      isAcknowledged: true,
      recipientSeq: 3,
    });
    await processor.process(downlinkOf(alert(4, { state: 'resolved', isAcknowledged: true })));
    expect(copies().open.map((c) => c.alertId)).toEqual([B]);
    expect(copies().items.map((c) => c.alertId)).toEqual([B, A]);
  });

  test('copies are applied in recipientSeq order, also when they arrive out of order', async () => {
    const { processor, copies } = await setup();
    await processor.process(downlinkOf(alert(2, { state: 'resolved' })), false);
    expect(copies().items).toEqual([]); // held behind the gap
    await processor.process(downlinkOf(alert(1), alert(2, { state: 'resolved' })), false);
    expect(copies().items[0]).toMatchObject({ state: 'resolved', recipientSeq: 2 });
  });

  test('a toast shows for a new copy and for a change of state or acknowledgement only', async () => {
    const { processor, alertToasts } = await setup();
    await processor.process(downlinkOf(alert(1)));
    expect(alertToasts()).toBe(1);
    const toast = processor.store.getSnapshot().toasts[0]!;
    expect(toast).toMatchObject({ kind: 'alert', type: 'alert', code: 'sos' });
    await processor.process(downlinkOf(alert(2, { position: { lat: 31.78, lon: 34.92 } })));
    expect(alertToasts()).toBe(1); // a new position alone is no visible change
    await processor.process(downlinkOf(alert(3, { isAcknowledged: true })));
    expect(alertToasts()).toBe(2);
    await processor.process(downlinkOf(alert(4, { isAcknowledged: true, state: 'resolved' })));
    expect(alertToasts()).toBe(3);
  });

  test('no alert toast shows over a takeover', async () => {
    const { processor } = await setup();
    await processor.process(
      downlinkOf(
        message(
          1,
          'critical-broadcast',
          { text: 'Return', templateCode: 'search-ended-return' },
          true,
        ),
        alert(2),
      ),
    );
    expect(processor.store.getSnapshot().toasts).toEqual([]);
    expect(processor.store.getSnapshot().queuedToasts).toBe(1);
  });

  test('a malformed copy is ignored but its sequence is acknowledged (it never stalls the downlink)', async () => {
    const { processor, copies, acks } = await setup();
    await processor.process(downlinkOf(message(1, 'alert', { alertId: A })));
    await processor.sendAck();
    expect(copies().items).toEqual([]);
    expect(processor.store.getSnapshot().toasts).toEqual([]);
    expect(acks.at(-1)).toMatchObject({ throughSeq: 1 });
  });

  test('the copies are kept in the downlink checkpoint and restored after a reload', async () => {
    const storage = createMemoryStorage();
    const first = await setup(storage);
    await first.processor.process(downlinkOf(alert(1)));
    const second = await setup(storage);
    await second.processor.restore('p1');
    expect(second.copies().items.map((c) => c.alertId)).toEqual([A]);
  });

  for (const purge of [
    'incident-disconnect',
    'participation-removed',
    'user-blocked',
    'purge-incident-data',
  ]) {
    test(`${purge} clears the copies, their toasts, and the stored checkpoint (FR-1008, FR-1012)`, async () => {
      const { processor, copies, storage } = await setup();
      await processor.process(downlinkOf(alert(1)));
      await processor.process(downlinkOf(message(2, purge)));
      expect(copies().items).toEqual([]);
      expect(processor.store.getSnapshot().toasts.filter((t) => t.kind === 'alert')).toEqual([]);
      const saved = await storage.get<{ teamAlerts: unknown[] }>('downlink.sequence.p1');
      expect(saved?.teamAlerts).toEqual([]);
    });
  }

  test('a purge behind a gap clears the copies at once (ICD-001 §4.2 rule 2)', async () => {
    const { processor, copies } = await setup();
    await processor.process(downlinkOf(alert(1)));
    await processor.process(downlinkOf(message(3, 'participation-removed')), false);
    expect(copies().items).toEqual([]);
  });

  test('copies in the same response as a purge are not kept, before or after it (FR-1008, FR-1012)', async () => {
    for (const messages of [
      [alert(1), message(2, 'incident-disconnect')], // an older copy: rule 2 applies the purge first
      [message(1, 'incident-disconnect'), alert(2)], // a newer copy
    ]) {
      const { processor, copies, storage, acks } = await setup();
      await processor.process(downlinkOf(...messages));
      await processor.sendAck();
      expect(copies().items).toEqual([]);
      expect(processor.store.getSnapshot().toasts.filter((t) => t.kind === 'alert')).toEqual([]);
      expect(processor.store.getSnapshot().queuedToasts).toBe(0);
      const saved = await storage.get<{ teamAlerts: unknown[] }>('downlink.sequence.p1');
      expect(saved?.teamAlerts).toEqual([]);
      expect(acks.at(-1)).toMatchObject({ throughSeq: 2 }); // still acknowledged
    }
  });

  test('copies arriving after a purge, in a later response or after a reload, are not kept', async () => {
    const storage = createMemoryStorage();
    const { processor, copies, acks } = await setup(storage);
    await processor.process(downlinkOf(message(1, 'participation-removed')));
    await processor.process(downlinkOf(alert(2)));
    await processor.sendAck();
    expect(copies().items).toEqual([]);
    expect(acks.at(-1)).toMatchObject({ throughSeq: 2 });
    const reloaded = await setup(storage);
    await reloaded.processor.restore('p1');
    await reloaded.processor.process(downlinkOf(alert(3, { alertId: B })));
    expect(reloaded.copies().items).toEqual([]);
    expect(
      (await storage.get<{ teamAlerts: unknown[] }>('downlink.sequence.p1'))?.teamAlerts,
    ).toEqual([]);
  });

  test('check-out-confirmed alone keeps the copies: the core ends them once it accepts the confirmation', async () => {
    const { processor, copies } = await setup();
    await processor.process(downlinkOf(alert(1)));
    await processor.process(downlinkOf(message(2, 'check-out-confirmed', { eventId: A })));
    expect(copies().items).toHaveLength(1);
  });

  test('endTeamAlerts clears memory and the stored checkpoint and keeps no later copy; a new participation reopens', async () => {
    const { processor, copies, storage } = await setup();
    await processor.process(downlinkOf(alert(1)));
    await processor.endTeamAlerts();
    expect(copies().items).toEqual([]);
    expect(
      (await storage.get<{ teamAlerts: unknown[] }>('downlink.sequence.p1'))?.teamAlerts,
    ).toEqual([]);
    expect(processor.store.getSnapshot().toasts.filter((t) => t.kind === 'alert')).toEqual([]);
    await processor.process(downlinkOf(alert(2, { alertId: B })));
    expect(copies().items).toEqual([]);
    await processor.reset('p2');
    await processor.process(downlinkOf(alert(1)));
    expect(copies().items).toHaveLength(1);
  });

  test('a new participation starts empty and removes the earlier checkpoints from storage', async () => {
    const { processor, copies, storage } = await setup();
    await processor.process(downlinkOf(alert(1)));
    await processor.reset('p2');
    expect(copies().items).toEqual([]);
    expect(await storage.keys('downlink.sequence.')).toEqual(['downlink.sequence.p2']);
    await processor.restore('p1');
    expect(copies().items).toEqual([]);
  });
});
