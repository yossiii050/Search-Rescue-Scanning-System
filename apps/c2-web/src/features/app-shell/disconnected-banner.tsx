import { useTranslation } from 'react-i18next';
import { formatDateTime } from '../../shared/lib/format';
import { selectIncident, useIncidentSelector } from '../incident-state';
import styles from './disconnected-banner.module.css';

/**
 * Marks a disconnected incident on the screen of every C2 user (FR-1008): field devices no longer have access. It cannot be dismissed,
 * because the disconnect cannot be undone.
 */
export function DisconnectedBanner() {
  const { t, i18n } = useTranslation();
  const disconnectedAt = useIncidentSelector(selectIncident)?.disconnectedAt;
  if (!disconnectedAt) return null;
  return (
    <div className={styles.banner} role="status">
      <strong className={styles.label}>{t('app-shell:disconnected.label')}</strong>
      <span>
        {t('app-shell:disconnected.hint', {
          time: formatDateTime(disconnectedAt, i18n.resolvedLanguage ?? i18n.language),
        })}
      </span>
    </div>
  );
}
