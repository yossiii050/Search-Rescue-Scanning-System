import type { DownlinkConfig } from '@sar/contracts';
import type { CollectionMode } from '../codes';
import type { AnyDownlinkMessage, FieldDownlink, FieldGateway } from '../gateway/field-gateway';
import { type Clock, type TimerHandle, toIso } from '../platform/clock';
import type { KeyValueStorage } from '../platform/storage';
import { createStore, type WritableStore } from '../store';
import type {
  DownlinkSnapshot,
  TakeoverMessage,
  TeamAlertCopy,
  TeamAlertsSnapshot,
  ToastMessage,
} from '../types';
import { alertCopyOf, isVisibleChange, teamAlertsSnapshot } from './team-alerts';

/*
 * Downlink processing (ICD-001 §4.2 client rules, §4.3): messages are applied once each in `recipientSeq` order; a
 * gap holds the later messages and asks for a pull; purge-type messages are applied before the others (rule 2), also
 * when they wait behind a gap (applied at once, once; their sequence is still acknowledged only when contiguous); an
 * unknown type keeps its sequence and is shown generically (OQ-061). Delivery is acknowledged by
 * `throughSeq`, the user's Acknowledge by `userAcknowledgedMessageIds` (FR-811 AC 2). S8-05 persists this checkpoint
 * before acknowledging; the field hub push (§4.4) is Sprint 9 / S8-12. Team Leader `alert` copies (S9-12) are kept per
 * `alertId` in the same checkpoint and cleared by purge-type messages, the check-out confirmation, and a new
 * participation (FR-1008, FR-1012).
 */

const PURGE_TYPES = new Set([
  'incident-disconnect',
  'participation-removed',
  'user-blocked',
  'purge-incident-data',
]);
const KNOWN_TOAST_TYPES = new Set(['field-notification', 'priority-event-resolved', 'alert']);
/** Types handled without a visible message of their own. */
const SILENT_TYPES = new Set(['check-out-confirmed', ...PURGE_TYPES]);
const CHECKPOINT_PREFIX = 'downlink.sequence.';
const TOAST_MS = 5000;
const MAX_TOASTS = 2;

interface DownlinkHandlers {
  onCollection(
    mode: CollectionMode,
    configVersion: number,
    config: DownlinkConfig | undefined,
  ): void | Promise<void>;
  onPurge(type: string, at: string): void | Promise<void>;
  onCheckOutConfirmed(eventId: string | null, at: string): void | Promise<void>;
  onResolved(eventId: string, cause: string, at: string): void | Promise<void>;
  /** A field notification may change the participation view (team, task): read it again. */
  onFieldNotification(code: string): void | Promise<void>;
}

export interface DownlinkDeps {
  gateway: FieldGateway;
  clock: Clock;
  storage: KeyValueStorage;
  handlers: DownlinkHandlers;
}

interface DownlinkCheckpoint {
  participationId: string;
  lastSeq: number;
  ackedThrough: number;
  held?: [number, AnyDownlinkMessage][];
  appliedEarly?: number[];
  takeover?: TakeoverMessage[];
  toastQueue?: QueuedToast[];
  userAcks?: string[];
  fieldDataAvailable?: boolean;
  purge?: DownlinkSnapshot['purge'];
  teamAlerts?: TeamAlertCopy[];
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
  private readonly teamAlertsWritable: WritableStore<TeamAlertsSnapshot> = createStore(
    teamAlertsSnapshot([]),
  );
  /** Team Leader alert copies of the participation (S9-12). */
  readonly teamAlertsStore = this.teamAlertsWritable;
  private teamAlerts = new Map<string, TeamAlertCopy>();
  private teamAlertsChanged = false;
  /** Set by `endTeamAlerts()`; a new or restored participation starts open again. */
  private teamAlertsEnded = false;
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
  private processing: Promise<void> = Promise.resolve();
  private writes: Promise<void> = Promise.resolve();
  private fieldDataAvailable = true;
  private purge: DownlinkSnapshot['purge'] = null;

  constructor(private readonly deps: DownlinkDeps) {}

  /** Starts a new participation's sequence (or ends it with null). */
  async reset(participationId: string | null): Promise<void> {
    this.clearToastTimer();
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
    this.dropTeamAlerts();
    this.teamAlertsEnded = false;
    this.publish();
    await this.persistState();
    await this.dropOtherCheckpoints(participationId);
  }

  /** Restores the contiguous sequence before the startup pull (ICD-001 §4.2 rules 1 and 3). */
  async restore(participationId: string | null): Promise<void> {
    this.clearToastTimer();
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
    this.dropTeamAlerts();
    this.teamAlertsEnded = false;
    this.publish();
    if (!participationId) return;
    const saved = await this.deps.storage.get<DownlinkCheckpoint>(
      this.checkpointKey(participationId),
    );
    if (!saved || saved.participationId !== participationId) return;
    this.lastSeq = Math.max(0, saved.lastSeq);
    this.ackedThrough = Math.max(0, saved.ackedThrough);
    this.held = new Map(saved.held ?? []);
    this.appliedEarly = new Set(saved.appliedEarly ?? []);
    this.takeover = saved.takeover ?? [];
    this.toastQueue = saved.toastQueue ?? [];
    this.userAcks = new Set(saved.userAcks ?? []);
    this.fieldDataAvailable = saved.fieldDataAvailable ?? true;
    this.purge = saved.purge ?? null;
    this.teamAlerts = new Map((saved.teamAlerts ?? []).map((c) => [c.alertId, c]));
    if (this.teamAlerts.size > 0) this.teamAlertsChanged = true;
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
    const operation = this.processing.catch(() => undefined).then(() => this.processOne(downlink));
    this.processing = operation;
    await operation;
    if (this.held.size > 0 && pullOnGap) await this.pull();
  }

  private async processOne(downlink: FieldDownlink): Promise<void> {
    const at = toIso(this.deps.clock.now());
    await this.deps.handlers.onCollection(
      downlink.collection.mode as CollectionMode,
      downlink.configVersion,
      downlink.config,
    );
    for (const message of downlink.messages) {
      if (message.recipientSeq > this.lastSeq) this.held.set(message.recipientSeq, message);
    }
    const run: AnyDownlinkMessage[] = [];
    let nextSeq = this.lastSeq;
    while (this.held.has(nextSeq + 1)) {
      run.push(this.held.get(nextSeq + 1)!);
      nextSeq += 1;
    }
    // Rule 2: purge-type messages first (also those still behind a gap, at once), then the rest in recipientSeq order.
    const purges = [
      ...new Map([...run, ...this.held.values()].map((m) => [m.recipientSeq, m])).values(),
    ]
      .filter((m) => PURGE_TYPES.has(m.type) && !this.appliedEarly.has(m.recipientSeq))
      .sort((a, b) => a.recipientSeq - b.recipientSeq);
    for (const message of purges) {
      await this.apply(message, at);
      if (this.held.has(message.recipientSeq)) this.appliedEarly.add(message.recipientSeq);
    }
    for (const message of run.filter((m) => !PURGE_TYPES.has(m.type)))
      await this.apply(message, at);
    for (const message of run) {
      this.held.delete(message.recipientSeq);
      this.appliedEarly.delete(message.recipientSeq);
    }
    this.lastSeq = nextSeq;
    this.publish();
    await this.persistState();
    if (run.length > 0 || this.lastSeq > this.ackedThrough || this.userAcks.size > 0)
      void this.sendAck();
  }

  /** The user's Acknowledge of a takeover message (FR-811 AC 2). */
  async acknowledge(messageId: string): Promise<boolean> {
    const message = this.takeover.find((m) => m.messageId === messageId);
    if (!message) return false;
    this.takeover = this.takeover.filter((m) => m.messageId !== messageId);
    this.userAcks.add(messageId);
    this.publish();
    await this.persistState();
    void this.sendAck();
    return true;
  }

  async dismissToast(id: string): Promise<void> {
    this.toastQueue = this.toastQueue.filter((t) => t.toast.id !== id);
    this.publish();
    await this.persistState();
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
            await this.persistState().catch(() => undefined);
          }
          for (const messageId of ids) this.userAcks.delete(messageId);
          if (this.participationId === id) await this.persistState().catch(() => undefined);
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
    this.clearToastTimer();
  }

  private clearToastTimer(): void {
    if (this.toastTimer !== undefined) this.deps.clock.clearTimeout(this.toastTimer);
    this.toastTimer = undefined;
  }

  private async apply(message: AnyDownlinkMessage, at: string): Promise<void> {
    const payload = (message.payload ?? {}) as Record<string, unknown>;
    const { handlers } = this.deps;
    if (PURGE_TYPES.has(message.type)) {
      this.fieldDataAvailable = false;
      this.purge = { type: message.type, at, seq: message.recipientSeq };
      // FR-1012: free text from before the purge is cached incident data. Its takeover stays for the Acknowledge, with the generic text.
      this.takeover = this.takeover.map((m) =>
        m.recipientSeq < message.recipientSeq ? { ...m, text: null } : m,
      );
      this.dropTeamAlerts(); // FR-1008, FR-1012: no alert copy (positions are Personal) after a purge.
      await handlers.onPurge(message.type, at);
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
          text: this.purge && message.recipientSeq < this.purge.seq ? null : str(payload['text']),
        });
        return;
      case 'check-out-confirmed':
        // The core clears the copies through `endTeamAlerts()` once it accepts the confirmation (FR-1012).
        await handlers.onCheckOutConfirmed(str(payload['eventId']), at);
        return;
      case 'alert':
        this.applyAlertCopy(message);
        return;
      case 'priority-event-resolved': {
        const eventId = str(payload['eventId']);
        const cause = str(payload['cause']) ?? 'unknown';
        if (eventId) await handlers.onResolved(eventId, cause, at);
        this.queueToast(message, cause, str(payload['eventType']));
        return;
      }
      case 'field-notification': {
        const code = str(payload['code']) ?? 'unknown';
        this.queueToast(message, code, null);
        await handlers.onFieldNotification(code);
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

  /** ADR-0025 rule 13: the latest copy per `alertId` replaces the earlier one; a visible change shows a toast. */
  private applyAlertCopy(message: AnyDownlinkMessage): void {
    // FR-1008, FR-1012: after a purge-type message (applied first, rule 2, so also one later in the same response)
    // or after the participation ended, no copy is kept; its sequence is still acknowledged.
    if (!this.fieldDataAvailable || this.teamAlertsEnded) return;
    const copy = alertCopyOf(message);
    if (!copy) return; // Not an `AlertPayload`: its sequence is still acknowledged (never stalls the downlink).
    const previous = this.teamAlerts.get(copy.alertId);
    if (previous && previous.recipientSeq >= copy.recipientSeq) return;
    this.teamAlerts.set(copy.alertId, copy);
    this.teamAlertsChanged = true;
    if (isVisibleChange(previous, copy)) this.queueToast(message, copy.type, null);
  }

  /**
   * The participation ended on this phone (check-out confirmed by the server, or ended locally under OQ-094): drop
   * the alert copies from memory and from the stored checkpoint, and keep none that arrive later (FR-1012).
   */
  async endTeamAlerts(): Promise<void> {
    this.teamAlertsEnded = true;
    this.dropTeamAlerts();
    this.publish();
    await this.persistState();
  }

  /**
   * The server refuses this user everything, so no purge message can come (FR-1009, #453): drop the alert copies, the
   * messages not yet applied and the free text held here. The data flag is left alone, so that an unblocked user gets
   * the incident back with the next view.
   */
  async dropCopies(): Promise<void> {
    this.held.clear();
    this.appliedEarly.clear();
    this.takeover = this.takeover.map((m) => ({ ...m, text: null }));
    this.dropTeamAlerts();
    this.publish();
    await this.persistState();
  }

  private dropTeamAlerts(): void {
    this.toastQueue = this.toastQueue.filter((t) => t.toast.kind !== 'alert');
    if (this.teamAlerts.size === 0) return;
    this.teamAlerts = new Map();
    this.teamAlertsChanged = true;
  }

  /**
   * A new participation: the checkpoints of earlier participations (their sequence, toasts, and alert copies) are of
   * no further use and are removed from the phone (FR-1012).
   */
  private async dropOtherCheckpoints(participationId: string | null): Promise<void> {
    const keep = participationId ? this.checkpointKey(participationId) : null;
    const write = this.writes
      .catch(() => undefined)
      .then(async () => {
        const stale = (await this.deps.storage.keys(CHECKPOINT_PREFIX)).filter((k) => k !== keep);
        if (stale.length > 0) await this.deps.storage.deleteMany(stale);
      });
    this.writes = write;
    await write;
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
      void this.persistState().catch(() => undefined);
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
    if (this.teamAlertsChanged) {
      this.teamAlertsChanged = false;
      this.teamAlertsWritable.set(teamAlertsSnapshot(this.teamAlerts.values()));
    }
  }

  private checkpointKey(participationId: string): string {
    return `${CHECKPOINT_PREFIX}${participationId}`;
  }

  private persistState(participationId = this.participationId): Promise<void> {
    if (!participationId) return Promise.resolve();
    const checkpoint: DownlinkCheckpoint = {
      participationId,
      lastSeq: this.lastSeq,
      ackedThrough: this.ackedThrough,
      held: [...this.held.entries()],
      appliedEarly: [...this.appliedEarly],
      takeover: this.takeover,
      toastQueue: this.toastQueue,
      userAcks: [...this.userAcks],
      fieldDataAvailable: this.fieldDataAvailable,
      purge: this.purge,
      teamAlerts: [...this.teamAlerts.values()],
    };
    const write = this.writes
      .catch(() => undefined)
      .then(() => this.deps.storage.set(this.checkpointKey(participationId), checkpoint));
    this.writes = write;
    return write;
  }
}
