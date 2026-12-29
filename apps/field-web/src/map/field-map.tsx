import maplibregl, { type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { GeoPolygon, LonLat, MapDataSnapshot } from '../core';
import { useCore } from '../core/react';
import { Button, Icon3dRotate, IconCurrentLocation } from '../ui';
import { bindMapData } from './bind-map-data';
import { prepareMapEngine } from './engine-setup';
import {
  COVERAGE_SOURCE,
  POSITION_SOURCE,
  SEARCH_AREA_SOURCE,
  TASK_AREA_SOURCE,
  TRACK_SOURCE,
  overlayLayers,
} from './layers';
import { MAP_ATTRIBUTION, buildFieldMapStyle } from './map-style';
import styles from './field-map.module.css';

/** Walking scale when a position is known; the area overview before the first fix. */
const FOLLOW_ZOOM = 16;
const AREA_ZOOM = 13;
/** Center of Israel: the fallback before any position or area exists. */
const FALLBACK_CENTER: LonLat = [35.0, 31.5];
const FALLBACK_ZOOM = 7;
const TILT_PITCH = 45;

/** The average of a polygon's outer ring: a stable center for areas of this size. */
export function polygonCenter(geometry: GeoPolygon): LonLat {
  const ring = geometry.coordinates[0] ?? [];
  if (ring.length === 0) return FALLBACK_CENTER;
  let lon = 0;
  let lat = 0;
  for (const point of ring) {
    lon += point[0];
    lat += point[1];
  }
  return [lon / ring.length, lat / ring.length];
}

function initialView(snapshot: MapDataSnapshot): { center: LonLat; zoom: number } {
  if (snapshot.ownPosition) return { center: snapshot.ownPosition.lonLat, zoom: FOLLOW_ZOOM };
  if (snapshot.taskArea)
    return { center: polygonCenter(snapshot.taskArea.geometry), zoom: AREA_ZOOM };
  if (snapshot.searchArea) {
    return { center: polygonCenter(snapshot.searchArea.geometry), zoom: AREA_ZOOM };
  }
  return { center: FALLBACK_CENTER, zoom: FALLBACK_ZOOM };
}

/** Resolves design tokens against the live stylesheet (rule F9: the map reads tokens, not values). */
function tokenResolver(element: HTMLElement): (token: string) => string {
  const computed = getComputedStyle(element);
  // `black` only guards against a missing token: every real color comes from the stylesheet.
  return (token) => computed.getPropertyValue(token).trim() || 'black';
}

/**
 * The field map (S8-22): full-screen MapLibre canvas with the overlay layers from the core
 * `mapData` store, follow mode with a re-center button when panned away, and a 2D/45° tilt
 * toggle (`field-web-direction.md` §4.1).
 */
export function FieldMap({ className }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const core = useCore();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const followingRef = useRef(true);
  const [following, setFollowing] = useState(true);
  const [tilted, setTilted] = useState(false);
  // Mirrors `tilted` (written only in `toggleTilt`) so a language-change remount can keep
  // the current tilt without re-running the effect when the user toggles it.
  const tiltedRef = useRef(false);

  const language = i18n.language;
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    prepareMapEngine();
    const color = tokenResolver(container);
    const store = core.stores.mapData;
    const view = initialView(store.getSnapshot());
    const map = new maplibregl.Map({
      container,
      style: buildFieldMapStyle({ language, color }),
      center: [...view.center],
      zoom: view.zoom,
      pitch: tiltedRef.current ? TILT_PITCH : 0,
      attributionControl: { compact: true, customAttribution: MAP_ATTRIBUTION },
    });
    mapRef.current = map;

    let unbind: (() => void) | null = null;
    map.on('load', () => {
      const sources = [
        SEARCH_AREA_SOURCE,
        TASK_AREA_SOURCE,
        COVERAGE_SOURCE,
        TRACK_SOURCE,
        POSITION_SOURCE,
      ];
      for (const id of sources) {
        map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      }
      for (const layer of overlayLayers(color)) map.addLayer(layer);
      unbind = bindMapData(store, {
        setData: (id, data) => {
          (map.getSource(id) as GeoJSONSource | undefined)?.setData(data as never);
        },
      });
    });
    // A drag is the user taking over: stop following until re-centered.
    map.on('dragstart', () => {
      followingRef.current = false;
      setFollowing(false);
    });
    const unsubscribe = store.subscribe(() => {
      const position = store.getSnapshot().ownPosition;
      if (position && followingRef.current && !map.isMoving()) {
        map.easeTo({ center: [...position.lonLat], duration: 600 });
      }
    });

    return () => {
      unsubscribe();
      unbind?.();
      mapRef.current = null;
      map.remove();
    };
  }, [core, language]);

  const recenter = () => {
    followingRef.current = true;
    setFollowing(true);
    const map = mapRef.current;
    const position = core.stores.mapData.getSnapshot().ownPosition;
    if (map && position) map.easeTo({ center: [...position.lonLat], zoom: FOLLOW_ZOOM });
  };
  const toggleTilt = () => {
    const next = !tilted;
    setTilted(next);
    tiltedRef.current = next;
    mapRef.current?.easeTo({ pitch: next ? TILT_PITCH : 0 });
  };

  return (
    <div className={[styles.root, className].filter(Boolean).join(' ')}>
      <div
        ref={containerRef}
        className={styles.canvas}
        role="region"
        aria-label={t('field-ui:map.region')}
      />
      <div className={styles.controls}>
        <Button
          variant="quiet"
          icon={Icon3dRotate}
          className={styles.control}
          aria-label={t('field-ui:map.tilt')}
          aria-pressed={tilted}
          onClick={toggleTilt}
        />
        <Button
          variant="quiet"
          icon={IconCurrentLocation}
          className={[styles.control, following ? styles.following : ''].filter(Boolean).join(' ')}
          aria-label={t('field-ui:map.recenter')}
          aria-pressed={following}
          onClick={recenter}
        />
      </div>
    </div>
  );
}
