/**
 * Thin React hooks over the core stores (the only file of `src/core` that imports React, rule F3). Screens read
 * state with these hooks and call commands on `useCore()`.
 */
import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useSyncExternalStore,
} from 'react';
import { core as appCore } from './default-core';
import type { ReadableStore } from './store';
import type {
  CollectionSnapshot,
  DownlinkSnapshot,
  FieldCore,
  IncidentsSnapshot,
  LinkSnapshot,
  MapDataSnapshot,
  OutboxSnapshot,
  ParticipationSnapshot,
  ReadinessSnapshot,
  SessionSnapshot,
} from './types';

const CoreContext = createContext<FieldCore>(appCore);

/** Gives a subtree another core (tests, the developer gallery); the app uses the default `core`. */
export function CoreProvider({ core, children }: { core: FieldCore; children?: ReactNode }) {
  return createElement(CoreContext.Provider, { value: core }, children);
}

/** The core of the surrounding `CoreProvider`, else the app's `core`: call commands on it. */
export function useCore(): FieldCore {
  return useContext(CoreContext);
}

/** The current snapshot of any core store; re-renders on change. */
export function useStore<T>(store: ReadableStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export const useSession = (): SessionSnapshot => useStore(useCore().stores.session);
export const useIncidents = (): IncidentsSnapshot => useStore(useCore().stores.incidents);
export const useParticipation = (): ParticipationSnapshot =>
  useStore(useCore().stores.participation);
export const useCollection = (): CollectionSnapshot => useStore(useCore().stores.collection);
export const useLink = (): LinkSnapshot => useStore(useCore().stores.link);
export const useOutbox = (): OutboxSnapshot => useStore(useCore().stores.outbox);
export const useDownlink = (): DownlinkSnapshot => useStore(useCore().stores.downlink);
export const useMapData = (): MapDataSnapshot => useStore(useCore().stores.mapData);
export const useReadiness = (): ReadinessSnapshot => useStore(useCore().stores.readiness);
