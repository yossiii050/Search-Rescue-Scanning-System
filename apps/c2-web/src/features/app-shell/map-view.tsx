import { lazy, Suspense, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readConfig } from '../../shared/lib/config';
import { selectIncident, useIncidentSelector, useIncidentStateReader } from '../incident-state';
import { useMapLayers } from '../map-layers';
import { participantTarget, useUiActions, useUiState } from '../../shared/ui-state/ui-state';
import { resolveFocus } from './focus-target';
import { initialViewFor } from './incident-view';
import styles from './screens.module.css';

// The map (and the engine behind it) is a separate chunk: the shell and the list load without it.
const MapCanvas = lazy(() =>
  import('../map-rendering').then((module) => ({ default: module.MapCanvas })),
);

/**
 * The map of the open incident. Connects the incident state to `map-rendering` (conventions §2.2):
 * the first camera comes from the incident, the sources from configuration.
 */
export function MapView() {
  const { t } = useTranslation();
  const incident = useIncidentSelector(selectIncident);
  const sources = useMemo(() => readConfig().map, []);
  const layers = useMapLayers();
  const { select } = useUiActions();
  // The camera is the user's after the first view: later incident updates must not move it.
  const [initialView] = useState(() => (incident ? initialViewFor(incident) : undefined));
  // A request made before this map existed (an earlier incident) is not replayed on it.
  const currentRequestId = useUiState((state) => state.cameraRequest?.id ?? 0);
  const [requestAtMount] = useState(currentRequestId);
  const request = useUiState((state) => state.cameraRequest);
  const readState = useIncidentStateReader();
  // The target is resolved once per request, from the state at that moment: later position updates
  // must not pull the camera along (FR-703 is about the markers, FR-711 about a one-time framing).
  const focus = useMemo(
    () =>
      request && request.id > requestAtMount
        ? resolveFocus(request.target, request.id, readState())
        : undefined,
    [request, requestAtMount, readState],
  );
  if (!initialView) return null;
  return (
    <Suspense
      fallback={
        <p className={styles.mapStatus} role="status">
          {t('app-shell:incident.mapLoading')}
        </p>
      }
    >
      <MapCanvas
        sources={sources}
        initialView={initialView}
        layers={layers}
        focus={focus}
        onSelect={(participationId) => {
          select(participationId === undefined ? undefined : participantTarget(participationId));
        }}
      />
    </Suspense>
  );
}
