import type {
  AnyLiveMessage,
  CoverageSnapshot,
  OperationsSnapshot,
  TelemetrySnapshot,
  Time,
} from '@sar/contracts';

/** Streams that carry a contiguous sequence per incident (ICD-002 section 1). */
export type StreamName = 'telemetry' | 'operations' | 'coverage';

/** A snapshot of one stream (ICD-002 section 4). The body carries `asOfSeq`. */
export type StreamSnapshot =
  | { stream: 'telemetry'; snapshot: TelemetrySnapshot }
  | { stream: 'operations'; snapshot: OperationsSnapshot }
  | { stream: 'coverage'; snapshot: CoverageSnapshot };

export type MessageHandler = (message: AnyLiveMessage) => void;
export type Unsubscribe = () => void;

/** Connection state of the live transport (ICD-002 section 1.1). */
export type HubConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

/** Health status of one stream as observed by the feed (ICD-002 section 1.1). */
export type FeedStreamStatus = 'idle' | 'loading' | 'live' | 'resyncing' | 'failed' | 'unavailable';

/** Connection health, per-stream status, and server clock offset exposed by a feed. */
export interface FeedHealth {
  connection: HubConnectionStatus;
  streams: Readonly<Record<StreamName, FeedStreamStatus>>;
  /** Estimated `serverTime - localTime` in milliseconds (ICD-002 section 2.1). Zero for recorded playback. */
  serverClockOffsetMs: number;
  /** Latest hub subscription error code (ICD-002 §2.2 rule 3), e.g. `incident.not-found` or `incident.lookup-unavailable`. */
  hubErrorCode?: string;
}

export interface FeedInfo {
  incidentId: string;
  streams: readonly StreamName[];
  /** Server time at subscription, in strict UTC milliseconds (ICD-002 sections 2.1 and 6). */
  serverTime?: Time;
  /** When the incident opened, if the feed knows it (the recorded run: when playback started; OQ-044). */
  openedAt?: Time;
}

/**
 * The source of live incident data. The incident state is built only through this interface, so it
 * cannot tell a recorded fixture from the real hub (ICD-002 section 6, S1-05 AC 3).
 *
 * Contract, following the client algorithm of ICD-002 section 1:
 * - `subscribe` starts delivery of live messages of the incident. The consumer buffers them while a
 *   snapshot loads, so a feed may deliver at any time after `subscribe`.
 * - `loadSnapshot` is the recovery path. A feed may re-deliver live messages that are newer than the
 *   returned `asOfSeq` while it loads; the consumer ignores duplicates by sequence number.
 */
export interface LiveIncidentFeed {
  /** The incident this feed serves and the streams it can serve. A stream that is not listed is never loaded and its messages are ignored. */
  describe(): Promise<FeedInfo>;
  subscribe(handler: MessageHandler): Unsubscribe;
  loadSnapshot(stream: StreamName): Promise<StreamSnapshot>;
  /** Current connection/stream health and server clock offset (ICD-002 sections 1.1 and 2.1). */
  getHealth?(): FeedHealth;
  /** Subscribe to updates of `getHealth()`. */
  subscribeHealth?(listener: () => void): Unsubscribe;
}
