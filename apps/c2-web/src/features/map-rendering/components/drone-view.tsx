import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AttributionControl, Map, type MapRef } from 'react-map-gl/maplibre';
import type { MapConfig } from '../../../shared/lib/config';
import { systemClock, type Clock } from '../../../shared/lib/clock';
import { readTokenColor } from '../../../shared/styles/token-color';
import { prefersReducedMotion } from '../../../shared/ui';
import { buildMapStyle } from '../model/map-style';
import { DRONE_PITCH_DEG, orbitBearing } from '../model/drone-orbit';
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
 * A small second map view: the real base map and terrain, seen from a low oblique "drone" camera that
 * slowly turns around the center. Mounted only while the teaser window is open (the caller decides), and
 * destroyed with it. It never looks live: a label is always shown, there are no live numbers.
 */
export function DroneView({ sources, center, zoom, clock = systemClock }: DroneViewProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const style = useMemo(
    () => buildMapStyle({ sources, language, color: readTokenColor }),
    [sources, language],
  );
  const frame = useRef(0);
  const mapRef = useRef<MapRef>(null);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  return (
    <div className={styles.root}>
      <Map
        ref={mapRef}
        initialViewState={{
          longitude: center[0],
          latitude: center[1],
          zoom,
          pitch: DRONE_PITCH_DEG,
          bearing: 0,
        }}
        mapStyle={style}
        interactive={false}
        attributionControl={false}
        onLoad={(event) => {
          const map = event.target;
          const reduced = prefersReducedMotion();
          if (reduced) return;
          const start = clock.now();
          const tick = () => {
            map.setBearing(orbitBearing(clock.now() - start, false));
            frame.current = requestAnimationFrame(tick);
          };
          frame.current = requestAnimationFrame(tick);
        }}
      >
        <AttributionControl
          compact
          position="bottom-right"
          customAttribution={t('map-rendering:attribution.terrain')}
        />
      </Map>
      <DroneViewfinder />
      <p className={styles.label}>{t('map-rendering:drone.label')}</p>
    </div>
  );
}
