import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';

/**
 * UI-only state that several features share (conventions §4): never mixed with the live incident
 * state, never persisted. Keyed by generic ids, so it knows no feature.
 */
export interface UiState {
  /** Layer id -> shown. A layer that is not listed uses its own default. */
  layerVisibility: Readonly<Record<string, boolean>>;
  /** The selected target, for example `participant:<id>`; none when nothing is selected (conventions §4). */
  selection: string | undefined;
  /**
   * The last request to move the camera: a target (`participant:<id>` or `search-area`) and a
   * counter, so asking for the same target again is a new request. Nothing until the first one.
   */
  cameraRequest: CameraRequest | undefined;
}

interface CameraRequest {
  readonly target: string;
  readonly id: number;
}

export interface UiActions {
  setLayerVisible(layerId: string, visible: boolean): void;
  /** Select a target, or clear the selection with `undefined`. */
  select(target: string | undefined): void;
  /** Ask the map to frame a target (FR-711). The map decides how; a repeat request frames it again. */
  focus(target: string): void;
  /** Clear incident-scoped UI state (selection and camera requests) when switching incidents (FR-710). */
  resetForIncident(): void;
}

export interface UiStore {
  readonly store: Pick<StoreApi<UiState>, 'getState' | 'getInitialState' | 'subscribe'>;
  readonly actions: UiActions;
}

export function createUiStore(): UiStore {
  const store = createStore<UiState>(() => ({
    layerVisibility: {},
    selection: undefined,
    cameraRequest: undefined,
  }));
  return {
    store,
    actions: {
      setLayerVisible(layerId, visible) {
        store.setState((state) =>
          state.layerVisibility[layerId] === visible
            ? state
            : { ...state, layerVisibility: { ...state.layerVisibility, [layerId]: visible } },
        );
      },
      select(target) {
        store.setState((state) =>
          state.selection === target ? state : { ...state, selection: target },
        );
      },
      focus(target) {
        store.setState((state) => ({
          ...state,
          cameraRequest: { target, id: (state.cameraRequest?.id ?? 0) + 1 },
        }));
      },
      resetForIncident() {
        store.setState((state) =>
          state.selection === undefined && state.cameraRequest === undefined
            ? state
            : { ...state, selection: undefined, cameraRequest: undefined },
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

/** Returns UI actions when inside a `UiStateProvider`, or `undefined` otherwise. */
export function useOptionalUiActions(): UiActions | undefined {
  return useContext(UiStoreContext)?.actions;
}

/** The camera target of the whole search area. */
export const SEARCH_AREA_TARGET = 'search-area';

const PARTICIPANT_PREFIX = 'participant:';

/** The selection target of a participant. */
export const participantTarget = (participationId: string) =>
  `${PARTICIPANT_PREFIX}${participationId}`;

/** The participant a selection target names, if it names one. */
export function selectedParticipantId(selection: string | undefined): string | undefined {
  return selection?.startsWith(PARTICIPANT_PREFIX)
    ? selection.slice(PARTICIPANT_PREFIX.length)
    : undefined;
}
