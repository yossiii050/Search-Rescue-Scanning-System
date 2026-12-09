import { useTranslation } from 'react-i18next';
import { Navigate, useLocation, useNavigate } from 'react-router';
import {
  useCore,
  useIsTeamLeader,
  useMapData,
  useParticipation,
  useSession,
  useTeamAlerts,
} from '../../core/react';
import { Button, Card, ExerciseBanner } from '../../ui';
import { SosStrip } from '../critical-actions';
import { flowPath } from '../onboarding';
import { useCoreNow } from './shared';
import { TeamAlertRow } from './team-alert-row';
import styles from './team.module.css';

/**
 * Team alerts screen (S9-12, docs/design/team-leader-field-actions.md §4.3, ADR-0025 rule 13):
 * Read-only list of all Team Leader alert copies — open first, then resolved, newest first.
 * Offers no Acknowledge button (acknowledgement belongs to C2). Shown only to the leader.
 */
export function TeamAlertsScreen() {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const participation = useParticipation();
  const isLeader = useIsTeamLeader();
  const teamAlerts = useTeamAlerts();
  const mapData = useMapData();
  const navigate = useNavigate();
  const location = useLocation();
  const now = useCoreNow(core);

  const target = flowPath(session, participation);
  if (target !== '/field' || !isLeader) return <Navigate to={target} replace />;
  if (participation.phase !== 'participating') return null;

  const { view } = participation;
  const team = view.team;
  if (!team) return null;
  const from = (location.state as { from?: string } | null)?.from;
  const backPath = from === '/field' ? '/field' : '/team';

  return (
    <main data-screen="teamAlerts" className={styles.screen}>
      {view.incident.mode === 'exercise' ? (
        <ExerciseBanner>{t('field-ui:exercise.banner')}</ExerciseBanner>
      ) : null}
      <SosStrip />

      <header className={styles.head}>
        <span className="kLabel">{t('field-ui:team.title', { name: team.name })}</span>
        <h1 className={styles.title}>{t('field-ui:team.alerts.title')}</h1>
      </header>

      {teamAlerts.items.length > 0 ? (
        <ul className={styles.alertList}>
          {teamAlerts.items.map((copy) => (
            <TeamAlertRow
              key={copy.alertId}
              copy={copy}
              ownPosition={mapData.ownPosition}
              now={now}
              showState
            />
          ))}
        </ul>
      ) : (
        <Card>
          <p className={styles.emptyText}>{t('field-ui:team.alerts.empty')}</p>
        </Card>
      )}

      <div className={styles.actions}>
        <Button variant="quiet" onClick={() => void navigate(backPath)}>
          {t('field-ui:team.back')}
        </Button>
      </div>
    </main>
  );
}
