import { useEffect, useState } from 'react';
import { useOperationsClient } from '../../commands';
import { selectFeedOpenedAt, selectIncident, useIncidentSelector } from '../../incident-state';

interface IncidentTimes {
  /** Epoch ms when the incident opened; `undefined` while not known. */
  readonly openedAt: number | undefined;
  /** Epoch ms when it closed, if it has. */
  readonly closedAt: number | undefined;
}

const UNKNOWN: IncidentTimes = { openedAt: undefined, closedAt: undefined };

const toMs = (iso: string | undefined): number | undefined => {
  if (iso === undefined) return undefined;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? undefined : ms;
};

/**
 * Opening (and closing) time of the open incident. The live `IncidentSummary` does not carry it (ICD-002
 * §5.5), so it comes from `GET /v1/incidents/{id}` when the REST client exists, and otherwise from what
 * the feed reported (the recorded run opens when playback starts); OQ-044. A failed request leaves the
 * feed's value, or a dash.
 */
export function useIncidentTimes(): IncidentTimes {
  const operations = useOperationsClient();
  const incident = useIncidentSelector(selectIncident);
  const feedOpenedAt = useIncidentSelector(selectFeedOpenedAt);
  const incidentId = incident?.incidentId;
  const state = incident?.state;
  const [loaded, setLoaded] = useState<{ id: string; times: IncidentTimes } | undefined>(undefined);

  useEffect(() => {
    if (!operations || !incidentId) return;
    const controller = new AbortController();
    operations
      .getIncident(incidentId, { signal: controller.signal })
      .then((item) => {
        if (controller.signal.aborted) return;
        setLoaded({
          id: incidentId,
          times: { openedAt: toMs(item.openedAt), closedAt: toMs(item.closedAt) },
        });
      })
      .catch(() => {
        // The time stays what it was (or a dash); nothing else depends on it.
      });
    return () => controller.abort();
  }, [operations, incidentId, state]);

  if (loaded && loaded.id === incidentId && loaded.times.openedAt !== undefined)
    return loaded.times;
  const fromFeed = toMs(feedOpenedAt);
  return fromFeed === undefined ? UNKNOWN : { openedAt: fromFeed, closedAt: undefined };
}
