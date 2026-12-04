import { useCallback, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AttributionControl, Map } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { MapConfig } from '../../../shared/lib/config';
import { systemClock, type Clock } from '../../../shared/lib/clock';
import {
  validatePolygonVertices,
  type GeoJsonPolygon,
  type LonLat,
} from '../../../shared/lib/polygon-geometry';
import { readTokenColor } from '../../../shared/styles/token-color';
import { durationSeconds } from '../../../shared/ui';
import type { LayerDescriptor } from '../../map-layers';
import { buildMapStyle } from '../model/map-style';
import type { CameraFocus, ChromePadding } from '../model/camera-focus';
import { MAX_PITCH_DEG, type MapViewState } from '../model/map-view';
import { prepareEngine } from '../model/engine-setup';
import {
  addDraftVertex,
  closeDraftPolygon,
  createPolygonDraft,
  moveDraftVertex,
  undoDraftVertex,
  type PolygonDraftState,
  type PolygonDrawConfig,
} from '../model/polygon-draw';
import styles from './map-canvas.module.css';
import { CameraFocusController } from './camera-focus';
import { DeckLayers } from './deck-layers';
import { MapEditHandles } from './map-edit-handles';
import { MapNotices } from './map-notices';
import { MapControls } from './map-controls';
import { PolygonDrawHandles } from './polygon-draw-handles';
import { PolygonDrawToolbar } from './polygon-draw-toolbar';

// Before any map is created: loading this module (a lazy chunk) is the earliest and only moment needed.
prepareEngine();

export interface MapCanvasProps {
  sources: MapConfig;
  /** Camera when the map is first shown; the user moves it from there. */
  initialView: MapViewState;
  /** Layers drawn over the base map, as engine-neutral descriptors. */
  layers?: readonly LayerDescriptor[];
  /** Time source of the animation; the system clock unless a test injects one. */
  clock?: Clock;
  /** Called when a click picks a participant, or `undefined` when it hits bare map (conventions §2.2: leaves as a callback). */
  onSelect?: (participationId: string | undefined) => void;
  /** Called when the user clicks an In distress ring or Critical finding marker (S7-24). */
  onAlertClick?: (
    target:
      | { readonly kind: 'finding'; readonly alertId: string }
      | { readonly kind: 'distress'; readonly participationId: string },
  ) => void;
  /** Called with WGS 84 coordinates when the user clicks the map surface (e.g. picking a reference point). */
  onMapClick?: (point: { lat: number; lon: number }) => void;
  /** Frames a participant or an area when it changes to a new request (FR-711). */
  focus?: CameraFocus | undefined;
  /** Reads the chrome covering the map when the camera moves, so a framed target is never under a panel. */
  getChromePadding?: () => ChromePadding;
  /** The user chose the top-down view (UI state, kept for the session). */
  topDown?: boolean;
  onTopDownChange?: (topDown: boolean) => void;
  /** Screen position of the selected participant, updated every frame and move without React renders (S6U-08). */
  onSelectedAnchor?: (
    point: { x: number; y: number; others: readonly { x: number; y: number }[] } | undefined,
  ) => void;
  /** The "frame the search area" control was used. */
  onFrameSearchArea?: () => void;
  /** Called when a camera movement ends. */
  onViewChange?: (view: MapViewState) => void;
  /** Enables dragging reference point markers on the map (gated by `incidents.refpoints.manage`). */
  canMoveReferencePoints?: boolean;
  /** Enables dragging the circular search-area radius handle (gated by `incidents.searcharea.edit`). */
  canEditSearchArea?: boolean;
  /** Called once on release after a reference point marker is dragged (S5-15 AC 2). */
  onReferencePointMove?: (referencePointId: string, location: { lat: number; lon: number }) => void;
  /** Called once on release after the search-area radius handle is dragged (S5-15 AC 2). */
  onSearchAreaRadiusChange?: (radiusM: number) => void;
  /** When set, activates single-polygon drawing or editing mode (S6-20). */
  polygonDraw?: PolygonDrawConfig | undefined;
}

const NO_LAYERS: readonly LayerDescriptor[] = [];

interface DraftSessionState {
  readonly active: boolean;
  readonly initialPolygon: GeoJsonPolygon | undefined;
  readonly draft: PolygonDraftState;
}

/**
 * The base map: dark style, 3D terrain, and every interaction of FR-701 with mouse, touch, and
 * keyboard. The only component that knows the map engine (ADR-0009); nothing of the engine leaves it.
 */
export function MapCanvas({
  sources,
  initialView,
  layers = NO_LAYERS,
  clock = systemClock,
  onSelect,
  onAlertClick,
  onMapClick,
  focus,
  getChromePadding,
  topDown,
  onTopDownChange,
  onFrameSearchArea,
  onSelectedAnchor,
  onViewChange,
  canMoveReferencePoints = false,
  canEditSearchArea = false,
  onReferencePointMove,
  onSearchAreaRadiusChange,
  polygonDraw,
}: MapCanvasProps) {
  const { t, i18n } = useTranslation();
  const hintId = useId();
  const [failed, setFailed] = useState(false);
  const language = i18n.resolvedLanguage ?? i18n.language;
  // The engine places controls by physical side (and only when they mount, hence the keys below): keep
  // them on the inline-end side, opposite the notices.
  const endSide = i18n.dir(language) === 'rtl' ? 'left' : 'right';

  const isDrawing = polygonDraw !== undefined;
  const initialPolygon = polygonDraw?.initialPolygon;
  const [draftSession, setDraftSession] = useState<DraftSessionState>(() => ({
    active: isDrawing,
    initialPolygon,
    draft: createPolygonDraft(initialPolygon),
  }));

  if (draftSession.active !== isDrawing || draftSession.initialPolygon !== initialPolygon) {
    setDraftSession({
      active: isDrawing,
      initialPolygon,
      draft: createPolygonDraft(initialPolygon),
    });
  }

  const draft = draftSession.draft;
  const validation = useMemo(() => validatePolygonVertices(draft.vertices), [draft.vertices]);
  const draftPreview = useMemo(
    () =>
      isDrawing
        ? {
            vertices: draft.vertices,
            closed: draft.closed,
            valid: validation.valid,
          }
        : undefined,
    [isDrawing, draft.vertices, draft.closed, validation.valid],
  );

  const handleMoveVertex = useCallback((index: number, vertex: LonLat) => {
    setDraftSession((prev) => ({ ...prev, draft: moveDraftVertex(prev.draft, index, vertex) }));
  }, []);

  const handleUndoVertex = useCallback(() => {
    setDraftSession((prev) => ({ ...prev, draft: undoDraftVertex(prev.draft) }));
  }, []);

  const handleClosePolygon = useCallback(() => {
    setDraftSession((prev) => ({ ...prev, draft: closeDraftPolygon(prev.draft) }));
  }, []);

  const handleConfirmPolygon = useCallback(() => {
    if (!polygonDraw || !validation.valid || !validation.polygon) return;
    polygonDraw.onComplete(validation.polygon);
  }, [polygonDraw, validation]);

  const handleCancelPolygon = useCallback(() => {
    polygonDraw?.onCancel();
  }, [polygonDraw]);

  const style = useMemo(
    () => buildMapStyle({ sources, language, color: readTokenColor }),
    [sources, language],
  );
  const locale = useMemo(
    () => ({
      'Map.Title': t('map-rendering:title'),
      'NavigationControl.ZoomIn': t('map-rendering:controls.zoomIn'),
      'NavigationControl.ZoomOut': t('map-rendering:controls.zoomOut'),
      'NavigationControl.ResetBearing': t('map-rendering:controls.resetBearing'),
      'AttributionControl.ToggleAttribution': t('map-rendering:controls.toggleAttribution'),
    }),
    [t],
  );

  if (failed) {
    return (
      <p className={styles.unavailable} role="alert">
        {t('map-rendering:error.unavailable')}
      </p>
    );
  }

  return (
    <div className={styles.root}>
      <span id={hintId} className={styles.hint}>
        {t('map-rendering:help')}
      </span>
      <Map
        initialViewState={{
          longitude: initialView.center[0],
          latitude: initialView.center[1],
          zoom: initialView.zoom,
          bearing: initialView.bearing,
          pitch: initialView.pitch,
        }}
        mapStyle={style}
        locale={locale}
        maxPitch={MAX_PITCH_DEG}
        keyboard
        dragPan
        dragRotate
        scrollZoom
        doubleClickZoom
        touchZoomRotate
        touchPitch
        attributionControl={false}
        onLoad={(event) => {
          // The engine's canvas is the focusable, named region of the map; it gets the keyboard help.
          event.target.getCanvas().setAttribute('aria-describedby', hintId);
        }}
        onClick={(event) => {
          if (isDrawing) {
            const nextVertex: LonLat = [event.lngLat.lng, event.lngLat.lat];
            setDraftSession((prev) => ({
              ...prev,
              draft: addDraftVertex(prev.draft, nextVertex),
            }));
            return;
          }
          onMapClick?.({ lat: event.lngLat.lat, lon: event.lngLat.lng });
        }}
        onMoveEnd={(event) => {
          const { viewState } = event;
          onViewChange?.({
            center: [viewState.longitude, viewState.latitude],
            zoom: viewState.zoom,
            bearing: viewState.bearing,
            pitch: viewState.pitch,
          });
        }}
        onError={(event) => {
          // Tile and style errors are not fatal; only a map that cannot start at all is.
          if (/webgl/i.test(event.error.message)) setFailed(true);
        }}
      >
        <MapControls onFrameSearchArea={onFrameSearchArea} onTopDownChange={onTopDownChange} />
        <CameraFocusController
          focus={focus}
          getPadding={getChromePadding}
          topDown={topDown}
          durationMs={durationSeconds('--duration-camera') * 1000}
        />
        <DeckLayers
          layers={layers}
          clock={clock}
          onSelect={isDrawing ? undefined : onSelect}
          onAlertClick={isDrawing ? undefined : onAlertClick}
          draftPolygon={draftPreview}
          onSelectedAnchor={onSelectedAnchor}
        />
        {!isDrawing && (canMoveReferencePoints || canEditSearchArea) ? (
          <MapEditHandles
            layers={layers}
            canMoveReferencePoints={canMoveReferencePoints}
            canEditSearchArea={canEditSearchArea}
            onReferencePointMove={onReferencePointMove}
            onSearchAreaRadiusChange={onSearchAreaRadiusChange}
          />
        ) : null}
        {isDrawing ? (
          <PolygonDrawHandles
            vertices={draft.vertices}
            closed={draft.closed}
            onMoveVertex={handleMoveVertex}
            onClose={handleClosePolygon}
          />
        ) : null}
        <AttributionControl
          key={`attribution-${endSide}`}
          position={`bottom-${endSide}`}
          compact
          customAttribution={t('map-rendering:attribution.terrain')}
        />
      </Map>
      <MapNotices />
      {isDrawing ? (
        <PolygonDrawToolbar
          isEditing={initialPolygon !== undefined}
          vertexCount={draft.vertices.length}
          closed={draft.closed}
          validation={validation}
          onUndo={handleUndoVertex}
          onClose={handleClosePolygon}
          onConfirm={handleConfirmPolygon}
          onCancel={handleCancelPolygon}
        />
      ) : null}
    </div>
  );
}
