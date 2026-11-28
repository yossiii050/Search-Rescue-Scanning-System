import { useEffect, useMemo, type ReactNode } from 'react';
import { useOptionalUiActions } from '../../shared/ui-state/ui-state';
import {
  createIncidentStore,
  IncidentStoreProvider,
  useRawTracksController,
} from '../incident-state';
import { FeedHealthProvider } from './feed-health-context';
import { useIncidentFeedFactory } from './incident-feed-factory';

/**
 * Isolates all incident-scoped live state (feed, incident store, raw tracks, UI selection/camera)
 * to the active `:incidentId`. Switching to another incident stops the old store, clears UI and
 * raw-track state, and starts a clean store initialized to empty state so previous incident data
 * can never appear (S5-14 AC 3, FR-710).
 */
export function IncidentSessionBoundary({
  incidentId,
  children,
}: {
  incidentId: string;
  children: ReactNode;
}) {
  const { createFeedForIncident, onActiveFeedChange } = useIncidentFeedFactory();
  const uiActions = useOptionalUiActions();
  const rawTracks = useRawTracksController();

  const session = useMemo(() => {
    if (!createFeedForIncident || !incidentId) return undefined;
    const feed = createFeedForIncident(incidentId);
    const store = createIncidentStore(feed);
    return { feed, store };
  }, [createFeedForIncident, incidentId]);

  useEffect(() => {
    if (!session) return;
    uiActions?.resetForIncident();
    rawTracks.setEnabled(false, undefined);
    onActiveFeedChange?.(session.feed);
    session.store.start();
    return () => {
      session.store.stop();
      rawTracks.setEnabled(false, undefined);
      uiActions?.resetForIncident();
      onActiveFeedChange?.(undefined);
    };
  }, [session, uiActions, rawTracks, onActiveFeedChange]);

  if (!session) return <>{children}</>;

  return (
    <FeedHealthProvider feed={session.feed}>
      <IncidentStoreProvider incidentStore={session.store}>{children}</IncidentStoreProvider>
    </FeedHealthProvider>
  );
}
