import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import { fieldCodeKey, type FieldIncident } from '../../core';
import { useCore, useIncidents, useParticipation, useSession } from '../../core/react';
import {
  Button,
  Card,
  Icon,
  IconAlertTriangle,
  IconCheck,
  IconRefresh,
  IconX,
  Spinner,
  Toast,
} from '../../ui';
import { flowPath } from './flow';
import styles from './incidents-screen.module.css';

/** The field incident list (FR-301): name, type, join state; refresh; empty, loading, and error states. */
export function IncidentsScreen() {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const participation = useParticipation();
  const incidents = useIncidents();
  const navigate = useNavigate();

  const signedIn = session.status === 'signed-in';
  useEffect(() => {
    if (signedIn && incidents.status === 'idle') void core.refreshIncidents();
  }, [core, signedIn, incidents.status]);

  const target = flowPath(session, participation);
  if (target !== '/incidents') return <Navigate to={target} replace />;

  const open = (incident: FieldIncident) => {
    core.selectIncident(incident.incidentId);
    void navigate(`/incidents/${incident.incidentId}/join`);
  };

  const loading = incidents.status === 'loading';
  // The core keeps the last list while reloading or after an error: keep showing it.
  const hasItems = incidents.items.length > 0;
  return (
    <main data-screen="incidents" className={styles.screen}>
      <div className={styles.head}>
        <h1 className={styles.title}>{t('field-ui:screens.incidents.title')}</h1>
        <Button
          variant="quiet"
          icon={IconRefresh}
          disabled={loading}
          onClick={() => void core.refreshIncidents()}
        >
          {t('field-ui:incidents.refresh')}
        </Button>
      </div>

      {incidents.status === 'error' ? (
        <div className={styles.stateBlock}>
          <Toast tone="critical" icon={IconAlertTriangle}>
            {t('field-ui:incidents.error')}
            {incidents.reasonCode ? (
              <span className={styles.reason}>
                {t(fieldCodeKey('reasonCode', incidents.reasonCode))}
              </span>
            ) : null}
          </Toast>
          <Button onClick={() => void core.refreshIncidents()}>
            {t('field-ui:incidents.retry')}
          </Button>
        </div>
      ) : null}

      {loading && !hasItems ? (
        <p className={styles.loading} role="status">
          <Spinner />
          {t('field-ui:incidents.loading')}
        </p>
      ) : null}

      {incidents.status === 'ready' && !hasItems ? (
        <div className={styles.stateBlock}>
          <p className={styles.empty}>{t('field-ui:incidents.empty')}</p>
          <p className={styles.emptyHint}>{t('field-ui:incidents.emptyHint')}</p>
        </div>
      ) : null}

      {hasItems ? (
        <Card flush>
          <ul className={styles.list}>
            {incidents.items.map((incident) => (
              <li key={incident.incidentId}>
                <button
                  type="button"
                  className={styles.row}
                  disabled={!incident.acceptingJoins}
                  onClick={() => open(incident)}
                >
                  <span className={styles.rowName}>{incident.name}</span>
                  <span className={styles.rowMeta}>
                    <span className={styles.rowType}>
                      {t(fieldCodeKey('incidentType', incident.type))}
                    </span>
                    {incident.acceptingJoins ? (
                      <span className={styles.tagOpen}>
                        <Icon icon={IconCheck} size={16} />
                        {t('field-ui:incidents.open')}
                      </span>
                    ) : (
                      <span className={styles.tagClosed}>
                        <Icon icon={IconX} size={16} />
                        {t('field-ui:incidents.notAccepting')}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </main>
  );
}
