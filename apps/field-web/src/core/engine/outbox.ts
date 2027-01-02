import type { PriorityEvent } from '@sar/contracts';
import type { PriorityEventType } from '../codes';
import {
  type FieldGateway,
  GatewayError,
  isRetryable,
  reasonCodeOf,
  isBlockedCode,
} from '../gateway/field-gateway';
import { type Clock, type TimerHandle, toIso } from '../platform/clock';
import type { KeyValueStorage } from '../platform/storage';
import { createStore, type WritableStore } from '../store';
import type { OutboxSnapshot, PriorityEventView } from '../types';
import { backoffMs } from './retry';

/*
 * Priority channel (ICD-001 §3): every event is kept until it gets `202` (delivered, FR-508 AC 3) or a
 * non-retryable `4xx`; retries keep the same `eventId`, so a repeat returns the original response (NFR-303).
 * S8-05 persists the outbox in IndexedDB so it survives a reload; the delivery rules stay as here.
 */

interface Entry {
  readonly event: PriorityEvent;
  /** The check-out waits until the routine buffer is uploaded (FR-317 AC 3). */
  readonly flushFirst: boolean;
  delivery: 'pending' | 'delivered' | 'failed';
  attempt: number;
  notBefore: number;
}

export interface OutboxDeps {
  gateway: FieldGateway;
  clock: Clock;
  storage: KeyValueStorage;
  random: () => number;
  /** Uploads the routine buffer; true when it is empty afterwards. */
  flushRoutine(): Promise<boolean>;
  onDelivered(event: PriorityEvent): void | Promise<void>;
  /** A non-retryable rejection: the event will not be sent again. */
  onFailed(event: PriorityEvent, reasonCode: string): void | Promise<void>;
  onReachability(reached: boolean, reasonCode: string | null): void;
}

const RETRY_BASE_MS = 2000;
const OUTBOX_KEY = 'priority.outbox';

interface PersistedOutbox {
  entries: Entry[];
  views: PriorityEventView[];
}

export class PriorityOutbox {
  private entries: Entry[] = [];
  private views: PriorityEventView[] = [];
  private running = false;
  private rerun = false;
  private timer: TimerHandle | undefined;
  private writes: Promise<void> = Promise.resolve();
  private readonly writable: WritableStore<OutboxSnapshot> = createStore<OutboxSnapshot>({
    events: [],
  });
  readonly store = this.writable;

  constructor(private readonly deps: OutboxDeps) {}

  async init(): Promise<void> {
    const saved = await this.deps.storage.get<PersistedOutbox>(OUTBOX_KEY);
    if (!saved) return;
    this.entries = saved.entries;
    this.views = saved.views;
    this.publish();
  }

  /** Keeps the event, shows it as pending, and sends it immediately. */
  async submit(event: PriorityEvent, options: { flushFirst?: boolean } = {}): Promise<void> {
    if (this.entries.some((entry) => entry.event.eventId === event.eventId)) {
      await this.writes;
      void this.run();
      return;
    }
    this.entries.push({
      event,
      flushFirst: options.flushFirst ?? false,
      delivery: 'pending',
      attempt: 0,
      notBefore: 0,
    });
    if (event.type === 'false-alarm-cancel') {
      this.updateView(event.payload.cancelsEventId, (v) => ({
        ...v,
        cancellation: {
          eventId: event.eventId,
          delivery: 'pending',
          requestedAt: toIso(this.deps.clock.now()),
        },
      }));
    } else if (event.type === 'priority-event-details') {
      const { detailsForEventId, text } = event.payload;
      this.updateView(detailsForEventId, (v) => ({
        ...v,
        details: [
          ...v.details,
          { text, delivery: 'pending', addedAt: event.deviceTime, eventId: event.eventId },
        ],
      }));
    } else {
      const text =
        'payload' in event && event.payload && 'text' in event.payload
          ? event.payload.text
          : undefined;
      this.views.push({
        eventId: event.eventId,
        type: event.type as PriorityEventType,
        createdAt: event.deviceTime,
        delivery: 'pending',
        deliveredAt: null,
        failedReasonCode: null,
        details: text ? [{ text, delivery: 'sent', addedAt: event.deviceTime }] : [],
        resolution: null,
        cancellation: null,
      });
      this.publish();
    }
    await this.persist();
    void this.run();
  }

  view(eventId: string): PriorityEventView | undefined {
    return this.views.find((v) => v.eventId === eventId);
  }

  /** `priority-event-resolved` (FR-808, FR-807 AC 2). */
  async resolve(eventId: string, cause: string, at: string): Promise<void> {
    this.updateView(eventId, (v) => ({ ...v, resolution: { cause, at } }));
    await this.persist();
  }

  /** Empties the outbox (after a confirmed check-out). Undelivered events are kept. */
  async clearDelivered(): Promise<void> {
    const keep = new Set(
      this.entries.filter((e) => e.delivery === 'pending').map((e) => e.event.eventId),
    );
    this.entries = this.entries.filter((e) => keep.has(e.event.eventId));
    this.views = this.views.filter((v) => keep.has(v.eventId));
    this.publish();
    await this.persist();
  }

  get pendingCount(): number {
    return this.entries.filter((e) => e.delivery === 'pending').length;
  }

  dispose(): void {
    if (this.timer !== undefined) this.deps.clock.clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Sends every pending event that is due; one run at a time. */
  async run(): Promise<void> {
    if (this.running) {
      this.rerun = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.rerun = false;
        for (const entry of this.entries) {
          if (entry.delivery !== 'pending' || entry.notBefore > this.deps.clock.now()) continue;
          if (this.waitsForTarget(entry)) continue;
          await this.send(entry);
        }
      } while (this.rerun);
    } finally {
      this.running = false;
      this.scheduleRetry();
    }
  }

  /** Added text is sent after its event, so the server knows the event; it stays behind an unsent one. */
  private waitsForTarget(entry: Entry): boolean {
    const { event } = entry;
    if (event.type !== 'priority-event-details') return false;
    const target = this.entries.find((e) => e.event.eventId === event.payload.detailsForEventId);
    if (target?.delivery === 'failed') {
      entry.delivery = 'failed';
      this.setDelivery(entry, 'failed', null);
      void this.persist().catch(() => undefined);
      return true;
    }
    if (target?.delivery === 'pending') return true;
    // Texts arrive in the order they were written.
    const earlier = this.entries.slice(0, this.entries.indexOf(entry));
    return earlier.some(
      ({ event: other, delivery }) =>
        delivery === 'pending' &&
        other.type === 'priority-event-details' &&
        other.payload.detailsForEventId === event.payload.detailsForEventId,
    );
  }

  private async send(entry: Entry): Promise<void> {
    if (entry.flushFirst && !(await this.deps.flushRoutine())) {
      this.later(entry);
      await this.persist();
      return;
    }
    try {
      await this.deps.gateway.sendPriorityEvent(entry.event);
    } catch (error) {
      this.deps.onReachability(error instanceof GatewayError, reasonCodeOf(error));
      // A block is no verdict on the event: it waits, and after an unblock a call for help still raises its alert (OQ-221).
      if (isRetryable(error) || isBlockedCode(reasonCodeOf(error))) {
        this.later(entry);
        await this.persist();
      } else {
        entry.delivery = 'failed';
        this.setDelivery(entry, 'failed', reasonCodeOf(error));
        await this.persist();
        await this.deps.onFailed(entry.event, reasonCodeOf(error));
      }
      return;
    }
    entry.delivery = 'delivered';
    this.deps.onReachability(true, null);
    this.setDelivery(entry, 'delivered', null);
    await this.persist();
    await this.deps.onDelivered(entry.event);
  }

  private later(entry: Entry): void {
    entry.notBefore =
      this.deps.clock.now() + backoffMs(entry.attempt, RETRY_BASE_MS, this.deps.random);
    entry.attempt += 1;
  }

  private scheduleRetry(): void {
    if (this.timer !== undefined) this.deps.clock.clearTimeout(this.timer);
    this.timer = undefined;
    // A waiting text is sent by the run that delivers its event, so it needs no timer of its own.
    const due = this.entries
      .filter((e) => e.delivery === 'pending' && !this.waitsForTarget(e))
      .map((e) => e.notBefore);
    if (due.length === 0) return;
    const wait = Math.max(0, Math.min(...due) - this.deps.clock.now());
    this.timer = this.deps.clock.setTimeout(() => {
      this.timer = undefined;
      void this.run();
    }, wait);
  }

  private setDelivery(
    entry: Entry,
    delivery: 'delivered' | 'failed',
    reasonCode: string | null,
  ): void {
    const at = delivery === 'delivered' ? toIso(this.deps.clock.now()) : null;
    const event = entry.event;
    if (event.type === 'priority-event-details') {
      this.updateView(event.payload.detailsForEventId, (v) => ({
        ...v,
        details: v.details.map((d) =>
          d.eventId === event.eventId
            ? { ...d, delivery: delivery === 'delivered' ? 'sent' : 'held' }
            : d,
        ),
      }));
      return;
    }
    if (event.type === 'false-alarm-cancel') {
      this.updateView(event.payload.cancelsEventId, (v) =>
        v.cancellation ? { ...v, cancellation: { ...v.cancellation, delivery } } : v,
      );
      return;
    }
    this.updateView(event.eventId, (v) => ({
      ...v,
      delivery,
      deliveredAt: at,
      failedReasonCode: reasonCode,
    }));
  }

  private updateView(
    eventId: string,
    change: (view: PriorityEventView) => PriorityEventView,
  ): void {
    this.views = this.views.map((v) => (v.eventId === eventId ? change(v) : v));
    this.publish();
  }

  private publish(): void {
    this.writable.set({ events: [...this.views] });
  }

  private persist(): Promise<void> {
    const write = this.writes
      .catch(() => undefined)
      .then(() =>
        this.deps.storage.set(OUTBOX_KEY, {
          entries: this.entries,
          views: this.views,
        } satisfies PersistedOutbox),
      );
    this.writes = write;
    return write;
  }
}
