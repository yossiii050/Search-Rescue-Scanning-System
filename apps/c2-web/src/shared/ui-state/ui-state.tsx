import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';

/**
 * UI-only state that several features share (conventions §4): never mixed with the live incident
 * state, never persisted. Keyed by generic ids, so it knows no feature.
 */
export interface UiState {
  /** Layer id -> shown. A layer that is not listed uses its own default. */
  layerVisibility: Readonly<Record<string, boolean>>;
}

export interface UiActions {
  setLayerVisible(layerId: string, visible: boolean): void;
}

export interface UiStore {
  readonly store: Pick<StoreApi<UiState>, 'getState' | 'getInitialState' | 'subscribe'>;
  readonly actions: UiActions;
}

export function createUiStore(): UiStore {
  const store = createStore<UiState>(() => ({ layerVisibility: {} }));
  return {
    store,
    actions: {
      setLayerVisible(layerId, visible) {
        store.setState((state) =>
          state.layerVisibility[layerId] === visible
            ? state
            : { layerVisibility: { ...state.layerVisibility, [layerId]: visible } },
        );
      },
    },
  };
}

const UiStoreContext = createContext<UiStore | undefined>(undefined);

export function UiStateProvider({ uiStore, children }: { uiStore: UiStore; children: ReactNode }) {
  return <UiStoreContext.Provider value={uiStore}>{children}</UiStoreContext.Provider>;
}

function useUiStore(): UiStore {
  const uiStore = useContext(UiStoreContext);
  if (!uiStore) throw new Error('The UI state needs a UiStateProvider');
  return uiStore;
}

/** Read a slice of the UI state; the selector must return a stable value. */
export function useUiState<T>(selector: (state: UiState) => T): T {
  const { store } = useUiStore();
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()));
}

export function useUiActions(): UiActions {
  return useUiStore().actions;
}
