import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate, useParams } from 'react-router';
import { fieldCodeKey } from '../../core';
import { useCore, useIncidents, useParticipation, useSession } from '../../core/react';
import {
  Button,
  Card,
  Checkbox,
  ExerciseBanner,
  IconAlertTriangle,
  IconX,
  Spinner,
  Toast,
} from '../../ui';
import { flowPath } from './flow';
import styles from './join-screen.module.css';

/** Join request with the data notice and its required checkbox (FR-303); blocked while not accepting joins (FR-301 AC 2). */
export function JoinScreen() {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const participation = useParticipation();
  const incidents = useIncidents();
  const navigate = useNavigate();
  const { incidentId } = useParams();
  const [accepted, setAccepted] = useState(false);

  const browsing = participation.phase === 'browsing';
  const signedIn = session.status === 'signed-in';
  useEffect(() => {
    if (signedIn && incidents.status === 'idle') void core.refreshIncidents();
  }, [core, signedIn, incidents.status]);
  useEffect(() => {
    // Deep links land here without a selection; the selection is what join() acts on.
    if (browsing && incidentId && participation.selectedIncidentId !== incidentId) {
      core.selectIncident(incidentId);
    }
  }, [core, browsing, incidentId, participation]);

  const target = flowPath(session, participation);
  if (target !== '/incidents') return <Navigate to={target} replace />;
  if (incidents.status === 'error') return <Navigate to="/incidents" replace />;

  const incident = incidents.items.find((item) => item.incidentId === incidentId);
  if (incidents.status === 'ready' && !incident) return <Navigate to="/incidents" replace />;

  const joinError =
    participation.phase === 'browsing' &&
    participation.joinError &&
    participation.joinError.incidentId === incidentId
      ? participation.joinError
      : null;

  const acceptChange = (checked: boolean) => {
    setAccepted(checked);
    // The acceptance is stamped when the box is ticked (core README; FR-303 AC 2).
    if (checked && participation.phase === 'browsing' && !participation.dataNoticeAcceptedAt) {
      core.acceptDataNotice();
    }
  };

  const request = () => {
    if (participation.phase !== 'browsing') return;
    if (!participation.dataNoticeAcceptedAt) {
      const result = core.acceptDataNotice();
      if (!result.ok) return;
    }
    // The readiness check runs before every join request (FR-304); its Continue sends the join.
    void navigate('/readiness', { state: { intent: 'join' } });
  };

  const back = () => {
    core.selectIncident(null);
    void navigate('/incidents');
  };

  if (!incident) {
    return (
      <main data-screen="join" className={styles.screen}>
        <p className={styles.loading} role="status">
          <Spinner />
          {t('field-ui:incidents.loading')}
        </p>
      </main>
    );
  }

  return (
    <main data-screen="join" className={styles.screen}>
      {incident.mode === 'exercise' ? (
        <ExerciseBanner>{t('field-ui:exercise.banner')}</ExerciseBanner>
      ) : null}
      <header className={styles.head}>
        <p className="kLabel">{t('field-ui:screens.join.title')}</p>
        <h1 className={styles.name}>{incident.name}</h1>
        <p className={styles.type}>{t(fieldCodeKey('incidentType', incident.type))}</p>
      </header>

      {!incident.acceptingJoins ? (
        <Toast tone="warn" icon={IconX}>
          {t('field-ui:incidents.notAccepting')}
          <span className={styles.reason}>{t('field-ui:join.notAcceptingBody')}</span>
        </Toast>
      ) : (
        <Card>
          <div className={styles.notice}>
            <h2 className={styles.noticeTitle}>{t('field-ui:join.noticeTitle')}</h2>
            <p className={styles.noticeBody}>{t('field-ui:join.noticeBody')}</p>
            <Checkbox
              label={t('field-ui:join.noticeAccept')}
              checked={accepted}
              onChange={(event) => acceptChange(event.target.checked)}
            />
          </div>
        </Card>
      )}

      {joinError ? (
        <Toast tone="critical" icon={IconAlertTriangle}>
          {t('field-ui:join.error')}
          <span className={styles.reason}>
            {t(fieldCodeKey('reasonCode', joinError.reasonCode))}
          </span>
        </Toast>
      ) : null}

      <div className={styles.actions}>
        {incident.acceptingJoins ? (
          <Button variant="primary" disabled={!accepted} onClick={request}>
            {t('field-ui:join.request')}
          </Button>
        ) : null}
        <Button variant="quiet" onClick={back}>
          {t('field-ui:join.back')}
        </Button>
      </div>
    </main>
  );
}
