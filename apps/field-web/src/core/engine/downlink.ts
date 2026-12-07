import type { DownlinkConfig } from '@sar/contracts';
import type { CollectionMode } from '../codes';
import type { AnyDownlinkMessage, FieldDownlink, FieldGateway } from '../gateway/field-gateway';
import { type Clock, type TimerHandle, toIso } from '../platform/clock';
import type { KeyValueStorage } from '../platform/storage';
import { createStore, type WritableStore } from '../store';
import type { DownlinkSnapshot, TakeoverMessage, ToastMessage } from '../types';

/*
 * Downlink processing (ICD-001 §4.2 client rules, §4.3): messages are applied once each in `recipientSeq` order; a
 * gap holds the later messages and asks for a pull; purge-type messages are applied before the others (rule 2), also
 * when they wait behind a gap (applied at once, once; their sequence is still acknowledged only when contiguous); an
 * unknown type keeps its sequence and is shown generically (OQ-061). Delivery is acknowledged by
 * `throughSeq`, the user's Acknowledge by `userAcknowledgedMessageIds` (FR-811 AC 2). S8-05 persists the sequence
 * state; the field hub push (§4.4) is Sprint 9 / S8-12.
 */

const PURGE_TYPES = new Set([
  'incident-disconnect',
  'participation-removed',
  'user-blocked',
  'purge-incident-data',
]);
const KNOWN_TOAST_TYPES = new Set(['field-notification', 'priority-event-resolved']);
/** Types handled without a visible message of their own. */
const SILENT_TYPES = new Set(['check-out-confirmed', 'alert', ...PURGE_TYPES]);
const TOAST_MS = 5000;
const MAX_TOASTS = 2;

interface DownlinkHandlers {
  onCollection(
    mode: CollectionMode,
    configVersion: number,
    config: DownlinkConfig | undefined,
  ): void;
  onPurge(type: string, at: string): void;
  onCheckOutConfirmed(eventId: string | null, at: string): void;
  onResolved(eventId: string, cause: string, at: string): void;
  /** A field notification may change the participation view (team, task): read it again. */
  onFieldNotification(code: string): void;
}

export interface DownlinkDeps {
  gateway: FieldGateway;
  clock: Clock;
  storage: KeyValueStorage;
  handlers: DownlinkHandlers;
}

interface DownlinkSequenceCheckpoint {
  participationId: string;
  lastSeq: number;
  ackedThrough: number;
}

interface QueuedToast {
  toast: Omit<ToastMessage, 'expiresAt'>;
  expiresAt: number | null;
}

const initial: DownlinkSnapshot = {
  takeover: [],
  toasts: [],
  queuedToasts: 0,
  fieldDataAvailable: true,
  purge: null,
  lastProcessedSeq: 0,
};

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export class DownlinkProcessor {
  private readonly writable: WritableStore<DownlinkSnapshot> = createStore(initial);
  readonly store = this.writable;
  private participationId: string | null = null;
  private lastSeq = 0;
  private held = new Map<number, AnyDownlinkMessage>();
  /** Purge-type messages behind a gap that were applied at once (rule 2); skipped when the gap closes. */
  private appliedEarly = new Set<number>();
  private takeover: TakeoverMessage[] = [];
  private toastQueue: QueuedToast[] = [];
  private toastTimer: TimerHandle | undefined;
  private ackedThrough = 0;
  private userAcks = new Set<string>();
  private acking: Promise<void> | null = null;
  private fieldDataAvailable = true;
  private purge: DownlinkSnapshot['purge'] = null;

  constructor(private readonly deps: DownlinkDeps) {}

  /** Starts a new participation's sequence (or ends it with null). */
  reset(participationId: string | null): void {
    this.participationId = participationId;
    this.lastSeq = 0;
    this.ackedThrough = 0;
    this.held.clear();
    this.appliedEarly.clear();
    this.takeover = [];
    this.toastQueue = [];
    this.userAcks.clear();
    this.fieldDataAvailable = true;
    this.purge = null;
    this.publish();
  }

  /** Restores the contiguous sequence before the startup pull (ICD-001 §4.2 rules 1 and 3). */
  async restore(participationId: string | null): Promise<void> {
    this.reset(participationId);
    if (!participationId) return;
    const saved = await this.deps.storage.get<DownlinkSequenceCheckpoint>(
      this.sequenceKey(participationId),
    );
    if (!saved || saved.participationId !== participationId) return;
    this.lastSeq = Math.max(0, saved.lastSeq);
    this.ackedThrough = Math.max(0, saved.ackedThrough);
    this.publish();
  }

  get lastProcessedSeq(): number {
    return this.lastSeq;
  }

  /** Pulls from the last contiguous sequence (rule 1, rule 3). False when the server was not reached. */
  async pull(): Promise<void> {
    const id = this.participationId;
    if (!id) return;
    const downlink = await this.deps.gateway.pullDownlink(id, this.lastSeq);
    if (this.participationId === id) await this.process(downlink, false);
  }

  /** Applies a downlink (from a batch result or a pull). Pulls again once when a gap remains. */
  async process(downlink: FieldDownlink, pullOnGap = true): Promise<void> {
    const at = toIso(this.deps.clock.now());
    this.deps.handlers.onCollection(
      downlink.collection.mode as CollectionMode,
      downlink.configVersion,
      downlink.config,
    );
    for (const message of downlink.messages) {
      if (message.recipientSeq > this.lastSeq) this.held.set(message.recipientSeq, message);
    }
    const run: AnyDownlinkMessage[] = [];
    while (this.held.has(this.lastSeq + 1)) {
      run.push(this.held.get(this.lastSeq + 1)!);
      this.held.delete(this.lastSeq + 1);
      this.lastSeq += 1;
    }
    // Rule 2: purge-type messages first (also those still behind a gap, at once), then the rest in recipientSeq order.
    const purges = [...run, ...this.held.values()]
      .filter((m) => PURGE_TYPES.has(m.type) && !this.appliedEarly.has(m.recipientSeq))
      .sort((a, b) => a.recipientSeq - b.recipientSeq);
    for (const message of purges) {
      this.apply(message, at);
      if (this.held.has(message.recipientSeq)) this.appliedEarly.add(message.recipientSeq);
    }
    for (const message of run) this.appliedEarly.delete(message.recipientSeq);
    for (const message of run.filter((m) => !PURGE_TYPES.has(m.type))) this.apply(message, at);
    await this.persistSequence();
    this.publish();
    if (run.length > 0) void this.sendAck();
    if (this.held.size > 0 && pullOnGap) await this.pull();
  }

  /** The user's Acknowledge of a takeover message (FR-811 AC 2). */
  acknowledge(messageId: string): boolean {
    const message = this.takeover.find((m) => m.messageId === messageId);
    if (!message) return false;
    this.takeover = this.takeover.filter((m) => m.messageId !== messageId);
    this.userAcks.add(messageId);
    this.publish();
    void this.sendAck();
    return true;
  }

  dismissToast(id: string): void {
    this.toastQueue = this.toastQueue.filter((t) => t.toast.id !== id);
    this.publish();
  }

  /** Sends what is not yet acknowledged; kept and retried on the next call when the server is not reached. */
  async sendAck(): Promise<void> {
    if (this.acking) return this.acking;
    const id = this.participationId;
    if (!id || (this.lastSeq <= this.ackedThrough && this.userAcks.size === 0)) return;
    const throughSeq = this.lastSeq;
    const ids = [...this.userAcks];
    let sent = false;
    this.acking = this.deps.gateway
      .ackDownlink({
        participationId: id,
        throughSeq,
        ...(ids.length > 0 ? { userAcknowledgedMessageIds: ids } : {}),
      })
      .then(
        async () => {
          sent = true;
          if (this.participationId === id) {
            this.ackedThrough = Math.max(this.ackedThrough, throughSeq);
            await this.persistSequence().catch(() => undefined);
          }
          for (const messageId of ids) this.userAcks.delete(messageId);
        },
        () => undefined,
      )
      .finally(() => {
        this.acking = null;
      });
    await this.acking;
    // Something new to acknowledge arrived meanwhile: send it now (a failure waits for the next downlink).
    if (sent && this.participationId === id) await this.sendAck();
  }

  dispose(): void {
    if (this.toastTimer !== undefined) this.deps.clock.clearTimeout(this.toastTimer);
    this.toastTimer = undefined;
  }

  private apply(message: AnyDownlinkMessage, at: string): void {
    const payload = (message.payload ?? {}) as Record<string, unknown>;
    const { handlers } = this.deps;
    if (PURGE_TYPES.has(message.type)) {
      this.fieldDataAvailable = false;
      this.purge = { type: message.type, at };
      handlers.onPurge(message.type, at);
    }
    switch (message.type) {
      case 'critical-broadcast':
        this.takeover.push({
          messageId: message.messageId,
          recipientSeq: message.recipientSeq,
          kind: 'critical-broadcast',
          type: message.type,
          createdAt: message.createdAt,
          receivedAt: at,
          templateCode: str(payload['templateCode']),
          text: str(payload['text']),
        });
        return;
      case 'check-out-confirmed':
        handlers.onCheckOutConfirmed(str(payload['eventId']), at);
        return;
      case 'priority-event-resolved': {
        const eventId = str(payload['eventId']);
        const cause = str(payload['cause']) ?? 'unknown';
        if (eventId) handlers.onResolved(eventId, cause, at);
        this.queueToast(message, cause, str(payload['eventType']));
        return;
      }
      case 'field-notification': {
        const code = str(payload['code']) ?? 'unknown';
        this.queueToast(message, code, null);
        handlers.onFieldNotification(code);
        return;
      }
      default:
        if (SILENT_TYPES.has(message.type)) return;
        // OQ-061: an unknown type is shown generically and never stalls later messages.
        if (message.requiresAck)
          this.takeover.push({
            messageId: message.messageId,
            recipientSeq: message.recipientSeq,
            kind: 'unknown',
            type: message.type,
            createdAt: message.createdAt,
            receivedAt: at,
            templateCode: null,
            text: null,
          });
        else this.queueToast(message, null, null);
    }
  }

  private queueToast(
    message: AnyDownlinkMessage,
    code: string | null,
    eventType: string | null,
  ): void {
    this.toastQueue.push({
      toast: {
        id: message.messageId,
        kind: KNOWN_TOAST_TYPES.has(message.type)
          ? (message.type as ToastMessage['kind'])
          : 'unknown',
        type: message.type,
        code,
        eventType,
        createdAt: message.createdAt,
      },
      expiresAt: null,
    });
  }

  /** Visible toasts: none over a takeover; at most two, each for 5 s from when it shows. */
  private visibleToasts(): ToastMessage[] {
    const now = this.deps.clock.now();
    this.toastQueue = this.toastQueue.filter((t) => t.expiresAt === null || t.expiresAt > now);
    if (this.takeover.length > 0) return [];
    const visible = this.toastQueue.slice(0, MAX_TOASTS);
    for (const t of visible) t.expiresAt ??= now + TOAST_MS;
    this.scheduleToastExpiry();
    return visible.map((t) => ({ ...t.toast, expiresAt: toIso(t.expiresAt!) }));
  }

  private scheduleToastExpiry(): void {
    if (this.toastTimer !== undefined) this.deps.clock.clearTimeout(this.toastTimer);
    this.toastTimer = undefined;
    const next = this.toastQueue.map((t) => t.expiresAt).filter((t): t is number => t !== null);
    if (next.length === 0) return;
    const wait = Math.max(0, Math.min(...next) - this.deps.clock.now());
    this.toastTimer = this.deps.clock.setTimeout(() => {
      this.toastTimer = undefined;
      this.publish();
    }, wait);
  }

  private publish(): void {
    const toasts = this.visibleToasts();
    this.writable.set({
      takeover: [...this.takeover],
      toasts,
      queuedToasts: Math.max(0, this.toastQueue.length - toasts.length),
      fieldDataAvailable: this.fieldDataAvailable,
      purge: this.purge,
      lastProcessedSeq: this.lastSeq,
    });
  }

  private sequenceKey(participationId: string): string {
    return `downlink.sequence.${participationId}`;
  }

  private async persistSequence(participationId = this.participationId): Promise<void> {
    if (!participationId) return;
    const checkpoint: DownlinkSequenceCheckpoint = {
      participationId,
      lastSeq: this.lastSeq,
      ackedThrough: this.ackedThrough,
    };
    await this.deps.storage.set(this.sequenceKey(participationId), checkpoint);
  }
}
