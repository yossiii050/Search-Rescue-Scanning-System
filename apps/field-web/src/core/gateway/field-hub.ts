import { HttpTransportType, HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { backoffMs } from '../engine/retry';
import type { ClockSkewMonitor } from '../clock-skew';
import type { Clock, TimerHandle } from '../platform/clock';

/*
 * Field hub client (S8-12, ICD-001 §4.4, `contracts/asyncapi/field-realtime.v1.yaml`): a speed channel only. The
 * client subscribes to its own participation as the owner; a pushed message is not applied from the socket: it
 * wakes a downlink pull (§4.3), and the downlink processor applies every message once, by `recipientSeq` (OQ-145).
 * Delivery and acknowledgement stay on the pull path, so a lost socket only delays messages until the next pull.
 */

/** The part of a SignalR `HubConnection` the client uses; tests pass a fake hub. */
export interface FieldHubConnection {
  start(): Promise<void>;
  stop(): Promise<void>;
  invoke<T = unknown>(methodName: string, ...args: unknown[]): Promise<T>;
  on(methodName: string, handler: (...args: unknown[]) => void): void;
  off(methodName: string, handler: (...args: unknown[]) => void): void;
  onclose(callback: (error?: Error) => void): void;
}

/** Builds one connection; the token is read on every (re)connect (ICD-002 §2.2: `access_token` on the upgrade). */
export type FieldHubConnectionFactory = (
  getAccessToken: () => Promise<string | null>,
) => FieldHubConnection;

/** The downlink a push wakes: `DownlinkProcessor` is one. */
export interface DownlinkPullTarget {
  readonly lastProcessedSeq: number;
  pull(): Promise<void>;
}

/** The port `createCore` uses: it follows the current participation (null: none). */
export interface DownlinkPush {
  follow(participationId: string | null, target: DownlinkPullTarget): void;
  dispose(): void;
}

/** A real `/hubs/field` connection over WebSockets through the edge gateway (as `/hubs/c2` in c2-web). */
export function signalRFieldHub(hubUrl: string): FieldHubConnectionFactory {
  return (getAccessToken) => {
    const connection = new HubConnectionBuilder()
      .withUrl(hubUrl, {
        transport: HttpTransportType.WebSockets,
        accessTokenFactory: async () => (await getAccessToken()) ?? '',
      })
      .configureLogging(LogLevel.Warning)
      .build();
    return {
      start: () => connection.start(),
      stop: () => connection.stop(),
      invoke: <T = unknown>(methodName: string, ...args: unknown[]) =>
        connection.invoke<T>(methodName, ...args),
      on: (methodName, handler) => connection.on(methodName, handler),
      off: (methodName, handler) => connection.off(methodName, handler),
      onclose: (callback) => connection.onclose(callback),
    };
  };
}

export interface FieldHubClientOptions {
  connect: FieldHubConnectionFactory;
  getAccessToken: () => Promise<string | null>;
  clock: Clock;
  random?: () => number;
  /** First reconnect delay; doubles with jitter up to `maxRetryMs` (NFR-304). */
  retryBaseMs?: number;
  maxRetryMs?: number;
  /** Reads the `serverTime` that `subscribeParticipation` answers with (ICD-001 §4.4), for the skew warning (S9-07). */
  clockSkew?: Pick<ClockSkewMonitor, 'observeRequest'>;
}

const ON_DOWNLINK = 'onDownlink';

/** `{ serverTime }` of the `subscribeParticipation` result (`field-realtime.v1.yaml`); anything else has none. */
const serverTimeOf = (result: unknown): unknown =>
  typeof result === 'object' && result !== null && 'serverTime' in result
    ? result.serverTime
    : undefined;

/**
 * Keeps one hub connection while a participation is followed: connect, `subscribeParticipation`, then a pull (a
 * (re)connection pulls first, §4.2 rule 3). A lost connection or a refused subscription is retried with backoff; no
 * token (signed out, S8-06) waits for the next retry. Pulls are serialized and coalesced: pushes that arrive during
 * a pull cause one more pull, not one each.
 */
export class FieldHubClient implements DownlinkPush {
  private readonly random: () => number;
  private readonly retryBaseMs: number;
  private readonly maxRetryMs: number;
  private connection: FieldHubConnection | null = null;
  private participationId: string | null = null;
  private target: DownlinkPullTarget | null = null;
  /** Bumped on every follow change and close: an older connect attempt sees that it is stale. */
  private generation = 0;
  private attempt = 0;
  private retryTimer: TimerHandle | undefined;
  private pulling: Promise<void> | null = null;
  private pullAgain = false;
  private disposed = false;

  constructor(private readonly options: FieldHubClientOptions) {
    this.random = options.random ?? Math.random;
    this.retryBaseMs = options.retryBaseMs ?? 1000;
    this.maxRetryMs = options.maxRetryMs ?? 30_000;
  }

  follow(participationId: string | null, target: DownlinkPullTarget): void {
    if (this.disposed) return;
    this.target = target;
    if (participationId === this.participationId) return;
    this.participationId = participationId;
    this.attempt = 0;
    this.restart();
  }

  dispose(): void {
    this.disposed = true;
    this.participationId = null;
    this.restart();
  }

  /** Drops the current connection (unsubscribing politely) and connects again for the followed participation. */
  private restart(): void {
    this.generation += 1;
    this.clearRetry();
    const old = this.connection;
    this.connection = null;
    if (old) {
      old.off(ON_DOWNLINK, this.onDownlink);
      void old.stop().catch(() => undefined);
    }
    if (this.participationId && !this.disposed) void this.connect(this.generation);
  }

  private async connect(generation: number): Promise<void> {
    const participationId = this.participationId!;
    const stale = () => generation !== this.generation;
    let connection: FieldHubConnection | null = null;
    try {
      if ((await this.options.getAccessToken()) === null) throw new Error('no access token');
      if (stale()) return;
      connection = this.options.connect(this.options.getAccessToken);
      connection.on(ON_DOWNLINK, this.onDownlink);
      connection.onclose(() => {
        if (this.connection !== connection) return;
        this.connection = null;
        this.generation += 1;
        this.scheduleRetry();
      });
      this.connection = connection;
      await connection.start();
      if (stale()) return;
      const hub = connection;
      const subscribe = () => hub.invoke<unknown>('subscribeParticipation', participationId);
      await (this.options.clockSkew
        ? this.options.clockSkew.observeRequest(subscribe, serverTimeOf)
        : subscribe());
      if (stale()) return;
      this.attempt = 0;
      this.requestPull();
    } catch {
      if (stale()) return;
      if (connection) {
        this.connection = null;
        connection.off(ON_DOWNLINK, this.onDownlink);
        void connection.stop().catch(() => undefined);
      }
      this.generation += 1;
      this.scheduleRetry();
    }
  }

  private scheduleRetry(): void {
    if (this.disposed || !this.participationId) return;
    this.clearRetry();
    const wait = backoffMs(this.attempt, this.retryBaseMs, this.random, this.maxRetryMs);
    this.attempt += 1;
    const generation = this.generation;
    this.retryTimer = this.options.clock.setTimeout(() => {
      this.retryTimer = undefined;
      if (generation === this.generation) void this.connect(generation);
    }, wait);
  }

  private clearRetry(): void {
    if (this.retryTimer !== undefined) this.options.clock.clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  /** `onDownlink(participationId, DownlinkMessage)`: a message already processed needs no pull. */
  private readonly onDownlink = (participationId: unknown, message: unknown): void => {
    if (participationId !== this.participationId || !this.target) return;
    const seq = (message as { recipientSeq?: unknown } | null)?.recipientSeq;
    if (typeof seq === 'number' && seq <= this.target.lastProcessedSeq) return;
    this.requestPull();
  };

  private requestPull(): void {
    if (this.pulling) {
      this.pullAgain = true;
      return;
    }
    this.pulling = (async () => {
      do {
        this.pullAgain = false;
        const target = this.target;
        if (!target || !this.participationId || this.disposed) return;
        // A failed pull is not retried here: the sync loop pulls on its own schedule.
        await target.pull().catch(() => undefined);
      } while (this.pullAgain);
    })().finally(() => {
      this.pulling = null;
    });
  }
}
