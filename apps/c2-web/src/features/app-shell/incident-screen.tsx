import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  CoverageSummary,
  LayerLegend,
  ParticipantDetails,
  ParticipantList,
  SearchAreaFocus,
} from '../panels';
import { MapView } from './map-view';
import styles from './screens.module.css';

export function IncidentScreen() {
  const { t } = useTranslation();
  const { incidentId = '' } = useParams();
  return (
    <section className={styles.screen}>
      <h1 className={styles.title}>{t('app-shell:incident.title', { id: incidentId })}</h1>
      <div className={styles.workspace}>
        <div className={styles.map}>
          <MapView key={incidentId} />
        </div>
        <aside className={styles.panels} aria-label={t('app-shell:incident.panels')}>
          <CoverageSummary />
          <ParticipantDetails />
          <SearchAreaFocus />
          <ParticipantList />
          <LayerLegend />
          <Link to="/">{t('app-shell:incident.backToList')}</Link>
        </aside>
      </div>
    </section>
  );
}
