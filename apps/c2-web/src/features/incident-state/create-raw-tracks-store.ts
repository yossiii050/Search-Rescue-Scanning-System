import type { ParticipantTrack, TracksResponse } from '@sar/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CancelTimer, Clock } from '../../shared/lib/clock';
import { mergeRawTracks } from './model/raw-tracks';

/** Incremental refresh cadence while the raw-track view is on (ICD-002 §4.2). */
export const RAW_TRACKS_INCREMENTAL_MS = 10_000;

/** Full reload cadence while the raw-track view is on, so back-filled reports appear (ICD-002 §4.2). */
export const RAW_TRACKS_FULL_MS = 60_000;

type RawTracksStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface RawTracksState {
  status: RawTracksStatus;
  tracksById: Readonly<Record<string, ParticipantTrack>>;
  trackIds: readonly string[];
  nextFromTime: string | undefined;
}

/** Narrow interface satisfied by the generated `CoverageApiClient` from `@sar/api-client`. */
export interface RawTracksClient {
  getTracks(
    incidentId: string,
    query?: { participationId?: string[]; fromTime?: string },
    options?: { signal?: AbortSignal },
  ): Promise<TracksResponse>;
}

export interface RawTracksStore {
  readonly store: Pick<StoreApi<RawTracksState>, 'getState' | 'getInitialState' | 'subscribe'>;
  /** Toggle raw-track loading for the given incident. Off stops timers and aborts in-flight work. */
  setEnabled(enabled: boolean, incidentId: string | undefined): void;
  /** Stop timers and abort any in-flight request. */
  stop(): void;
  /** Forget every loaded track and cancel in-flight loads (used when the followed participant changes). */
  clear(): void;
}

export const EMPTY_RAW_TRACKS_STATE: RawTracksState = {
  status: 'idle',
  tracksById: {},
  trackIds: [],
  nextFromTime: undefined,
};

/**
 * On-demand raw-track store owned by the `raw-tracks` layer toggle (ICD-002 §4.2, FR-611).
 * Kept separate from live coverage state: no requests while off, full load on enable, incremental
 * refresh every 10 s with `fromTime = nextFromTime`, and a full reload every 60 s.
 */
export function createRawTracksStore(options: {
  client: RawTracksClient | undefined;
  clock: Clock;
}): RawTracksStore {
  const { client, clock } = options;
  const store = createStore<RawTracksState>(() => EMPTY_RAW_TRACKS_STATE);

  let activeIncidentId: string | undefined;
  let enabled = false;
  let generation = 0;
  let abortController: AbortController | undefined;
  let cancelIncremental: CancelTimer | undefined;
  let cancelFull: CancelTimer | undefined;

  const clearTimers = () => {
    cancelIncremental?.();
    cancelIncremental = undefined;
    cancelFull?.();
    cancelFull = undefined;
  };

  const abortInFlight = () => {
    abortController?.abort();
    abortController = undefined;
  };

  const fetchTracks = (incidentId: string, full: boolean, gen: number) => {
    if (!client || !enabled || gen !== generation || activeIncidentId !== incidentId) return;
    const fromTime = full ? undefined : store.getState().nextFromTime;
    abortInFlight();
    const controller = new AbortController();
    abortController = controller;

    if (store.getState().status === 'idle') {
      store.setState({ status: 'loading' });
    }

    const query = fromTime !== undefined ? { fromTime } : undefined;
    client.getTracks(incidentId, query, { signal: controller.signal }).then(
      (response) => {
        if (
          controller.signal.aborted ||
          !enabled ||
          gen !== generation ||
          activeIncidentId !== incidentId
        )
          return;
        if (abortController === controller) abortController = undefined;
        const merged = mergeRawTracks(store.getState().tracksById, response.tracks, fromTime);
        store.setState({
          status: 'ready',
          tracksById: merged.tracksById,
          trackIds: merged.trackIds,
          nextFromTime: response.nextFromTime,
        });
      },
      (error: unknown) => {
        if (
          controller.signal.aborted ||
          !enabled ||
          gen !== generation ||
          activeIncidentId !== incidentId
        )
          return;
        if (abortController === controller) abortController = undefined;
        if (isAbortError(error)) return;
        // Keep the last loaded tracks on error; never crash (S3-15).
        store.setState({ status: 'error' });
      },
    );
  };

  const scheduleLoops = (incidentId: string, gen: number) => {
    clearTimers();
    const scheduleIncremental = () => {
      cancelIncremental = clock.setTimeout(() => {
        if (!enabled || gen !== generation) return;
        fetchTracks(incidentId, false, gen);
        scheduleIncremental();
      }, RAW_TRACKS_INCREMENTAL_MS);
    };
    const scheduleFull = () => {
      cancelFull = clock.setTimeout(() => {
        if (!enabled || gen !== generation) return;
        fetchTracks(incidentId, true, gen);
        scheduleFull();
      }, RAW_TRACKS_FULL_MS);
    };
    scheduleIncremental();
    scheduleFull();
  };

  const stop = () => {
    enabled = false;
    activeIncidentId = undefined;
    generation += 1;
    clearTimers();
    abortInFlight();
    store.setState((state) => ({
      ...state,
      status: 'idle',
      nextFromTime: undefined,
    }));
  };

  const setEnabled = (nextEnabled: boolean, incidentId: string | undefined) => {
    if (!nextEnabled || !incidentId || !client) {
      if (enabled || activeIncidentId !== undefined) {
        stop();
      }
      return;
    }
    if (enabled && activeIncidentId === incidentId) return;

    const switchingIncident = activeIncidentId !== undefined && activeIncidentId !== incidentId;
    enabled = true;
    activeIncidentId = incidentId;
    generation += 1;
    const gen = generation;
    clearTimers();
    abortInFlight();

    store.setState(
      switchingIncident
        ? { ...EMPTY_RAW_TRACKS_STATE, status: 'loading' }
        : (state) => ({ ...state, status: 'loading', nextFromTime: undefined }),
    );
    fetchTracks(incidentId, true, gen);
    scheduleLoops(incidentId, gen);
  };

  // Forgets the tracks and cancels the request in flight. The loops keep running (they are owned by
  // setEnabled and stop); a response that was aborted is ignored by its own signal check.
  const clear = () => {
    abortInFlight();
    store.setState(EMPTY_RAW_TRACKS_STATE);
  };

  return { store, setEnabled, stop, clear };
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}
