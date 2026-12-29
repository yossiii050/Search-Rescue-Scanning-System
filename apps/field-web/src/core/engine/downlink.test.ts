// @vitest-environment node
// Downlink processing rules of ICD-001 §4.2 at unit level: recipientSeq order, purge-type messages first, and
// purge-type messages behind a gap applied at once and only once (rule 2), acknowledged only when contiguous.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, test, vi } from 'vitest';
import type { AnyDownlinkMessage, FieldDownlink, FieldGateway } from '../gateway/field-gateway';
import { systemClock } from '../platform/clock';
import { IndexedDbStorage } from '../platform/indexeddb-storage';
import { createMemoryStorage } from '../platform/storage';
import { DownlinkProcessor } from './downlink';

let databaseNumber = 0;

const message = (
  recipientSeq: number,
  type: string,
  payload: Record<string, unknown> = {},
  requiresAck = false,
): AnyDownlinkMessage =>
  ({
    recipientSeq,
    messageId: `00000000-0000-4000-8000-00000000000${recipientSeq}`,
    createdAt: '2026-12-07T08:00:00.000Z',
    requiresAck,
    type,
    payload,
  }) as AnyDownlinkMessage;

const downlinkOf = (...messages: AnyDownlinkMessage[]): FieldDownlink => ({
  messages,
  collection: { mode: 'scanning' },
  configVersion: 1,
});

function setup() {
  const acks: { throughSeq: number }[] = [];
  const gateway = {
    pullDownlink: vi.fn(async () => downlinkOf()),
    ackDownlink: vi.fn(async (ack: { throughSeq: number }) => {
      acks.push(ack);
    }),
  } as unknown as FieldGateway;
  const order: string[] = [];
  const processor = new DownlinkProcessor({
    gateway,
    clock: systemClock,
    storage: createMemoryStorage(),
    handlers: {
      onCollection: () => undefined,
      onPurge: (type) => {
        order.push(`purge:${type}`);
      },
      onCheckOutConfirmed: () => undefined,
      onResolved: () => undefined,
      onFieldNotification: (code) => {
        order.push(`notification:${code}`);
      },
    },
  });
  void processor.reset('p1');
  return { processor, order, acks };
}

describe('purge-type messages (ICD-001 §4.2 rule 2)', () => {
  test('a purge behind a gap is applied at once, once, and acknowledged only when contiguous', async () => {
    const { processor, order, acks } = setup();
    await processor.process(
      downlinkOf(
        message(
          3,
          'critical-broadcast',
          { text: 'Return', templateCode: 'search-ended-return' },
          true,
        ),
        message(2, 'participation-removed'),
      ),
      false,
    );
    expect(order).toEqual(['purge:participation-removed']);
    expect(processor.store.getSnapshot()).toMatchObject({
      fieldDataAvailable: false,
      purge: { type: 'participation-removed' },
      takeover: [],
      lastProcessedSeq: 0,
    });
    await processor.sendAck();
    expect(acks).toEqual([]); // nothing contiguous yet

    // The gap closes (the pull, and the same messages again): each is applied once, in order.
    await processor.process(
      downlinkOf(
        message(1, 'field-notification', { code: 'team-changed', refs: {}, data: {} }),
        message(2, 'participation-removed'),
        message(
          3,
          'critical-broadcast',
          { text: 'Return', templateCode: 'search-ended-return' },
          true,
        ),
      ),
      false,
    );
    expect(order).toEqual(['purge:participation-removed', 'notification:team-changed']);
    expect(processor.store.getSnapshot().lastProcessedSeq).toBe(3);
    expect(processor.store.getSnapshot().takeover.map((m) => m.recipientSeq)).toEqual([3]);
    await processor.sendAck();
    expect(acks.at(-1)).toMatchObject({ throughSeq: 3 });
  });

  test('in one contiguous response the purge runs before the earlier messages', async () => {
    const { processor, order } = setup();
    await processor.process(
      downlinkOf(
        message(1, 'field-notification', { code: 'team-changed', refs: {}, data: {} }),
        message(2, 'incident-disconnect'),
      ),
    );
    expect(order).toEqual(['purge:incident-disconnect', 'notification:team-changed']);
  });

  test('free text of a critical message from before a purge is not kept, later text is (FR-1012)', async () => {
    const { processor } = setup();
    const broadcast = (seq: number, text: string) =>
      message(seq, 'critical-broadcast', { text }, true);
    await processor.process(downlinkOf(broadcast(1, 'Meet at the north gate')));
    await processor.process(
      downlinkOf(
        broadcast(2, 'He was last seen near the well'),
        message(3, 'incident-disconnect', {}, true),
        broadcast(4, 'Leave the valley now'),
      ),
    );
    const texts = processor.store.getSnapshot().takeover.map((m) => [m.recipientSeq, m.text]);
    expect(texts).toEqual([
      [1, null],
      [2, null],
      [4, 'Leave the valley now'],
    ]);
  });
});

test('restores the last contiguous downlink sequence and pulls from it after reload', async () => {
  const storage = new IndexedDbStorage(
    `downlink-sequence-test-${++databaseNumber}`,
    new IDBFactory(),
    { persist: async () => true },
  );
  let afterSeq: number | undefined;
  const gateway = {
    pullDownlink: vi.fn(async (_id: string, after: number) => {
      afterSeq = after;
      return downlinkOf();
    }),
    ackDownlink: vi.fn(async () => undefined),
  } as unknown as FieldGateway;
  const makeProcessor = () =>
    new DownlinkProcessor({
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

  const first = makeProcessor();
  await first.reset('p1');
  await first.process(
    downlinkOf(message(1, 'field-notification', { code: 'team-changed' })),
    false,
  );
  await first.sendAck();

  const reloaded = makeProcessor();
  await reloaded.restore('p1');
  expect(reloaded.lastProcessedSeq).toBe(1);
  await reloaded.pull();
  expect(afterSeq).toBe(1);
});

test('restores a purge applied behind a gap and the held messages without applying twice', async () => {
  const storage = new IndexedDbStorage(`downlink-gap-test-${++databaseNumber}`, new IDBFactory(), {
    persist: async () => true,
  });
  const order: string[] = [];
  const gateway = {
    pullDownlink: vi.fn(async () => downlinkOf()),
    ackDownlink: vi.fn(async () => undefined),
  } as unknown as FieldGateway;
  const makeProcessor = () =>
    new DownlinkProcessor({
      gateway,
      clock: systemClock,
      storage,
      handlers: {
        onCollection: () => undefined,
        onPurge: (type) => {
          order.push(`purge:${type}`);
        },
        onCheckOutConfirmed: () => undefined,
        onResolved: () => undefined,
        onFieldNotification: () => undefined,
      },
    });

  const first = makeProcessor();
  await first.reset('p1');
  await first.process(
    downlinkOf(
      message(2, 'participation-removed'),
      message(3, 'critical-broadcast', { text: 'Return' }, true),
    ),
    false,
  );
  first.dispose();

  const reloaded = makeProcessor();
  await reloaded.restore('p1');
  expect(reloaded.store.getSnapshot()).toMatchObject({
    lastProcessedSeq: 0,
    fieldDataAvailable: false,
    takeover: [],
  });
  await reloaded.process(downlinkOf(message(1, 'alert')), false);
  expect(order).toEqual(['purge:participation-removed']);
  expect(reloaded.store.getSnapshot()).toMatchObject({
    lastProcessedSeq: 3,
    takeover: [{ recipientSeq: 3, kind: 'critical-broadcast' }],
  });
});

test('persists user acknowledgements until the server accepts them after reload', async () => {
  const storage = new IndexedDbStorage(
    `downlink-user-ack-test-${++databaseNumber}`,
    new IDBFactory(),
    { persist: async () => true },
  );
  const ackAttempts: { throughSeq: number; userAcknowledgedMessageIds?: string[] }[] = [];
  let offline = true;
  const gateway = {
    pullDownlink: vi.fn(async () => downlinkOf()),
    ackDownlink: vi.fn(async (ack: (typeof ackAttempts)[number]) => {
      ackAttempts.push(ack);
      if (offline) throw new Error('offline');
    }),
  } as unknown as FieldGateway;
  const makeProcessor = () =>
    new DownlinkProcessor({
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

  const first = makeProcessor();
  await first.reset('p1');
  await first.process(
    downlinkOf(message(1, 'critical-broadcast', { text: 'Return' }, true)),
    false,
  );
  await first.sendAck();
  const messageId = first.store.getSnapshot().takeover[0]!.messageId;
  expect(await first.acknowledge(messageId)).toBe(true);
  await first.sendAck();
  first.dispose();

  offline = false;
  const reloaded = makeProcessor();
  await reloaded.restore('p1');
  await reloaded.sendAck();
  expect(reloaded.store.getSnapshot().takeover).toEqual([]);
  expect(ackAttempts.at(-1)).toMatchObject({
    throughSeq: 1,
    userAcknowledgedMessageIds: [messageId],
  });
});
