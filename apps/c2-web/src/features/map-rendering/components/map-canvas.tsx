import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AttributionControl, Map, NavigationControl } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { MapConfig } from '../../../shared/lib/config';
import { readTokenColor } from '../../../shared/styles/token-color';
import { buildMapStyle } from '../model/map-style';
import { MAX_PITCH_DEG, type MapViewState } from '../model/map-view';
import { ensureRtlTextPlugin } from '../model/rtl-text-plugin';
import styles from './map-canvas.module.css';
import { MapNotices } from './map-notices';

export interface MapCanvasProps {
  sources: MapConfig;
  /** Camera when the map is first shown; the user moves it from there. */
  initialView: MapViewState;
  /** Called when a camera movement ends. */
  onViewChange?: (view: MapViewState) => void;
}

/**
 * The base map: dark style, 3D terrain, and every interaction of FR-701 with mouse, touch, and
 * keyboard. The only component that knows the map engine (ADR-0009); nothing of the engine leaves it.
 */
export function MapCanvas({ sources, initialView, onViewChange }: MapCanvasProps) {
  const { t, i18n } = useTranslation('map-rendering');
  const hintId = useId();
  const [failed, setFailed] = useState(false);
  const language = i18n.resolvedLanguage ?? i18n.language;
  ensureRtlTextPlugin();

  const style = useMemo(
    () => buildMapStyle({ sources, language, color: readTokenColor }),
    [sources, language],
  );
  const locale = useMemo(
    () => ({
      'Map.Title': t('title'),
      'NavigationControl.ZoomIn': t('controls.zoomIn'),
      'NavigationControl.ZoomOut': t('controls.zoomOut'),
      'NavigationControl.ResetBearing': t('controls.resetBearing'),
      'AttributionControl.ToggleAttribution': t('controls.toggleAttribution'),
    }),
    [t],
  );

  if (failed) {
    return (
      <p className={styles.unavailable} role="alert">
        {t('error.unavailable')}
      </p>
    );
  }

  return (
    <div className={styles.root}>
      <span id={hintId} className={styles.hint}>
        {t('help')}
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
        <NavigationControl position="top-right" showCompass showZoom visualizePitch />
        <AttributionControl
          position="bottom-right"
          customAttribution={[t('attribution.osm'), t('attribution.terrain')]}
        />
      </Map>
      <MapNotices />
    </div>
  );
}
