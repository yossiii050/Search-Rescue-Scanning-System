import { lazy, Suspense, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { readConfig } from '../../shared/lib/config';
import type { MapPickerRenderProps } from '../incidents';
import type { LayerDescriptor } from '../map-layers';
import styles from './screens.module.css';

const MapCanvas = lazy(() =>
  import('../map-rendering').then((module) => ({ default: module.MapCanvas })),
);

const DEFAULT_PICKER_VIEW = {
  center: [35.0, 31.5] as const,
  zoom: 7,
  bearing: 0,
  pitch: 0,
};

/**
 * Lazy-loaded map picker wired in `app-shell` so `incidents` never imports `map-rendering`
 * (ADR-0009, conventions §2.2).
 */
export function LocationPickerMap({ point, onPick }: MapPickerRenderProps) {
  const { t } = useTranslation();
  const sources = useMemo(() => readConfig().map, []);
  const layers = useMemo<readonly LayerDescriptor[]>(() => {
    if (!point) return [];
    return [
      {
        kind: 'reference-points',
        id: 'reference-points',
        points: [
          {
            id: 'picked-point',
            position: [point.lon, point.lat],
            shape: 'diamond',
            colorToken: '--map-reference-point',
          },
        ],
      },
    ];
  }, [point]);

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
        initialView={DEFAULT_PICKER_VIEW}
        layers={layers}
        onMapClick={onPick}
      />
    </Suspense>
  );
}
