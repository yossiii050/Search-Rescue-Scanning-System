import { ApiError, createApiClient, type SarApiClient } from '@sar/api-client';
import type { AnyLiveMessage, ParticipantPosition, SubscribeIncidentResult } from '@sar/contracts';
import type { CancelTimer, Clock } from '../../shared/lib/clock';
import { backoffDelayMs } from './backoff';
import { formatStrictTime } from './rebase-fixture';
import { ServerClockTracker } from './server-clock';
import {
  createSignalRConnection,
  type HubConnectionFactory,
  type HubConnectionLike,
} from './signalr-connection';
import type {
  FeedHealth,
  FeedInfo,
  FeedStreamStatus,
  HubConnectionStatus,
  LiveIncidentFeed,
  MessageHandler,
  StreamName,
  StreamSnapshot,
  Unsubscribe,
} from './types';

/** Consecutive resyncs that still end in a gap before a stream becomes `failed` (ICD-002 §1.1 rule 1). */
const MAX_CONSECUTIVE_RESYNCS = 3;

const SERVED_STREAMS: readonly StreamName[] = ['telemetry', 'operations', 'coverage'];
const STREAM_SET = new Set<string>(['telemetry', 'operations', 'coverage']);
const KNOWN_TYPES = new Set<string>([
  'participant.positions.v1',
  'participant.comm-status.v1',
  'coverage.updated.v1',
  'coverage.gaps.v1',
  'participant.upserted.v1',
  'incident.updated.v1',
  'reference-point.upserted.v1',
  'subject.updated.v1',
  'log.entry-added.v1',
  'team.upserted.v1',
  'task.upserted.v1',
  'alert.upserted.v1',
  'broadcast.upserted.v1',
]);

/** Permissive wire envelope so unknown future message types can advance `seq` (ICD-002 §1.1 rule 5). */
interface WireLiveMessage {
  type: string;
  incidentId: string;
  stream: string;
  seq?: number;
  fromSeq?: number;
  time: string;
  data: Record<string, unknown>;
}

interface HubStreamState {
  status: FeedStreamStatus;
  wireLastSeq: number | undefined;
  emittedSeq: number;
  wireBuffer: Map<number, WireLiveMessage>;
  latestDeviceTime: Map<string, number>;
  loading: boolean;
  reloadAfterLoad: boolean;
  consecutiveResyncs: number;
  retryAttempt: number;
  cancelRetry: CancelTimer | undefined;
  loadToken: number;
  pendingHandoff: { snapshot: StreamSnapshot; postMessages: AnyLiveMessage[] } | undefined;
}

export interface HubFeedOptions {
  incidentId: string;
  apiBaseUrl: string;
  hubUrl: string;
  clock: Clock;
  getAccessToken?: () => string | undefined | Promise<string | undefined>;
  /** Called when the hub closes with `session.revoked` (ICD-002 v0.5 §2.2 rule 4). */
  onSessionRevoked?: () => void;
  /** Internal test seam: override the generated API client. */
  apiClient?: SarApiClient;
  /** Internal test seam: override the SignalR connection factory. */
  createConnection?: HubConnectionFactory;
}

/**
 * Live incident feed over SignalR (`/hubs/c2`) and generated OpenAPI snapshot clients (ICD-002 v0.5):
 * - Serves `telemetry`, `operations`, and `coverage` streams through the unified client algorithm (§1).
 * - Per-stream sequencing with `fromSeq` and latest-by-`deviceTime` merged position updates (§1).
 * - Server clock offset computed from `subscribeIncident` midpoint and refined from live message `time` (§2.1).
 * - Recovery policy: 3 consecutive gap-resyncs → `failed`; exponential backoff (1 s doubling, 30 s cap,
 *   ±20% jitter) for `failed` streams and hub reconnections via injected `Clock` (§1.1, NFR-801).
 * - On `session.revoked` close error, stops reconnecting and notifies `onSessionRevoked` (§2.2 rule 4).
 */
export class HubFeed implements LiveIncidentFeed {
  private readonly incidentId: string;
  private readonly hubUrl: string;
  private readonly clock: Clock;
  private readonly apiClient: SarApiClient;
  private readonly createConnection: HubConnectionFactory;
  private readonly onSessionRevoked: (() => void) | undefined;
  private readonly serverClock = new ServerClockTracker();

  private readonly handlers = new Set<MessageHandler>();
  private readonly healthListeners = new Set<() => void>();
  private readonly streams: Record<StreamName, HubStreamState>;

  private connectionStatus: HubConnectionStatus = 'disconnected';
  private hubErrorCode: string | undefined;
  private activeConnection: HubConnectionLike | undefined;
  private hubRetryAttempt = 0;
  private cancelHubRetry: CancelTimer | undefined;
  private session = 0;
  private subscribed = false;
  private healthSnapshot: FeedHealth;

  constructor(options: HubFeedOptions) {
    this.incidentId = options.incidentId;
    this.hubUrl = options.hubUrl;
    this.clock = options.clock;
    this.onSessionRevoked = options.onSessionRevoked;
    this.apiClient =
      options.apiClient ??
      createApiClient({
        baseUrl: options.apiBaseUrl,
        ...(options.getAccessToken ? { getAccessToken: options.getAccessToken } : {}),
      });
    this.createConnection =
      options.createConnection ?? ((url) => createSignalRConnection(url, options.getAccessToken));

    this.streams = {
      telemetry: createStreamState('idle'),
      operations: createStreamState('idle'),
      coverage: createStreamState('idle'),
    };
    this.healthSnapshot = this.buildHealthSnapshot();
  }

  describe(): Promise<FeedInfo> {
    if (!this.incidentId) {
      return Promise.reject(new Error('No incident ID configured for HubFeed'));
    }
    return Promise.resolve({
      incidentId: this.incidentId,
      streams: [...SERVED_STREAMS],
      serverTime: formatStrictTime(this.clock.now() + this.serverClock.getOffsetMs()),
    });
  }

  subscribe(handler: MessageHandler): Unsubscribe {
    this.handlers.add(handler);
    if (!this.subscribed) {
      this.subscribed = true;
      const currentSession = ++this.session;
      void this.connectHub(currentSession, false);
    }
    return () => {
      this.handlers.delete(handler);
      if (this.handlers.size === 0) {
        this.disconnectAll();
      }
    };
  }

  async loadSnapshot(stream: StreamName): Promise<StreamSnapshot> {
    const state = this.streams[stream];
    if (state.pendingHandoff) {
      const handoff = state.pendingHandoff;
      state.pendingHandoff = undefined;
      for (const message of handoff.postMessages) this.deliver(message);
      return handoff.snapshot;
    }

    this.cancelStreamRetry(state);
    state.loading = true;
    state.reloadAfterLoad = false;
    const token = ++state.loadToken;
    this.setStreamStatus(stream, state.wireLastSeq === undefined ? 'loading' : 'resyncing');

    try {
      const snapshot = await this.fetchSnapshot(stream);
      if (!this.isTokenActive(state, token)) return snapshot;
      state.loading = false;

      if (state.reloadAfterLoad) {
        state.reloadAfterLoad = false;
        return this.loadSnapshot(stream);
      }

      const reconciled = this.reconcileSnapshot(stream, state, snapshot);
      for (const message of reconciled.postMessages) this.deliver(message);
      if (reconciled.hadGap) {
        this.triggerStreamResync(stream, true);
      }
      return snapshot;
    } catch (error) {
      if (this.isTokenActive(state, token)) {
        state.loading = false;
        state.wireBuffer.clear();
        if (isStreamUnavailableApiError(error)) {
          this.setStreamStatus(stream, 'unavailable');
        } else {
          this.markStreamFailedAndScheduleRetry(stream, state);
        }
      }
      throw error;
    }
  }

  getHealth(): FeedHealth {
    return this.healthSnapshot;
  }

  subscribeHealth(listener: () => void): Unsubscribe {
    this.healthListeners.add(listener);
    return () => {
      this.healthListeners.delete(listener);
    };
  }

  private async fetchSnapshot(stream: StreamName): Promise<StreamSnapshot> {
    switch (stream) {
      case 'telemetry': {
        const snapshot = await this.apiClient.telemetry.getTelemetrySnapshot(this.incidentId);
        return { stream: 'telemetry', snapshot };
      }
      case 'operations': {
        const snapshot = await this.apiClient.operations.getOperationsSnapshot(this.incidentId);
        return { stream: 'operations', snapshot };
      }
      case 'coverage': {
        const snapshot = await this.apiClient.coverage.getCoverageSnapshot(this.incidentId);
        return { stream: 'coverage', snapshot };
      }
    }
  }

  private async connectHub(session: number, isReconnect: boolean): Promise<void> {
    if (!this.subscribed || session !== this.session) return;
    this.setConnectionStatus(isReconnect ? 'reconnecting' : 'connecting');

    const connection = this.createConnection(this.hubUrl);
    const onWire = (raw: unknown) => {
      if (session !== this.session || !this.subscribed) return;
      this.onWireMessage(raw);
    };
    connection.on('onMessage', onWire);
    connection.onclose((error) => {
      if (session !== this.session || !this.subscribed) return;
      if (this.activeConnection === connection) {
        this.activeConnection = undefined;
      }
      if (isSessionRevokedError(error)) {
        this.handleRevoked();
        return;
      }
      this.setConnectionStatus('reconnecting');
      this.scheduleHubReconnect(session);
    });

    try {
      await connection.start();
      if (!this.subscribed || session !== this.session) {
        void connection.stop().catch(() => undefined);
        return;
      }
      this.activeConnection = connection;

      const tStart = this.clock.now();
      const result = await connection.invoke<SubscribeIncidentResult>(
        'subscribeIncident',
        this.incidentId,
      );
      const tEnd = this.clock.now();

      if (!this.subscribed || session !== this.session) {
        void connection.stop().catch(() => undefined);
        return;
      }

      this.serverClock.recordSubscription(tStart, tEnd, result?.serverTime);
      this.hubRetryAttempt = 0;
      this.hubErrorCode = undefined;
      this.setConnectionStatus('connected');

      if (isReconnect) {
        for (const stream of SERVED_STREAMS) {
          if (this.streams[stream].status === 'unavailable') {
            this.setStreamStatus(stream, 'idle');
          }
          this.triggerStreamResync(stream, false);
        }
      }
    } catch (error) {
      if (!this.subscribed || session !== this.session) return;
      if (this.activeConnection === connection) {
        this.activeConnection = undefined;
      }
      void connection.stop().catch(() => undefined);
      if (isSessionRevokedError(error)) {
        this.handleRevoked();
        return;
      }
      const code = extractHubReasonCode(error);
      this.setHubErrorCode(code);
      if (code === 'incident.not-found' || code === 'auth.capability-missing') {
        this.subscribed = false;
        this.setConnectionStatus('disconnected');
        return;
      }
      this.setConnectionStatus('reconnecting');
      this.scheduleHubReconnect(session);
    }
  }

  private handleRevoked(): void {
    this.subscribed = false;
    this.session += 1;
    this.cancelHubRetry?.();
    this.cancelHubRetry = undefined;
    for (const stream of SERVED_STREAMS) {
      this.streams[stream].cancelRetry?.();
      this.streams[stream].cancelRetry = undefined;
    }
    this.setConnectionStatus('disconnected');
    this.onSessionRevoked?.();
  }

  private scheduleHubReconnect(session: number): void {
    this.cancelHubRetry?.();
    const delay = backoffDelayMs(this.hubRetryAttempt++, this.clock.random?.());
    this.cancelHubRetry = this.clock.setTimeout(() => {
      this.cancelHubRetry = undefined;
      if (!this.subscribed || session !== this.session) return;
      void this.connectHub(session, true);
    }, delay);
  }

  private disconnectAll(): void {
    this.subscribed = false;
    this.session += 1;
    this.cancelHubRetry?.();
    this.cancelHubRetry = undefined;
    for (const stream of SERVED_STREAMS) {
      const state = this.streams[stream];
      this.cancelStreamRetry(state);
      state.loadToken += 1;
      state.loading = false;
      state.pendingHandoff = undefined;
      state.wireBuffer.clear();
    }

    const connection = this.activeConnection;
    this.activeConnection = undefined;
    if (connection) {
      void connection
        .invoke('unsubscribeIncident', this.incidentId)
        .catch(() => undefined)
        .finally(() => {
          void connection.stop().catch(() => undefined);
        });
    }
    this.setConnectionStatus('disconnected');
  }

  private onWireMessage(raw: unknown): void {
    const message = asWireLiveMessage(raw);
    if (!message) return;

    if (this.serverClock.observeMessageTime(this.clock.now(), message.time)) {
      this.emitHealthChange();
    }

    if (message.stream === 'control' && message.type === 'alerts.summary-changed.v1') {
      this.deliver(message as unknown as AnyLiveMessage);
      return;
    }

    if (message.incidentId !== this.incidentId) return;

    if (message.stream === 'control') {
      if (message.type === 'stream.resync-required.v1') {
        const target = message.data.stream;
        if (typeof target === 'string' && isStreamName(target)) {
          if (this.streams[target].status !== 'unavailable') {
            this.triggerStreamResync(target, false);
          }
        }
      }
      return;
    }

    if (!isStreamName(message.stream)) return;
    const state = this.streams[message.stream];
    if (state.status === 'unavailable') return;
    if (typeof message.seq !== 'number') return;

    if (
      state.loading ||
      state.status === 'loading' ||
      state.status === 'resyncing' ||
      state.status === 'idle'
    ) {
      state.wireBuffer.set(message.seq, message);
      return;
    }

    if (state.status === 'failed' || state.wireLastSeq === undefined) return;
    if (message.seq <= state.wireLastSeq) return; // duplicate (ICD-002 §1 step 4)

    const first = message.fromSeq ?? message.seq;
    if (first > state.wireLastSeq + 1) {
      // Gap detected: keep message in buffer and reload the stream snapshot.
      state.wireBuffer.set(message.seq, message);
      this.triggerStreamResync(message.stream, true);
      return;
    }

    state.wireLastSeq = message.seq;
    state.pendingHandoff = undefined;
    const normalized = this.normalizeForDelivery(message, state);
    if (normalized) {
      state.emittedSeq += 1;
      this.deliver(withSeq(normalized, state.emittedSeq));
    }
  }

  private triggerStreamResync(stream: StreamName, countsAsGap: boolean): void {
    const state = this.streams[stream];
    if (!this.subscribed || state.status === 'unavailable') return;

    if (state.loading) {
      state.reloadAfterLoad = true;
      return;
    }

    if (countsAsGap) {
      state.consecutiveResyncs += 1;
      if (state.consecutiveResyncs > MAX_CONSECUTIVE_RESYNCS) {
        state.wireBuffer.clear();
        this.markStreamFailedAndScheduleRetry(stream, state);
        return;
      }
    } else {
      state.consecutiveResyncs = 0;
    }

    this.cancelStreamRetry(state);
    state.loading = true;
    state.reloadAfterLoad = false;
    const token = ++state.loadToken;
    this.setStreamStatus(stream, state.wireLastSeq === undefined ? 'loading' : 'resyncing');

    void this.fetchSnapshot(stream).then(
      (snapshot) => {
        if (!this.subscribed || !this.isTokenActive(state, token)) return;
        state.loading = false;

        if (state.reloadAfterLoad) {
          state.reloadAfterLoad = false;
          this.triggerStreamResync(stream, false);
          return;
        }

        const reconciled = this.reconcileSnapshot(stream, state, snapshot);
        state.pendingHandoff = { snapshot, postMessages: reconciled.postMessages };
        this.deliver({
          type: 'stream.resync-required.v1',
          incidentId: this.incidentId,
          stream: 'control',
          time: formatStrictTime(this.clock.now() + this.serverClock.getOffsetMs()),
          data: { stream, reasonCode: 'client.resync' },
        });
        // If no consumer called loadSnapshot synchronously, drop stale handoff on next message.
        if (reconciled.hadGap) {
          this.triggerStreamResync(stream, true);
        }
      },
      (error) => {
        if (!this.subscribed || !this.isTokenActive(state, token)) return;
        state.loading = false;
        state.wireBuffer.clear();
        if (isStreamUnavailableApiError(error)) {
          this.setStreamStatus(stream, 'unavailable');
        } else {
          this.markStreamFailedAndScheduleRetry(stream, state);
        }
      },
    );
  }

  private reconcileSnapshot(
    stream: StreamName,
    state: HubStreamState,
    result: StreamSnapshot,
  ): { postMessages: AnyLiveMessage[]; hadGap: boolean } {
    if (result.stream === 'telemetry') {
      state.latestDeviceTime.clear();
      for (const participant of result.snapshot.participants) {
        if (participant.position) {
          const parsed = Date.parse(participant.position.deviceTime);
          if (!Number.isNaN(parsed)) {
            state.latestDeviceTime.set(participant.participationId, parsed);
          }
        }
      }
    }

    let wireLast = result.snapshot.asOfSeq;
    let emitted = result.snapshot.asOfSeq;
    const pending = [...state.wireBuffer.values()]
      .filter((m) => (m.seq ?? 0) > wireLast)
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

    const postMessages: AnyLiveMessage[] = [];
    let hadGap = false;

    for (const message of pending) {
      const seq = message.seq ?? 0;
      if (seq <= wireLast) continue;
      const first = message.fromSeq ?? seq;
      if (first > wireLast + 1) {
        hadGap = true;
        break;
      }
      wireLast = seq;
      const normalized = this.normalizeForDelivery(message, state);
      if (normalized) {
        emitted += 1;
        postMessages.push(withSeq(normalized, emitted));
      }
    }

    state.wireLastSeq = wireLast;
    state.emittedSeq = emitted;
    state.wireBuffer = new Map(
      pending.filter((m) => (m.seq ?? 0) > wireLast).map((m) => [m.seq ?? 0, m]),
    );

    if (hadGap) {
      this.setStreamStatus(stream, 'resyncing');
    } else {
      state.wireBuffer.clear();
      state.consecutiveResyncs = 0;
      state.retryAttempt = 0;
      this.setStreamStatus(stream, 'live');
    }

    return { postMessages, hadGap };
  }

  private normalizeForDelivery(
    message: WireLiveMessage,
    state: HubStreamState,
  ): AnyLiveMessage | undefined {
    if (!KNOWN_TYPES.has(message.type)) {
      // Unknown message types advance the stream sequence and change nothing (ICD-002 §1.1 rule 5).
      return undefined;
    }
    if (message.type === 'participant.positions.v1') {
      const rawItems = (message.data as { items?: ParticipantPosition[] }).items;
      if (!Array.isArray(rawItems) || rawItems.length === 0) return undefined;
      const [first, ...rest] = filterLatestPositions(rawItems, state.latestDeviceTime);
      if (!first) return undefined;
      return {
        type: 'participant.positions.v1',
        incidentId: message.incidentId,
        stream: 'telemetry',
        seq: message.seq ?? 0,
        time: message.time,
        data: { items: [first, ...rest] },
      };
    }
    return message as unknown as AnyLiveMessage;
  }

  private markStreamFailedAndScheduleRetry(stream: StreamName, state: HubStreamState): void {
    this.setStreamStatus(stream, 'failed');
    if (!this.subscribed) return;
    this.cancelStreamRetry(state);
    const delay = backoffDelayMs(state.retryAttempt++, this.clock.random?.());
    const session = this.session;
    state.cancelRetry = this.clock.setTimeout(() => {
      state.cancelRetry = undefined;
      if (!this.subscribed || session !== this.session) return;
      this.triggerStreamResync(stream, false);
    }, delay);
  }

  private cancelStreamRetry(state: HubStreamState): void {
    state.cancelRetry?.();
    state.cancelRetry = undefined;
  }

  private isTokenActive(state: HubStreamState, token: number): boolean {
    return state.loadToken === token;
  }

  private setConnectionStatus(status: HubConnectionStatus): void {
    if (this.connectionStatus === status) return;
    this.connectionStatus = status;
    this.emitHealthChange();
  }

  private setHubErrorCode(code: string | undefined): void {
    if (this.hubErrorCode === code) return;
    this.hubErrorCode = code;
    this.emitHealthChange();
  }

  private setStreamStatus(stream: StreamName, status: FeedStreamStatus): void {
    if (this.streams[stream].status === status) return;
    this.streams[stream].status = status;
    this.emitHealthChange();
  }

  private buildHealthSnapshot(): FeedHealth {
    return {
      connection: this.connectionStatus,
      streams: {
        telemetry: this.streams.telemetry.status,
        operations: this.streams.operations.status,
        coverage: this.streams.coverage.status,
      },
      serverClockOffsetMs: this.serverClock.getOffsetMs(),
      ...(this.hubErrorCode !== undefined ? { hubErrorCode: this.hubErrorCode } : {}),
    };
  }

  private emitHealthChange(): void {
    this.healthSnapshot = this.buildHealthSnapshot();
    for (const listener of [...this.healthListeners]) listener();
  }

  private deliver(message: AnyLiveMessage): void {
    for (const handler of [...this.handlers]) handler(message);
  }
}

function createStreamState(status: FeedStreamStatus): HubStreamState {
  return {
    status,
    wireLastSeq: undefined,
    emittedSeq: 0,
    wireBuffer: new Map(),
    latestDeviceTime: new Map(),
    loading: false,
    reloadAfterLoad: false,
    consecutiveResyncs: 0,
    retryAttempt: 0,
    cancelRetry: undefined,
    loadToken: 0,
    pendingHandoff: undefined,
  };
}

function isStreamName(value: string): value is StreamName {
  return STREAM_SET.has(value);
}

function asWireLiveMessage(raw: unknown): WireLiveMessage | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const candidate = raw as Partial<WireLiveMessage>;
  if (
    typeof candidate.type !== 'string' ||
    typeof candidate.incidentId !== 'string' ||
    typeof candidate.stream !== 'string' ||
    typeof candidate.time !== 'string' ||
    candidate.data === null ||
    typeof candidate.data !== 'object'
  ) {
    return undefined;
  }
  return candidate as WireLiveMessage;
}

/**
 * Keeps only positions that are at least as new as the latest applied `deviceTime` per participation
 * (ICD-002 section 1 step 3: merged positions applied latest-by-`deviceTime`).
 */
function filterLatestPositions(
  items: readonly ParticipantPosition[],
  latestDeviceTime: Map<string, number>,
): ParticipantPosition[] {
  const latestInBatch = new Map<string, { item: ParticipantPosition; ms: number }>();
  for (const item of items) {
    const ms = Date.parse(item.deviceTime);
    if (Number.isNaN(ms)) continue;
    const prev = latestInBatch.get(item.participationId);
    if (!prev || ms >= prev.ms) {
      latestInBatch.set(item.participationId, { item, ms });
    }
  }

  const accepted: ParticipantPosition[] = [];
  for (const [participationId, { item, ms }] of latestInBatch) {
    const known = latestDeviceTime.get(participationId);
    if (known === undefined || ms >= known) {
      latestDeviceTime.set(participationId, ms);
      accepted.push(item);
    }
  }
  return accepted;
}

function withSeq(message: AnyLiveMessage, seq: number): AnyLiveMessage {
  if (message.stream === 'control') return message;
  const copy = { ...message, seq };
  delete (copy as { fromSeq?: number }).fromSeq;
  return copy;
}

function isStreamUnavailableApiError(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status === 503 && error.reasonCode === 'stream.unavailable'
  );
}

function isSessionRevokedError(error: unknown): boolean {
  if (error instanceof Error) {
    return error.message.includes('session.revoked');
  }
  if (typeof error === 'string') {
    return error.includes('session.revoked');
  }
  return false;
}

const KNOWN_HUB_REASON_CODES = [
  'incident.not-found',
  'incident.lookup-unavailable',
  'auth.capability-missing',
] as const;

function extractHubReasonCode(error: unknown): string | undefined {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  for (const code of KNOWN_HUB_REASON_CODES) {
    if (text.includes(code)) return code;
  }
  return undefined;
}
