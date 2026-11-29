import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { EventLogPanel } from '../event-log';
import {
  IncidentDetailsPanel,
  IncidentLifecyclePanel,
  IncidentSwitcher,
  ReferencePointsPanel,
} from '../incidents';
import {
  CoverageSummary,
  LayerLegend,
  ParticipantDetails,
  ParticipantList,
  SearchAreaFocus,
  SubjectsPanel,
} from '../panels';
import { TasksPanel } from '../tasks';
import { TeamsPanel } from '../teams';
import { MapView } from './map-view';
import styles from './screens.module.css';

type MapPickTarget = 'reference-point' | 'event-log' | undefined;

export function IncidentScreen() {
  const { t } = useTranslation();
  const { incidentId = '' } = useParams();
  const [pickTarget, setPickTarget] = useState<MapPickTarget>(undefined);
  const [pickedRefLocation, setPickedRefLocation] = useState<
    { lat: number; lon: number } | undefined
  >(undefined);
  const [pickedLogLocation, setPickedLogLocation] = useState<
    { lat: number; lon: number } | undefined
  >(undefined);
  const [endSearchRequested, setEndSearchRequested] = useState(false);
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
              pickTarget
                ? (point) => {
                    if (pickTarget === 'reference-point') setPickedRefLocation(point);
                    if (pickTarget === 'event-log') setPickedLogLocation(point);
                    setPickTarget(undefined);
                  }
                : undefined
            }
          />
        </div>
        <aside className={styles.panels} aria-label={t('app-shell:incident.panels')}>
          <IncidentLifecyclePanel
            endSearchRequested={endSearchRequested}
            onDismissEndSearchRequest={() => setEndSearchRequested(false)}
          />
          <IncidentDetailsPanel />
          <SubjectsPanel onPromptEndSearch={() => setEndSearchRequested(true)} />
          <ReferencePointsPanel
            pickedLocation={pickedRefLocation}
            pickingOnMap={pickTarget === 'reference-point'}
            onTogglePickOnMap={() =>
              setPickTarget((current) =>
                current === 'reference-point' ? undefined : 'reference-point',
              )
            }
            onClearPickedLocation={() => setPickedRefLocation(undefined)}
          />
          <EventLogPanel
            pickedLocation={pickedLogLocation}
            pickingOnMap={pickTarget === 'event-log'}
            onTogglePickOnMap={() =>
              setPickTarget((current) => (current === 'event-log' ? undefined : 'event-log'))
            }
            onClearPickedLocation={() => setPickedLogLocation(undefined)}
          />
          <CoverageSummary />
          <ParticipantDetails />
          <SearchAreaFocus />
          <TeamsPanel />
          <TasksPanel />
          <ParticipantList />
          <LayerLegend />
          <Link to="/">{t('app-shell:incident.backToList')}</Link>
        </aside>
      </div>
    </section>
  );
}
