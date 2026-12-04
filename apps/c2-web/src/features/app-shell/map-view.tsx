import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readConfig } from '../../shared/lib/config';
import { useHasCapability } from '../auth';
import { describeCommandError, useOperationsClient } from '../commands';
import {
  selectIncident,
  useIncidentResync,
  useIncidentSelector,
  useIncidentStateReader,
} from '../incident-state';
import { useMapLayers } from '../map-layers';
import type { ChromePadding, PolygonDrawConfig } from '../map-rendering';
import {
  participantTarget,
  SEARCH_AREA_TARGET,
  useUiActions,
  useUiState,
} from '../../shared/ui-state/ui-state';
import type { AnchorPoint } from './floating-card';
import { resolveFocus } from './focus-target';
import { initialViewFor } from './incident-view';
import styles from './screens.module.css';

// The map (and the engine behind it) is a separate chunk: the shell and the list load without it.
const MapCanvas = lazy(() =>
  import('../map-rendering').then((module) => ({ default: module.MapCanvas })),
);

export interface MapViewProps {
  /** Reads the chrome that covers the map when the camera moves (rail, panel, top bar). */
  getChromePadding?: (() => ChromePadding) | undefined;
  /** Receives the screen position of the selected participant on every frame (for the floating card). */
  onSelectedAnchor?: ((point: AnchorPoint) => void) | undefined;
  /** Optional map-click coordinate picker callback (e.g. placing a new reference point). */
  onMapClick?: ((point: { lat: number; lon: number }) => void) | undefined;
}

/**
 * The map of the open incident. Connects the incident state to `map-rendering` (conventions §2.2):
 * the first camera comes from the incident, the sources from configuration.
 */
export function MapView({ onMapClick, getChromePadding, onSelectedAnchor }: MapViewProps = {}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const incident = useIncidentSelector(selectIncident);
  const resync = useIncidentResync();
  const operations = useOperationsClient();
  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const hasRefPointCap = useHasCapability('incidents.refpoints.manage', scopeMode);
  const hasSearchAreaCap = useHasCapability('incidents.searcharea.edit', scopeMode);
  const sources = useMemo(() => readConfig().map, []);
  const layers = useMapLayers();
  const {
    select,
    focus: requestFocus,
    showView,
    setTopDown,
    completePolygonDraw,
    cancelPolygonDraw,
  } = useUiActions();
  const topDown = useUiState((state) => state.topDown);
  const activePolygonDraw = useUiState((state) => state.polygonDraw);
  const [editError, setEditError] = useState<string | undefined>(undefined);
  // The camera is the user's after the first view: later incident updates must not move it.
  const [initialView] = useState(() => {
    if (!incident) return undefined;
    const view = initialViewFor(incident);
    return topDown ? { ...view, pitch: 0 } : view;
  });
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

  const polygonDrawConfig = useMemo<PolygonDrawConfig | undefined>(
    () =>
      activePolygonDraw
        ? {
            initialPolygon: activePolygonDraw.initialPolygon,
            onComplete: completePolygonDraw,
            onCancel: cancelPolygonDraw,
          }
        : undefined,
    [activePolygonDraw, completePolygonDraw, cancelPolygonDraw],
  );

  const handleReferencePointMove = useCallback(
    (referencePointId: string, location: { lat: number; lon: number }) => {
      if (!operations) return;
      const point = readState().referencePoints[referencePointId];
      if (!point) return;
      setEditError(undefined);
      void operations
        .editReferencePoint(referencePointId, {
          location,
          expectedVersion: point.version,
        })
        .catch((error: unknown) => {
          const info = describeCommandError(error, t, language);
          setEditError(info.message);
          if (info.isConflict) resync('operations');
        });
    },
    [operations, readState, t, language, resync],
  );

  const handleSearchAreaRadiusChange = useCallback(
    (radiusM: number) => {
      if (!operations) return;
      const current = readState().incident;
      if (!current) return;
      setEditError(undefined);
      void operations
        .changeSearchArea(current.incidentId, {
          shape: { type: 'circle', radiusM },
          expectedVersion: current.version,
        })
        .catch((error: unknown) => {
          const info = describeCommandError(error, t, language);
          setEditError(info.message);
          if (info.isConflict) resync('operations');
        });
    },
    [operations, readState, t, language, resync],
  );

  if (!initialView || !incident) return null;

  const isClosed = incident.state === 'closed';
  const canMoveReferencePoints = !isClosed && Boolean(operations) && hasRefPointCap;
  const canEditSearchArea = !isClosed && Boolean(operations) && hasSearchAreaCap;

  return (
    <div className={styles.mapWrap}>
      {editError ? (
        <div role="alert" className={styles.mapAlert}>
          {editError}
        </div>
      ) : null}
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
          {...(getChromePadding ? { getChromePadding } : {})}
          topDown={topDown}
          {...(onSelectedAnchor ? { onSelectedAnchor } : {})}
          onTopDownChange={setTopDown}
          onFrameSearchArea={() => requestFocus(SEARCH_AREA_TARGET)}
          onSelect={(participationId) => {
            select(participationId === undefined ? undefined : participantTarget(participationId));
          }}
          onAlertClick={() => showView('alerts')}
          {...(onMapClick ? { onMapClick } : {})}
          canMoveReferencePoints={canMoveReferencePoints}
          canEditSearchArea={canEditSearchArea}
          onReferencePointMove={handleReferencePointMove}
          onSearchAreaRadiusChange={handleSearchAreaRadiusChange}
          polygonDraw={isClosed ? undefined : polygonDrawConfig}
        />
      </Suspense>
    </div>
  );
}
