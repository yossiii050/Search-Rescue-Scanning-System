import {
  createContext,
  useCallback,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { StreamName } from '../live-feed';
import type { IncidentState, IncidentStore } from './create-incident-store';

const IncidentStoreContext = createContext<IncidentStore | undefined>(undefined);

/** Makes the incident store available to the components below it (created once, in `main.tsx`). */
export function IncidentStoreProvider({
  incidentStore,
  children,
}: {
  incidentStore: IncidentStore;
  children: ReactNode;
}) {
  return (
    <IncidentStoreContext.Provider value={incidentStore}>{children}</IncidentStoreContext.Provider>
  );
}

/**
 * Read a slice of the incident state. The selector must return a stable value (a primitive or a
 * reference that only changes when the data does): subscribe to the smallest slice (conventions §4 rule 3).
 */
export function useIncidentSelector<T>(selector: (state: IncidentState) => T): T {
  const controller = useContext(IncidentStoreContext);
  if (!controller) throw new Error('useIncidentSelector needs an IncidentStoreProvider');
  return useSyncExternalStore(controller.store.subscribe, () =>
    selector(controller.store.getState()),
  );
}

/**
 * A function that reads the current state once, without subscribing: for an action that needs the
 * state at one moment (a focus request) and must not re-render on every later update.
 */
export function useIncidentStateReader(): () => IncidentState {
  const controller = useContext(IncidentStoreContext);
  if (!controller) throw new Error('useIncidentStateReader needs an IncidentStoreProvider');
  return controller.store.getState;
}

/** Triggers a snapshot reload of a stream (used after 409 version conflicts, ADR-0015 / FR-709). */
export function useIncidentResync(): (stream: StreamName) => void {
  const controller = useContext(IncidentStoreContext);
  return useCallback(
    (stream: StreamName) => {
      controller?.resync(stream);
    },
    [controller],
  );
}
