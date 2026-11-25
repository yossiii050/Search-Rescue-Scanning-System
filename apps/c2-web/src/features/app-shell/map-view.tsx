import { lazy, Suspense, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readConfig } from '../../shared/lib/config';
import { selectIncident, useIncidentSelector } from '../incident-state';
import { useMapLayers } from '../map-layers';
import { participantTarget, useUiActions } from '../../shared/ui-state/ui-state';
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
        onSelect={(participationId) => {
          select(participationId === undefined ? undefined : participantTarget(participationId));
        }}
      />
    </Suspense>
  );
}
