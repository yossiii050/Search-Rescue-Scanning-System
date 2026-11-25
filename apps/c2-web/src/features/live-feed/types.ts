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

export interface FeedInfo {
  incidentId: string;
  streams: readonly StreamName[];
  /** Server time at subscription, in strict UTC milliseconds (ICD-002 sections 2.1 and 6). */
  serverTime?: Time;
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
}
