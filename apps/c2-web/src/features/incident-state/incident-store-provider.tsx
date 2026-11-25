import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import type { IncidentState, IncidentStore } from './create-incident-store';

const IncidentStoreContext = createContext<IncidentStore['store'] | undefined>(undefined);

/** Makes the incident store available to the components below it (created once, in `main.tsx`). */
export function IncidentStoreProvider({
  incidentStore,
  children,
}: {
  incidentStore: IncidentStore;
  children: ReactNode;
}) {
  return (
    <IncidentStoreContext.Provider value={incidentStore.store}>
      {children}
    </IncidentStoreContext.Provider>
  );
}

/**
 * Read a slice of the incident state. The selector must return a stable value (a primitive or a
 * reference that only changes when the data does): subscribe to the smallest slice (conventions §4 rule 3).
 */
export function useIncidentSelector<T>(selector: (state: IncidentState) => T): T {
  const store = useContext(IncidentStoreContext);
  if (!store) throw new Error('useIncidentSelector needs an IncidentStoreProvider');
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()));
}
