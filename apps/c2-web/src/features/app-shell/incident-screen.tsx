import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { IncidentDetailsPanel, IncidentSwitcher, ReferencePointsPanel } from '../incidents';
import {
  CoverageSummary,
  LayerLegend,
  ParticipantDetails,
  ParticipantList,
  SearchAreaFocus,
  SubjectsPanel,
} from '../panels';
import { MapView } from './map-view';
import styles from './screens.module.css';

export function IncidentScreen() {
  const { t } = useTranslation();
  const { incidentId = '' } = useParams();
  const [pickingOnMap, setPickingOnMap] = useState(false);
  const [pickedLocation, setPickedLocation] = useState<{ lat: number; lon: number } | undefined>(
    undefined,
  );
  return (
    <section className={styles.screen}>
      <div className={styles.titleRow}>
        <h1 className={styles.title}>{t('app-shell:incident.title', { id: incidentId })}</h1>
        <IncidentSwitcher />
      </div>
      <div className={styles.workspace}>
        <div className={styles.map}>
          <MapView
            key={incidentId}
            onMapClick={
              pickingOnMap
                ? (point) => {
                    setPickedLocation(point);
                    setPickingOnMap(false);
                  }
                : undefined
            }
          />
        </div>
        <aside className={styles.panels} aria-label={t('app-shell:incident.panels')}>
          <IncidentDetailsPanel />
          <SubjectsPanel />
          <ReferencePointsPanel
            pickedLocation={pickedLocation}
            pickingOnMap={pickingOnMap}
            onTogglePickOnMap={() => setPickingOnMap((current) => !current)}
            onClearPickedLocation={() => setPickedLocation(undefined)}
          />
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
