import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { GeoJsonPolygon } from '../lib/polygon-geometry';

/**
 * Active map polygon draw or edit request (S6-20). Opaque `purpose` tag lets callers
 * distinguish workflows without `shared/ui-state` knowing any feature.
 */
interface PolygonDraftMode {
  readonly purpose: string;
  readonly initialPolygon?: GeoJsonPolygon | undefined;
}

/** Confirmed polygon returned by the map drawing tool, with a monotonic id. */
interface PolygonDraftResult {
  readonly purpose: string;
  readonly polygon: GeoJsonPolygon;
  readonly id: number;
}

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
  /** Active polygon draw/edit mode on the map, or `undefined` when idle (S6-20). */
  polygonDraw: PolygonDraftMode | undefined;
  /** Last confirmed polygon from the map drawing tool, cleared once consumed (S6-20). */
  polygonResult: PolygonDraftResult | undefined;
  /** The view of the side panel that was opened last (generic id, for example `searchers`). */
  activeView: string | undefined;
  /** Whether the side panel is shown. Collapsing keeps `activeView`, so focus can return to its rail item. */
  panelOpen: boolean;
  /** The user switched the map to the top-down view; lasts for the session (design §4.1). */
  topDown: boolean;
  /** The drone-view teaser window is open (design §3.8); it is not persisted. */
  droneOpen: boolean;
  /** The chat dock is expanded (design §3.5); kept for the session, not persisted. */
  chatExpanded: boolean;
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
  /** Enter map polygon draw or edit mode (S6-20). */
  startPolygonDraw(mode: PolygonDraftMode): void;
  /** Complete the active polygon draw/edit mode and publish the confirmed GeoJSON Polygon (S6-20). */
  completePolygonDraw(polygon: GeoJsonPolygon): void;
  /** Cancel the active polygon draw/edit mode without producing a result (S6-20). */
  cancelPolygonDraw(): void;
  /** Clear the last confirmed polygon result after a consumer has read it (S6-20). */
  clearPolygonResult(): void;
  /** Show a view in the side panel (opens the panel if collapsed). */
  showView(view: string): void;
  /** Rail click: open the view, or collapse the panel when that view is already the open one. */
  toggleView(view: string): void;
  /** Remember the top-down choice of the map for the session. */
  setTopDown(topDown: boolean): void;
  /** Open or close the drone-view teaser window. */
  setDroneOpen(open: boolean): void;
  /** Expand or collapse the chat dock. */
  setChatExpanded(expanded: boolean): void;
  /** Collapse the side panel. */
  closePanel(): void;
  /** Clear incident-scoped UI state (selection, camera requests, active polygon draft) when switching incidents (FR-710). */
  resetForIncident(): void;
}

export interface UiStore {
  readonly store: Pick<StoreApi<UiState>, 'getState' | 'getInitialState' | 'subscribe'>;
  readonly actions: UiActions;
}

export function createUiStore(): UiStore {
  let nextPolygonResultId = 0;
  const store = createStore<UiState>(() => ({
    layerVisibility: {},
    selection: undefined,
    cameraRequest: undefined,
    polygonDraw: undefined,
    polygonResult: undefined,
    activeView: undefined,
    panelOpen: false,
    topDown: false,
    droneOpen: false,
    chatExpanded: false,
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
      startPolygonDraw(mode) {
        store.setState((state) => ({
          ...state,
          polygonDraw: mode,
          polygonResult: undefined,
        }));
      },
      completePolygonDraw(polygon) {
        store.setState((state) => {
          if (!state.polygonDraw) return state;
          nextPolygonResultId += 1;
          return {
            ...state,
            polygonDraw: undefined,
            polygonResult: {
              purpose: state.polygonDraw.purpose,
              polygon,
              id: nextPolygonResultId,
            },
          };
        });
      },
      cancelPolygonDraw() {
        store.setState((state) =>
          state.polygonDraw === undefined ? state : { ...state, polygonDraw: undefined },
        );
      },
      clearPolygonResult() {
        store.setState((state) =>
          state.polygonResult === undefined ? state : { ...state, polygonResult: undefined },
        );
      },
      showView(view) {
        store.setState((state) =>
          state.activeView === view && state.panelOpen
            ? state
            : { ...state, activeView: view, panelOpen: true },
        );
      },
      toggleView(view) {
        store.setState((state) =>
          state.activeView === view && state.panelOpen
            ? { ...state, panelOpen: false }
            : { ...state, activeView: view, panelOpen: true },
        );
      },
      setTopDown(topDown) {
        store.setState((state) => (state.topDown === topDown ? state : { ...state, topDown }));
      },
      setChatExpanded(expanded) {
        store.setState((state) =>
          state.chatExpanded === expanded ? state : { ...state, chatExpanded: expanded },
        );
      },
      setDroneOpen(open) {
        store.setState((state) =>
          state.droneOpen === open ? state : { ...state, droneOpen: open },
        );
      },
      closePanel() {
        store.setState((state) => (state.panelOpen ? { ...state, panelOpen: false } : state));
      },
      resetForIncident() {
        store.setState((state) =>
          state.selection === undefined &&
          state.cameraRequest === undefined &&
          state.polygonDraw === undefined &&
          state.polygonResult === undefined &&
          state.activeView === undefined &&
          !state.panelOpen &&
          !state.droneOpen
            ? state
            : {
                ...state,
                selection: undefined,
                cameraRequest: undefined,
                polygonDraw: undefined,
                polygonResult: undefined,
                activeView: undefined,
                panelOpen: false,
                droneOpen: false,
              },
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

const POINT_PREFIX = 'point:';

/** Engine-neutral camera target for an arbitrary WGS 84 position (e.g. an alert position, S7-24). */
export const pointTarget = (lat: number, lon: number): string => `${POINT_PREFIX}${lat},${lon}`;

export function parsePointTarget(
  target: string | undefined,
): { lat: number; lon: number } | undefined {
  if (!target?.startsWith(POINT_PREFIX)) return undefined;
  const parts = target.slice(POINT_PREFIX.length).split(',');
  if (parts.length !== 2) return undefined;
  const lat = Number(parts[0]);
  const lon = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
  return { lat, lon };
}
