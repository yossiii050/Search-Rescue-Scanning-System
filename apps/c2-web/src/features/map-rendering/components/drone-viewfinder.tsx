import { useTranslation } from 'react-i18next';
import styles from './drone-view.module.css';

/**
 * Decoration over the drone preview: corner brackets and a center cross, with fixed readouts. The
 * readouts are dashes on purpose: this is a teaser, not telemetry, and nothing here changes.
 */
export function DroneViewfinder() {
  const { t } = useTranslation();
  return (
    <>
      <svg
        className={styles.viewfinder}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path d="M4 14V4H14M86 4H96V14M96 86V96H86M14 96H4V86" />
        <path d="M46 50H54M50 46V54" />
      </svg>
      <div className={styles.readouts} aria-hidden="true">
        <span>{t('map-rendering:drone.altitude')} —</span>
        <span>{t('map-rendering:drone.heading')} —</span>
      </div>
    </>
  );
}
