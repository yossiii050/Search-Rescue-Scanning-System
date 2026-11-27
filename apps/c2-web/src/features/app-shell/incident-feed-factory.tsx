import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { LiveIncidentFeed } from '../live-feed';

export type IncidentFeedFactory = (incidentId: string) => LiveIncidentFeed;

interface IncidentFeedFactoryContextValue {
  readonly createFeedForIncident: IncidentFeedFactory | undefined;
  readonly onActiveFeedChange: ((feed: LiveIncidentFeed | undefined) => void) | undefined;
}

const IncidentFeedFactoryContext = createContext<IncidentFeedFactoryContextValue>({
  createFeedForIncident: undefined,
  onActiveFeedChange: undefined,
});

export interface IncidentFeedFactoryProviderProps {
  createFeedForIncident: IncidentFeedFactory | undefined;
  onActiveFeedChange?: (feed: LiveIncidentFeed | undefined) => void;
  children: ReactNode;
}

/**
 * Provides a per-incident feed factory to `IncidentSessionBoundary` so navigating between
 * `/incidents/:incidentId` routes creates a fresh feed and incident store (FR-710).
 */
export function IncidentFeedFactoryProvider({
  createFeedForIncident,
  onActiveFeedChange,
  children,
}: IncidentFeedFactoryProviderProps) {
  const value = useMemo(
    () => ({ createFeedForIncident, onActiveFeedChange }),
    [createFeedForIncident, onActiveFeedChange],
  );
  return (
    <IncidentFeedFactoryContext.Provider value={value}>
      {children}
    </IncidentFeedFactoryContext.Provider>
  );
}

export function useIncidentFeedFactory(): IncidentFeedFactoryContextValue {
  return useContext(IncidentFeedFactoryContext);
}
