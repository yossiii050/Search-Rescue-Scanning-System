import { useEffect, useState } from 'react';
import { useOperationsClient } from '../../commands';
import { selectIncident, useIncidentSelector } from '../../incident-state';

export interface IncidentTimes {
  /** Epoch ms when the incident opened; `undefined` until known or when the REST client is absent. */
  readonly openedAt: number | undefined;
  /** Epoch ms when it closed, if it has. */
  readonly closedAt: number | undefined;
}

const UNKNOWN: IncidentTimes = { openedAt: undefined, closedAt: undefined };

/**
 * Opening (and closing) time of the open incident. The live `IncidentSummary` does not carry it (ICD-002
 * §5.5), so it is read once from `GET /v1/incidents/{id}` (OQ-044); the state changes of the incident
 * (for example it closes) reload it.
 */
export function useIncidentTimes(): IncidentTimes {
  const operations = useOperationsClient();
  const incident = useIncidentSelector(selectIncident);
  const incidentId = incident?.incidentId;
  const state = incident?.state;
  const [loaded, setLoaded] = useState<{ id: string; times: IncidentTimes } | undefined>(undefined);

  useEffect(() => {
    if (!operations || !incidentId || typeof operations.getIncident !== 'function') return;
    const controller = new AbortController();
    operations
      .getIncident(incidentId, { signal: controller.signal })
      .then((item) => {
        if (controller.signal.aborted) return;
        setLoaded({
          id: incidentId,
          times: {
            openedAt: Date.parse(item.openedAt),
            closedAt: item.closedAt === undefined ? undefined : Date.parse(item.closedAt),
          },
        });
      })
      .catch(() => {
        // The elapsed time stays unknown (shown as a dash); nothing else depends on it.
      });
    return () => controller.abort();
  }, [operations, incidentId, state]);

  return loaded && loaded.id === incidentId ? loaded.times : UNKNOWN;
}
