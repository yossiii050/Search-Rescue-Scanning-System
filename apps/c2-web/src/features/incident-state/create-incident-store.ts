import type { AnyLiveMessage } from '@sar/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { LiveIncidentFeed, StreamName, StreamSnapshot } from '../live-feed';
import {
  applyCoverageSnapshot,
  applyMessage,
  applyOperationsSnapshot,
  applyTelemetrySnapshot,
} from './model/apply';
import { EMPTY_INCIDENT_DATA, type IncidentData } from './model/types';

/**
 * - `idle`: not started, or the feed has not said yet whether it serves the stream.
 * - `loading`: first snapshot requested; live messages are buffered.
 * - `live`: snapshot applied, messages applied in order.
 * - `resyncing`: a gap or a resync request was seen; the snapshot is being reloaded (ICD-002 section 1).
 * - `failed`: the snapshot could not be loaded, or resync kept hitting a gap. `resync` retries.
 * - `unavailable`: the feed does not serve this stream; its messages are ignored.
 */
type StreamStatus = 'idle' | 'loading' | 'live' | 'resyncing' | 'failed' | 'unavailable';

interface StreamInfo {
  status: StreamStatus;
  /** Sequence number of the last applied snapshot or message; absent before the first snapshot. */
  lastSeq: number | undefined;
}

export interface IncidentState extends IncidentData {
  streams: Readonly<Record<StreamName, StreamInfo>>;
  /** When the feed says the incident opened (ISO), if it does; REST is the other source (OQ-044). */
  openedAt?: string | undefined;
}

export interface IncidentStore {
  /** Read-only view for selectors. Only the sequencing logic of this module writes to it (conventions §4). */
  readonly store: Pick<StoreApi<IncidentState>, 'getState' | 'getInitialState' | 'subscribe'>;
  /** Open the feed and load the snapshots. Safe to call more than once. */
  start(): void;
  /** Stop listening. The state stays readable. */
  stop(): void;
  /** Reload the snapshot of a stream (the recovery path); also the way out of `failed`. */
  resync(stream: StreamName): void;
}

/** Consecutive resyncs that still end in a gap before a stream is given up as `failed`. */
export const MAX_CONSECUTIVE_RESYNCS = 3;

const ALL_STREAMS: readonly StreamName[] = ['telemetry', 'operations', 'coverage'];
const STREAM_KEYS = new Set<string>(ALL_STREAMS);
const isStreamName = (value: string): value is StreamName => STREAM_KEYS.has(value);

interface StreamController {
  status: StreamStatus;
  /** Whether `feed.describe()` advertised this stream (false for fixtures without coverage, OQ-008). */
  served: boolean;
  lastSeq: number | undefined;
  /** Messages received while the snapshot loads or after a gap, by `seq`. */
  buffer: Map<number, AnyLiveMessage>;
  loading: boolean;
  reloadAfterLoad: boolean;
  consecutiveResyncs: number;
  /** Identifies the load whose result may still be applied. */
  loadToken: number;
}

const initialStreams = (): Record<StreamName, StreamInfo> => ({
  telemetry: { status: 'idle', lastSeq: undefined },
  operations: { status: 'idle', lastSeq: undefined },
  coverage: { status: 'idle', lastSeq: undefined },
});

function applySnapshot(data: IncidentData, result: StreamSnapshot): IncidentData {
  switch (result.stream) {
    case 'telemetry':
      return applyTelemetrySnapshot(data, result.snapshot);
    case 'operations':
      return applyOperationsSnapshot(data, result.snapshot);
    case 'coverage':
      return applyCoverageSnapshot(data, result.snapshot);
  }
}

/**
 * The live incident state, built from a `LiveIncidentFeed` with the client algorithm of ICD-002
 * section 1: per stream, subscribe and buffer, load the snapshot, apply messages with
 * `seq > asOfSeq` in order, ignore duplicates, and reload the snapshot on a gap or on
 * `stream.resync-required.v1`. The store knows the feed only through its interface.
 */
export function createIncidentStore(feed: LiveIncidentFeed): IncidentStore {
  const store = createStore<IncidentState>(() => ({
    ...EMPTY_INCIDENT_DATA,
    streams: initialStreams(),
    openedAt: undefined,
  }));
  const controllers = new Map<StreamName, StreamController>();
  let incidentId: string | undefined;
  let started = false;
  let stopped = false;
  let unsubscribe: (() => void) | undefined;

  /** One write per message or snapshot, so subscribers are notified once (conventions §4 rule 2). */
  const commit = (data: IncidentData | undefined, touched: readonly StreamName[]) => {
    store.setState((state) => {
      const streams = { ...state.streams };
      for (const name of touched) {
        const c = controllers.get(name);
        if (c) streams[name] = { status: c.status, lastSeq: c.lastSeq };
      }
      return { ...(data ?? {}), streams };
    });
  };

  const dataOf = (): IncidentData => {
    const {
      incident,
      participants,
      participantIds,
      referencePoints,
      referencePointIds,
      subjects,
      subjectIds,
      teams,
      teamIds,
      tasks,
      taskIds,
      alerts,
      alertIds,
      liveInfoAlerts,
      broadcasts,
      broadcastIds,
      alertsSummaryHintCount,
      liveLogEntries,
      operationsSnapshotCount,
      coverage,
    } = store.getState();
    return {
      incident,
      participants,
      participantIds,
      referencePoints,
      referencePointIds,
      subjects,
      subjectIds,
      teams,
      teamIds,
      tasks,
      taskIds,
      alerts,
      alertIds,
      liveInfoAlerts,
      broadcasts,
      broadcastIds,
      alertsSummaryHintCount,
      liveLogEntries,
      operationsSnapshotCount,
      coverage,
    };
  };

  const setStatus = (stream: StreamName, status: StreamStatus) => {
    const c = controllers.get(stream);
    if (!c) return;
    c.status = status;
    commit(undefined, [stream]);
  };

  const load = (stream: StreamName, c: StreamController) => {
    c.loading = true;
    c.reloadAfterLoad = false;
    const token = ++c.loadToken;
    feed.loadSnapshot(stream).then(
      (result) => {
        if (stopped || token !== c.loadToken) return;
        c.loading = false;
        onSnapshot(stream, c, result);
      },
      (error: unknown) => {
        if (stopped || token !== c.loadToken) return;
        c.loading = false;
        c.buffer.clear();
        setStatus(stream, isStreamUnavailableError(error) ? 'unavailable' : 'failed');
      },
    );
  };

  /** Start (or schedule) a reload of the snapshot of a stream. */
  const resync = (stream: StreamName, countsAsGap: boolean) => {
    const c = controllers.get(stream);
    if (!c || stopped || !c.served) return;
    if (c.loading) {
      c.reloadAfterLoad = true; // what is loading may predate the reason for the resync
      return;
    }
    if (countsAsGap) {
      c.consecutiveResyncs += 1;
      if (c.consecutiveResyncs > MAX_CONSECUTIVE_RESYNCS) {
        c.buffer.clear();
        setStatus(stream, 'failed');
        return;
      }
    } else {
      c.consecutiveResyncs = 0;
    }
    c.status = c.lastSeq === undefined ? 'loading' : 'resyncing';
    commit(undefined, [stream]);
    load(stream, c);
  };

  const onSnapshot = (stream: StreamName, c: StreamController, result: StreamSnapshot) => {
    if (c.reloadAfterLoad) {
      load(stream, c);
      return;
    }
    let data = applySnapshot(dataOf(), result);
    let last = result.snapshot.asOfSeq;
    const pending = [...c.buffer.values()]
      .filter((m) => (m.seq ?? 0) > last)
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    let gap = false;
    for (const message of pending) {
      const seq = message.seq ?? 0;
      if (seq !== last + 1) {
        gap = true;
        break;
      }
      data = applyMessage(data, message);
      last = seq;
    }
    c.lastSeq = last;
    c.buffer = new Map(pending.filter((m) => (m.seq ?? 0) > last).map((m) => [m.seq ?? 0, m]));
    if (gap) {
      c.status = 'resyncing';
      commit(data, [stream]);
      resync(stream, true);
      return;
    }
    c.buffer.clear();
    c.consecutiveResyncs = 0;
    c.status = 'live';
    commit(data, [stream]);
  };

  const onMessage = (message: AnyLiveMessage) => {
    if (stopped) return;
    if (message.stream === 'control') {
      if (message.type === 'alerts.summary-changed.v1') {
        store.setState((state) => ({
          alertsSummaryHintCount: state.alertsSummaryHintCount + 1,
        }));
        return;
      }
      if (
        message.incidentId === incidentId &&
        message.type === 'stream.resync-required.v1' &&
        isStreamName(message.data.stream)
      ) {
        resync(message.data.stream, false);
      }
      return;
    }
    if (message.incidentId !== incidentId) return;
    const c = controllers.get(message.stream);
    const seq = message.seq;
    if (!c || seq === undefined || c.status === 'unavailable') return; // unavailable stream, or a message that breaks the contract
    if (c.status === 'loading' || c.status === 'resyncing' || c.status === 'idle') {
      c.buffer.set(seq, message);
      return;
    }
    if (c.status === 'failed' || c.lastSeq === undefined) return;
    if (seq <= c.lastSeq) return; // duplicate or already covered by the snapshot
    if (seq === c.lastSeq + 1) {
      c.lastSeq = seq;
      commit(applyMessage(dataOf(), message), [message.stream]);
      return;
    }
    c.buffer.set(seq, message); // gap: keep it, reload the snapshot
    resync(message.stream, true);
  };

  const start = () => {
    if (started) return;
    started = true;
    feed.describe().then(
      (info) => {
        if (stopped) return;
        incidentId = info.incidentId;
        if (info.openedAt) store.setState({ openedAt: info.openedAt });
        const served = new Set<StreamName>(info.streams);
        for (const stream of ALL_STREAMS) {
          if (!served.has(stream)) {
            controllers.set(stream, newController('unavailable', false));
          } else {
            controllers.set(stream, newController('loading', true));
          }
        }
        commit(undefined, ALL_STREAMS);
        unsubscribe = feed.subscribe(onMessage);
        for (const stream of info.streams) {
          const c = controllers.get(stream);
          if (c) load(stream, c);
        }
      },
      () => {
        if (stopped) return;
        for (const stream of ALL_STREAMS) controllers.set(stream, newController('failed', false));
        commit(undefined, ALL_STREAMS);
      },
    );
  };

  return {
    store,
    start,
    stop() {
      stopped = true;
      unsubscribe?.();
      unsubscribe = undefined;
    },
    resync: (stream) => resync(stream, false),
  };
}

function newController(status: StreamStatus, served: boolean): StreamController {
  return {
    status,
    served,
    lastSeq: undefined,
    buffer: new Map(),
    loading: false,
    reloadAfterLoad: false,
    consecutiveResyncs: 0,
    loadToken: 0,
  };
}

/** Matches `ApiError` with HTTP 503 and `reasonCode: "stream.unavailable"` without importing `@sar/api-client`. */
function isStreamUnavailableError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    (error as { status?: unknown }).status === 503 &&
    'reasonCode' in error &&
    (error as { reasonCode?: unknown }).reasonCode === 'stream.unavailable'
  );
}
