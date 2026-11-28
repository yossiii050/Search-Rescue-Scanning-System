import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AttributionControl, Map, NavigationControl } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { MapConfig } from '../../../shared/lib/config';
import { systemClock, type Clock } from '../../../shared/lib/clock';
import { readTokenColor } from '../../../shared/styles/token-color';
import type { LayerDescriptor } from '../../map-layers';
import { buildMapStyle } from '../model/map-style';
import type { CameraFocus } from '../model/camera-focus';
import { MAX_PITCH_DEG, type MapViewState } from '../model/map-view';
import { prepareEngine } from '../model/engine-setup';
import styles from './map-canvas.module.css';
import { CameraFocusController } from './camera-focus';
import { DeckLayers } from './deck-layers';
import { MapEditHandles } from './map-edit-handles';
import { MapNotices } from './map-notices';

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
  /** Called with WGS 84 coordinates when the user clicks the map surface (e.g. picking a reference point). */
  onMapClick?: (point: { lat: number; lon: number }) => void;
  /** Frames a participant or an area when it changes to a new request (FR-711). */
  focus?: CameraFocus | undefined;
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
}

const NO_LAYERS: readonly LayerDescriptor[] = [];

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
  onMapClick,
  focus,
  onViewChange,
  canMoveReferencePoints = false,
  canEditSearchArea = false,
  onReferencePointMove,
  onSearchAreaRadiusChange,
}: MapCanvasProps) {
  const { t, i18n } = useTranslation();
  const hintId = useId();
  const [failed, setFailed] = useState(false);
  const language = i18n.resolvedLanguage ?? i18n.language;
  // The engine places controls by physical side (and only when they mount, hence the keys below): keep
  // them on the inline-end side, opposite the notices.
  const endSide = i18n.dir(language) === 'rtl' ? 'left' : 'right';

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
        <NavigationControl
          key={`navigation-${endSide}`}
          position={`top-${endSide}`}
          showCompass
          showZoom
          visualizePitch
        />
        <CameraFocusController focus={focus} />
        <DeckLayers layers={layers} clock={clock} onSelect={onSelect} />
        {canMoveReferencePoints || canEditSearchArea ? (
          <MapEditHandles
            layers={layers}
            canMoveReferencePoints={canMoveReferencePoints}
            canEditSearchArea={canEditSearchArea}
            onReferencePointMove={onReferencePointMove}
            onSearchAreaRadiusChange={onSearchAreaRadiusChange}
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
    </div>
  );
}
