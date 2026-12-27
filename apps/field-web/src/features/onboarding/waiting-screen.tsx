import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import { fieldCodeKey } from '../../core';
import { useCore, useParticipation, useSession } from '../../core/react';
import { Button, Card, Icon, IconClockHour4, IconUsers, Spinner } from '../../ui';
import { CriticalActions, SosStrip } from '../critical-actions';
import { flowPath } from './flow';
import { InvitationsCard } from '../invitations';
import styles from './waiting-screen.module.css';

/** Waiting for approval or for a team (FR-305, FR-306): clear status, what happens next, cancel request. */
export function WaitingScreen() {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const participation = useParticipation();
  const navigate = useNavigate();

  // A cancelled request has no scan data to sum up: skip the check-out summary and go back to the list.
  const cancelled =
    participation.phase === 'checked-out' && participation.summary.kind === 'request-cancelled';
  useEffect(() => {
    if (cancelled) core.finishCheckOut();
  }, [core, cancelled]);

  if (cancelled) return null;
  // A failed join lands back in browsing with its error: show it on the join screen (FR-303).
  if (participation.phase === 'browsing' && participation.joinError) {
    return <Navigate to={`/incidents/${participation.joinError.incidentId}/join`} replace />;
  }
  const target = flowPath(session, participation);
  if (target !== '/waiting') return <Navigate to={target} replace />;

  if (participation.phase === 'requesting') {
    return (
      <main data-screen="waiting" className={styles.screen}>
        <p className={styles.loading} role="status">
          <Spinner />
          {t('field-ui:waiting.sending')}
        </p>
      </main>
    );
  }
  if (participation.phase !== 'participating') return null;

  const { view } = participation;
  const state = view.participation.state;
  const awaitingTeam = state === 'awaiting-team';
  const rejected = state === 'rejected';

  return (
    <main data-screen="waiting" className={styles.screen}>
      <SosStrip />
      <header className={styles.head}>
        {view.incident.name ? <p className="kLabel">{view.incident.name}</p> : null}
        <h1 className={styles.title}>
          <Icon icon={awaitingTeam ? IconUsers : IconClockHour4} size={28} />
          {t(fieldCodeKey('participationState', state))}
        </h1>
      </header>
      <Card>
        <div className={styles.body}>
          <p className={styles.explain}>
            {rejected
              ? t('field-ui:waiting.rejectedBody')
              : awaitingTeam
                ? t('field-ui:waiting.awaitingBody')
                : t('field-ui:waiting.pendingBody')}
          </p>
          {rejected ? null : <p className={styles.stay}>{t('field-ui:waiting.stay')}</p>}
        </div>
      </Card>
      {awaitingTeam && view.fieldDataAvailable ? (
        <Button variant="secondary" onClick={() => void navigate('/subjects')}>
          {t('field-ui:subjects.title')}
        </Button>
      ) : null}
      {awaitingTeam ? <InvitationsCard /> : null}
      {rejected ? (
        <Button onClick={() => core.finishCheckOut()}>{t('field-ui:waiting.back')}</Button>
      ) : (
        <>
          <Button variant="danger-ghost" onClick={() => void core.cancelJoin()}>
            {t('field-ui:waiting.cancel')}
          </Button>
          <CriticalActions />
        </>
      )}
    </main>
  );
}
