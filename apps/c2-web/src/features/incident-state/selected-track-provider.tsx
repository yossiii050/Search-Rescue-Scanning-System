import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { createStore } from 'zustand/vanilla';
import { EMPTY_RAW_TRACKS_STATE, type RawTracksState } from './create-raw-tracks-store';
import type { SelectedTrackStore } from './create-selected-track-store';

const FALLBACK = createStore<RawTracksState>(() => EMPTY_RAW_TRACKS_STATE);
const NOOP: SelectedTrackStore = {
  store: FALLBACK,
  select: () => undefined,
  stop: () => undefined,
};

const SelectedTrackContext = createContext<SelectedTrackStore>(NOOP);

export function SelectedTrackProvider({
  selectedTrackStore,
  children,
}: {
  selectedTrackStore: SelectedTrackStore;
  children: ReactNode;
}) {
  return (
    <SelectedTrackContext.Provider value={selectedTrackStore}>
      {children}
    </SelectedTrackContext.Provider>
  );
}

/** A slice of the selected participant's track state (empty when no provider is mounted). */
export function useSelectedTrackSelector<T>(selector: (state: RawTracksState) => T): T {
  const { store } = useContext(SelectedTrackContext);
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()));
}

export function useSelectedTrackController(): SelectedTrackStore {
  return useContext(SelectedTrackContext);
}
