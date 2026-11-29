import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { readConfig } from '../../shared/lib/config';
import { GlassPanel, IconButton } from '../../shared/ui';
import { useUiActions } from '../../shared/ui-state/ui-state';
import styles from './drone-window.module.css';

// The map engine is a separate chunk, loaded only when the window opens (as the incident map is).
const DroneView = lazy(() =>
  import('../map-rendering').then((module) => ({ default: module.DroneView })),
);

export interface DroneWindowProps {
  center: readonly [lon: number, lat: number];
  zoom: number;
}

/**
 * The drone-view teaser window (design §3.8): a floating glass window under the top bar. It mounts the
 * second map view only while it is open; closing it (X, Escape, the top-bar button) destroys the map.
 */
export function DroneWindow({ center, zoom }: DroneWindowProps) {
  const { t } = useTranslation();
  const { setDroneOpen } = useUiActions();
  return (
    <GlassPanel
      role="region"
      aria-label={t('app-shell:drone.title')}
      chromeEdge="end"
      className={styles.window}
    >
      <Suspense fallback={<p role="status">{t('map-rendering:drone.label')}</p>}>
        <DroneView sources={readConfig().map} center={center} zoom={zoom} />
      </Suspense>
      <IconButton
        icon="close"
        label={t('app-shell:drone.close')}
        className={styles.close}
        onClick={() => setDroneOpen(false)}
      />
    </GlassPanel>
  );
}
