import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AttributionControl, Map } from 'react-map-gl/maplibre';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { MapConfig } from '../../../shared/lib/config';
import { systemClock, type Clock } from '../../../shared/lib/clock';
import { readTokenColor } from '../../../shared/styles/token-color';
import { durationSeconds, prefersReducedMotion } from '../../../shared/ui';
import { buildMapStyle } from '../model/map-style';
import { DRONE_PITCH_DEG, orbitBearing } from '../model/drone-orbit';
import {
  clampZoom,
  DRONE_MODES,
  keyAction,
  modeCamera,
  type DroneAction,
  type DroneMode,
} from '../model/drone-controls';
import { DroneViewfinder } from './drone-viewfinder';
import styles from './drone-view.module.css';

export interface DroneViewProps {
  sources: MapConfig;
  /** WGS 84 `[lon, lat]` the camera orbits around (the search-area center). */
  center: readonly [lon: number, lat: number];
  zoom: number;
  /** Time source of the orbit; the system clock unless a test injects one. */
  clock?: Clock;
}

/**
 * A small second map view: the real base map and terrain seen from a simulated "drone" camera. It turns
 * slowly around the center unless the user moves it (keyboard, or pause). Simulation only: nothing here
 * is live or real imagery. Mounted only while the teaser window is open; destroyed with it.
 */
export function DroneView({ sources, center, zoom, clock = systemClock }: DroneViewProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const style = useMemo(
    () => buildMapStyle({ sources, language, color: readTokenColor }),
    [sources, language],
  );
  const [mode, setMode] = useState<DroneMode>('overview');
  const [orbitPaused, setOrbitPaused] = useState(false);
  const paused = useRef(false);
  const map = useRef<MapLibreMap | undefined>(undefined);
  const frame = useRef(0);
  const hintId = useId();
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const pauseOrbit = () => {
    paused.current = true;
    setOrbitPaused(true);
  };

  const toggleOrbit = () => {
    paused.current = !paused.current;
    setOrbitPaused(paused.current);
  };

  const applyMode = (next: DroneMode) => {
    setMode(next);
    const current = map.current;
    if (!current) return;
    const camera = modeCamera(next, zoom);
    current.easeTo({
      zoom: camera.zoom,
      pitch: camera.pitch,
      duration: prefersReducedMotion() ? 0 : durationSeconds('--duration-base') * 1000,
    });
  };

  const act = (action: DroneAction) => {
    const current = map.current;
    if (!current) return;
    if (action.type === 'reset') {
      setMode('overview');
      paused.current = false;
      setOrbitPaused(false);
      current.easeTo({ bearing: 0, pitch: DRONE_PITCH_DEG, zoom: clampZoom(zoom) });
      return;
    }
    // Any manual move takes the camera from the orbit until the user resumes it.
    pauseOrbit();
    switch (action.type) {
      case 'pan':
        current.panBy([action.dx, action.dy], { duration: 0 });
        break;
      case 'rotate':
        current.setBearing(current.getBearing() + action.degrees);
        break;
      case 'tilt':
        current.setPitch(
          Math.min(Math.max(current.getPitch() + action.degrees, 0), DRONE_MODES.street.pitch),
        );
        break;
      case 'zoom':
        current.zoomTo(clampZoom(current.getZoom() + action.delta));
        break;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const action = keyAction(event.key, event.shiftKey);
    if (!action) return;
    event.preventDefault();
    act(action);
  };

  const modeCameraNow = modeCamera(mode, zoom);
  const reduced = prefersReducedMotion();

  /* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */
  return (
    // The focusable map is an application-style widget: keyboard control is its purpose, so the
    // role and the key handler are deliberate here (design §6: the map is keyboard reachable).
    <div
      className={styles.root}
      tabIndex={0}
      role="application"
      aria-label={t('map-rendering:drone.controls')}
      aria-describedby={hintId}
      onKeyDown={onKeyDown}
    >
      <Map
        initialViewState={{
          longitude: center[0],
          latitude: center[1],
          zoom: modeCameraNow.zoom,
          pitch: modeCameraNow.pitch,
          bearing: 0,
        }}
        mapStyle={style}
        interactive={false}
        attributionControl={false}
        onLoad={(event) => {
          const instance = event.target;
          map.current = instance;
          const start = clock.now();
          const tick = () => {
            // Read on every turn, so turning reduced motion on while the window is open stops the orbit.
            if (prefersReducedMotion()) return;
            if (!paused.current) instance.setBearing(orbitBearing(clock.now() - start, false));
            frame.current = requestAnimationFrame(tick);
          };
          if (!prefersReducedMotion()) frame.current = requestAnimationFrame(tick);
        }}
      >
        <AttributionControl
          compact
          position="bottom-right"
          customAttribution={t('map-rendering:attribution.terrain')}
        />
      </Map>
      <DroneViewfinder />
      <div className={styles.label}>
        <p>{t('map-rendering:drone.label')}</p>
        <p className={styles.simulated}>{t('map-rendering:drone.simulated')}</p>
      </div>
      <div
        className={styles.controls}
        role="toolbar"
        aria-label={t('map-rendering:drone.controls')}
      >
        <button
          type="button"
          aria-pressed={mode === 'overview'}
          onClick={() => applyMode('overview')}
        >
          {t('map-rendering:drone.overview')}
        </button>
        <button type="button" aria-pressed={mode === 'street'} onClick={() => applyMode('street')}>
          {t('map-rendering:drone.street')}
        </button>
        {reduced ? null : (
          <button type="button" aria-pressed={orbitPaused} onClick={toggleOrbit}>
            {t('map-rendering:drone.pauseOrbit')}
          </button>
        )}
      </div>
      <p id={hintId} className={styles.hint}>
        {t('map-rendering:drone.keys')}
      </p>
    </div>
  );
  /* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */
}
