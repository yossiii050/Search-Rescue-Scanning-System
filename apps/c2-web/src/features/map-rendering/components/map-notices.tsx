import { useTranslation } from 'react-i18next';
import styles from './map-canvas.module.css';

/**
 * Legal notices of the map data: the Copernicus WorldDEM-30 credit and the liability sentence that
 * its licence (Article 6) requires (OQ-012). A disclosure, so it works with the keyboard and screen readers.
 */
export function MapNotices() {
  const { t } = useTranslation('map-rendering');
  return (
    <details className={styles.notices}>
      <summary>{t('notices.summary')}</summary>
      <p>{t('notices.osm')}</p>
      <p>{t('notices.terrain')}</p>
      <p>{t('notices.disclaimer')}</p>
    </details>
  );
}
