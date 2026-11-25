import { useTranslation } from 'react-i18next';
import styles from './exercise-banner.module.css';

/**
 * Persistent EXERCISE indication (FR-217). It has no state, no close control, and no handlers:
 * it cannot be dismissed. Whether it is shown is decided by the incident layout.
 */
export function ExerciseBanner() {
  const { t } = useTranslation();
  return (
    <div className={styles.banner} role="note">
      <strong className={styles.label}>{t('app-shell:banner.label')}</strong>
      <span>{t('app-shell:banner.hint')}</span>
    </div>
  );
}
