// @vitest-environment node
// LoopbackFieldGateway against ICD-001 §2.3 to §4.3 and ICD-004 v0.7 §1.21 (S8-02 AC 3 and the negative cases).
import type { LocationBatch, LocationReport, PriorityEvent } from '@sar/contracts';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { check } from '../../test/contracts';
import { demoFixture } from '../fixture/demo-fixture';
import { systemClock, toIso } from '../platform/clock';
import { createSettableSignal } from '../platform/signals';
import { GatewayError, NetworkError } from './field-gateway';
import { LoopbackFieldGateway } from './loopback-gateway';

const fixture = demoFixture();
const EXERCISE = fixture.incidents[0]!.incident.incidentId;
const DEMOBILIZING = fixture.incidents[1]!.incident.incidentId;
const START = Date.parse('2026-12-07T08:00:00.000Z');

let gateway: LoopbackFieldGateway;
let ids = 0;
const id = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  gateway = new LoopbackFieldGateway({ fixture, clock: systemClock, newId: id });
});
afterEach(() => {
  gateway.dispose();
  vi.useRealTimers();
});

const join = async () =>
  gateway.requestJoin(EXERCISE, { requestId: id(), dataNoticeAcceptedAt: toIso(Date.now()) });

async function joinAndScan(): Promise<string> {
  const p = await join();
  await gateway.changeState(p.participationId, { targetState: 'scanning', expectedVersion: 1 });
  return p.participationId;
}

const report = (
  seq: number,
  at = Date.now(),
  extra: Partial<LocationReport> = {},
): LocationReport => ({
  seq,
  deviceTime: toIso(at),
  lat: 31.782,
  lon: 34.927,
  horizontalAccuracyM: 6,
  ...extra,
});

const batch = (
  participationId: string,
  reports: LocationReport[],
  batchId = id(),
): LocationBatch => ({
  batchId,
  participationId,
  sourceId: 'web-test',
  sourceType: 'phone',
  precisionClass: 'consumer-gnss',
  sentAt: toIso(Date.now()),
  reports: reports as LocationBatch['reports'],
});

const sos = (participationId: string, eventId = id()): PriorityEvent => ({
  eventId,
  participationId,
  sourceId: 'web-test',
  sourceType: 'phone',
  deviceTime: toIso(Date.now()),
  type: 'sos',
});

const checkOutEvent = (participationId: string): PriorityEvent =>
  ({ ...sos(participationId), type: 'check-out' }) as PriorityEvent;

async function rejection(promise: Promise<unknown>): Promise<GatewayError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(GatewayError);
  return error as GatewayError;
}

describe('routine batches (ICD-001 §2)', () => {
  test('a repeated batchId returns the original result, not a second count', async () => {
    const p = await joinAndScan();
    await vi.advanceTimersByTimeAsync(1000);
    const body = batch(p, [report(0), report(1)]);
    const first = await gateway.uploadBatch(body);
    expect(first).toMatchObject({ acceptedCount: 2, duplicateCount: 0, rejected: [] });

    await vi.advanceTimersByTimeAsync(30_000);
    const again = await gateway.uploadBatch({ ...body, sentAt: toIso(Date.now()) });
    expect({ ...again, downlink: null }).toEqual({ ...first, downlink: null });
    expect(
      check('BatchResult', { ...again, downlink: { ...again.downlink, messages: [] } }),
    ).toEqual([]);
  });

  test('a known (sourceId, seq) in a new batch counts as a duplicate', async () => {
    const p = await joinAndScan();
    await vi.advanceTimersByTimeAsync(1000);
    await gateway.uploadBatch(batch(p, [report(0)]));
    const result = await gateway.uploadBatch(batch(p, [report(0), report(1)]));
    expect(result).toMatchObject({ acceptedCount: 1, duplicateCount: 1 });
  });

  test('409 batch.id-conflict for a batchId of another participation', async () => {
    const first = await joinAndScan();
    await vi.advanceTimersByTimeAsync(1000);
    const body = batch(first, [report(0)]);
    await gateway.uploadBatch(body);
    await gateway.sendPriorityEvent(checkOutEvent(first));
    await vi.advanceTimersByTimeAsync(2000); // the fixture confirms the check-out after 1.5 s
    const second = await joinAndScan();
    const error = await rejection(gateway.uploadBatch({ ...body, participationId: second }));
    expect([error.status, error.reasonCode]).toEqual([409, 'batch.id-conflict']);
  });

  test('semantic rejections per report (§2.5), the rest of the batch accepted', async () => {
    const p = await join();
    const beforeScan = Date.now();
    await vi.advanceTimersByTimeAsync(1000);
    await gateway.changeState(p.participationId, { targetState: 'scanning', expectedVersion: 1 });
    await vi.advanceTimersByTimeAsync(1000);
    const result = await gateway.uploadBatch(
      batch(p.participationId, [
        report(0),
        report(1, beforeScan),
        report(2, Date.now(), { lon: 200 }),
        report(3, Date.now() + 120_000),
      ]),
    );
    expect(result.acceptedCount).toBe(1);
    expect(result.rejected).toEqual([
      { seq: 1, reasonCode: 'report.outside-collection-window' },
      { seq: 2, reasonCode: 'report.invalid-coordinates' },
      { seq: 3, reasonCode: 'report.future-time' },
    ]);
  });

  test('reports after the end of the participation are rejected, earlier buffered ones accepted (FR-516)', async () => {
    const p = await joinAndScan();
    await vi.advanceTimersByTimeAsync(1000);
    const beforeEnd = Date.now();
    await gateway.sendPriorityEvent(checkOutEvent(p));
    await vi.advanceTimersByTimeAsync(5000);
    const result = await gateway.uploadBatch(batch(p, [report(0, beforeEnd), report(1)]));
    expect(result.acceptedCount).toBe(1);
    expect(result.rejected).toEqual([{ seq: 1, reasonCode: 'report.after-participation-end' }]);
  });

  test('404 participation.not-found and 400 for an empty batch', async () => {
    expect((await rejection(gateway.uploadBatch(batch(id(), [report(0)])))).reasonCode).toBe(
      'participation.not-found',
    );
    const p = await joinAndScan();
    expect((await rejection(gateway.uploadBatch(batch(p, [])))).status).toBe(400);
  });
});

describe('priority events (ICD-001 §3)', () => {
  test('a repeated eventId returns the original 202 response', async () => {
    const p = await joinAndScan();
    const event = sos(p);
    const first = await gateway.sendPriorityEvent(event);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await gateway.sendPriorityEvent(event)).toEqual(first);
    expect(check('PriorityEventResult', first)).toEqual([]);
  });

  test('409 event.id-conflict for an eventId of another participation', async () => {
    const first = await joinAndScan();
    const event = sos(first);
    await gateway.sendPriorityEvent(event);
    await gateway.sendPriorityEvent(checkOutEvent(first));
    await vi.advanceTimersByTimeAsync(2000);
    const second = await joinAndScan();
    const error = await rejection(gateway.sendPriorityEvent({ ...event, participationId: second }));
    expect([error.status, error.reasonCode]).toEqual([409, 'event.id-conflict']);
  });

  test('check-out enqueues check-out-confirmed with its eventId (ICD-004 §1.21 rule 6)', async () => {
    const p = await joinAndScan();
    const checkOut = checkOutEvent(p);
    await gateway.sendPriorityEvent(checkOut);
    await vi.advanceTimersByTimeAsync(1500);
    const downlink = await gateway.pullDownlink(p);
    const confirmed = downlink.messages.find((m) => m.type === 'check-out-confirmed');
    expect(confirmed).toMatchObject({ requiresAck: false, payload: { eventId: checkOut.eventId } });
    expect(downlink.collection.mode).toBe('stop');
    expect((await gateway.getParticipation(p)).participation.state).toBe('checked-out');
  });

  test('a false alarm resolves the cancelled event with cause false-alarm (FR-807 AC 2)', async () => {
    const p = await joinAndScan();
    const alarm = sos(p);
    await gateway.sendPriorityEvent(alarm);
    await gateway.sendPriorityEvent({
      ...sos(p),
      type: 'false-alarm-cancel',
      payload: { cancelsEventId: alarm.eventId },
    } as PriorityEvent);
    await vi.advanceTimersByTimeAsync(1500);
    const resolved = (await gateway.pullDownlink(p)).messages.find(
      (m) => m.type === 'priority-event-resolved',
    );
    expect(resolved?.payload).toEqual({
      eventId: alarm.eventId,
      eventType: 'sos',
      cause: 'false-alarm',
    });
  });
});

describe('downlink (ICD-001 §4)', () => {
  test('contiguous recipientSeq, pull after a sequence, ack by throughSeq, config only when changed', async () => {
    const p = await joinAndScan();
    const first = await gateway.pullDownlink(p);
    expect(first.config).toMatchObject({ samplingIntervalSec: 2, uploadIntervalSec: 5 });
    expect((await gateway.pullDownlink(p)).config).toBeUndefined();

    await vi.advanceTimersByTimeAsync(2000); // the fixture's task assignment and its notification
    gateway.trigger('critical-broadcast');
    gateway.trigger('unknown-type');
    const all = await gateway.pullDownlink(p);
    expect(all.messages.map((m) => m.recipientSeq)).toEqual([1, 2, 3]);
    expect((await gateway.pullDownlink(p, 2)).messages.map((m) => m.recipientSeq)).toEqual([3]);

    await gateway.ackDownlink({
      participationId: p,
      throughSeq: 2,
      userAcknowledgedMessageIds: [all.messages[1]!.messageId],
    });
    expect((await gateway.pullDownlink(p)).messages.map((m) => m.recipientSeq)).toEqual([3]);
    expect(gateway.userAcknowledged(p)).toEqual([all.messages[1]!.messageId]);
    const error = await rejection(gateway.ackDownlink({ participationId: p, throughSeq: 9 }));
    expect(error.reasonCode).toBe('downlink.ack-invalid');
  });

  test('participation-removed ends the participation, purges the view, and rejects later reports', async () => {
    const p = await joinAndScan();
    gateway.trigger('participation-removed');
    const view = await gateway.getParticipation(p);
    expect(view).toEqual({
      participation: expect.objectContaining({ state: 'removed', endReason: 'removed' }),
      // Only the context the schema requires (OQ-127): no area, team, or task.
      incident: { incidentId: EXERCISE, mode: 'exercise', name: expect.any(String) },
      fieldDataAvailable: false,
    });
    await vi.advanceTimersByTimeAsync(1000);
    const result = await gateway.uploadBatch(batch(p, [report(0)]));
    expect(result.rejected).toEqual([{ seq: 0, reasonCode: 'report.after-participation-end' }]);
  });
});

describe('join and state (ICD-004 v0.7 §1.21, provisional: OQ-065)', () => {
  test('the incident list is newest first and shows my participation', async () => {
    const before = await gateway.listIncidents();
    expect(before.items.map((i) => i.incidentId)).toEqual([EXERCISE, DEMOBILIZING]);
    const p = await join();
    const after = await gateway.listIncidents();
    expect(after.items[0]?.myParticipation).toEqual({
      participationId: p.participationId,
      state: 'joined',
      version: 1,
    });
  });

  test('a Trained user joins as joined; a repeated requestId returns the original', async () => {
    const request = { requestId: id(), dataNoticeAcceptedAt: toIso(Date.now()) };
    const first = await gateway.requestJoin(EXERCISE, request);
    expect(first).toMatchObject({
      state: 'joined',
      trustLevel: 'trained',
      isSimulated: false,
      version: 1,
    });
    expect(await gateway.requestJoin(EXERCISE, request)).toEqual(first);
  });

  test('rejections in the order of rule 3', async () => {
    const request = () => ({ requestId: id(), dataNoticeAcceptedAt: toIso(Date.now()) });
    expect((await rejection(gateway.requestJoin(id(), request()))).reasonCode).toBe(
      'incident.not-found',
    );
    expect((await rejection(gateway.requestJoin(DEMOBILIZING, request()))).reasonCode).toBe(
      'incident.not-accepting-joins',
    );
    const p = await join();
    expect((await rejection(gateway.requestJoin(EXERCISE, request()))).reasonCode).toBe(
      'participation.already-active',
    );
    gateway.trigger('participation-removed');
    const rejoin = await rejection(gateway.requestJoin(EXERCISE, request()));
    expect([rejoin.status, rejoin.reasonCode]).toEqual([403, 'participation.rejoin-not-allowed']);
    expect(p.state).toBe('joined');
  });

  test('state changes check the version and the transition (§1.4)', async () => {
    const p = await join();
    const conflict = await rejection(
      gateway.changeState(p.participationId, { targetState: 'scanning', expectedVersion: 7 }),
    );
    expect([conflict.status, conflict.reasonCode]).toEqual([409, 'concurrency.version-conflict']);
    const transition = await rejection(
      gateway.changeState(p.participationId, { targetState: 'paused', expectedVersion: 1 }),
    );
    expect([transition.status, transition.reasonCode]).toEqual([
      422,
      'participation.transition-not-allowed',
    ]);
    const scanning = await gateway.changeState(p.participationId, {
      targetState: 'scanning',
      expectedVersion: 1,
    });
    expect(scanning).toMatchObject({ state: 'scanning', version: 2 });
  });
});

describe('network loss', () => {
  test('the switch and the browser offline signal both fail every call with NetworkError', async () => {
    const p = await joinAndScan();
    gateway.setNetworkAvailable(false);
    await expect(gateway.pullDownlink(p)).rejects.toBeInstanceOf(NetworkError);
    gateway.setNetworkAvailable(true);
    await expect(gateway.pullDownlink(p)).resolves.toBeDefined();

    const online = createSettableSignal(false);
    const offline = new LoopbackFieldGateway({ fixture, clock: systemClock, online });
    await expect(offline.listIncidents()).rejects.toBeInstanceOf(NetworkError);
    online.set(true);
    await expect(offline.listIncidents()).resolves.toHaveProperty('items');
  });
});
