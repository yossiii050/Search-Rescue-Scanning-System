import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { createStore } from 'zustand/vanilla';
import {
  EMPTY_RAW_TRACKS_STATE,
  type RawTracksState,
  type RawTracksStore,
} from './create-raw-tracks-store';

const FALLBACK_STORE = createStore<RawTracksState>(() => EMPTY_RAW_TRACKS_STATE);
const NOOP_CONTROLLER: RawTracksStore = {
  store: FALLBACK_STORE,
  setEnabled: () => undefined,
  stop: () => undefined,
  clear: () => undefined,
};

const RawTracksContext = createContext<RawTracksStore>(NOOP_CONTROLLER);

export function RawTracksProvider({
  rawTracksStore,
  children,
}: {
  rawTracksStore: RawTracksStore;
  children: ReactNode;
}) {
  return <RawTracksContext.Provider value={rawTracksStore}>{children}</RawTracksContext.Provider>;
}

/** Subscribe to a slice of the raw-track store (returns idle/empty state if no provider is mounted). */
export function useRawTracksSelector<T>(selector: (state: RawTracksState) => T): T {
  const { store } = useContext(RawTracksContext);
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()));
}

/** Access the raw-track store controller to drive its toggle-owned lifecycle. */
export function useRawTracksController(): RawTracksStore {
  return useContext(RawTracksContext);
}
