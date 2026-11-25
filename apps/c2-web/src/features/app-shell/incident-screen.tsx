import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import styles from './screens.module.css';

export function IncidentScreen() {
  const { t } = useTranslation();
  const { incidentId = '' } = useParams();
  return (
    <section className={styles.screen}>
      <h1 className={styles.title}>{t('app-shell:incident.title', { id: incidentId })}</h1>
      <div className={styles.workspace}>
        <div className={styles.map}>
          <h2>{t('app-shell:incident.map')}</h2>
          <p className={styles.muted}>{t('app-shell:incident.mapHint')}</p>
        </div>
        <aside className={styles.panels} aria-label={t('app-shell:incident.panels')}>
          <Link to="/">{t('app-shell:incident.backToList')}</Link>
        </aside>
      </div>
    </section>
  );
}
