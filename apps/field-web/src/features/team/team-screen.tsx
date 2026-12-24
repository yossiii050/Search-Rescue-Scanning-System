import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import {
  useCore,
  useIsTeamLeader,
  useMapData,
  useParticipation,
  useSession,
  useTeamAlerts,
} from '../../core/react';
import { Button, Card, ExerciseBanner, Icon, IconAlertTriangle, IconUsers } from '../../ui';
import { SosStrip } from '../critical-actions';
import { flowPath } from '../onboarding';
import { needsAttentionCopies, useCoreNow } from './shared';
import { TeamAlertRow } from './team-alert-row';
import { TeamAssignmentCard } from './team-assignment-card';
import styles from './team.module.css';

/**
 * My team screen (S9-12, docs/design/team-leader-field-actions.md §4.3):
 * Read-only Team Leader overview — team header, leader chip, "Needs attention" alert copies
 * (one per `concernsParticipationId`), link to Team alerts, and the read-only team assignment card.
 * Shown only while `useIsTeamLeader()` is true (OQ-178). Sends no server request (AC 2).
 */
export function TeamScreen() {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const participation = useParticipation();
  const isLeader = useIsTeamLeader();
  const teamAlerts = useTeamAlerts();
  const mapData = useMapData();
  const navigate = useNavigate();
  const now = useCoreNow(core);

  const target = flowPath(session, participation);
  if (target !== '/field' || !isLeader) return <Navigate to={target} replace />;
  if (participation.phase !== 'participating') return null;

  const { view } = participation;
  const team = view.team;
  if (!team) return null;
  const attention = needsAttentionCopies(teamAlerts.open);

  return (
    <main data-screen="team" className={styles.screen}>
      {view.incident.mode === 'exercise' ? (
        <ExerciseBanner>{t('field-ui:exercise.banner')}</ExerciseBanner>
      ) : null}
      <SosStrip />

      <header className={styles.head}>
        <span className="kLabel">{t('field-ui:team.entry')}</span>
        <h1 className={styles.title} dir="auto">
          {t('field-ui:team.title', { name: team.name })}
        </h1>
        <span className={styles.leaderChip}>
          <Icon icon={IconUsers} size={18} />
          {t('field-ui:team.youLead')}
        </span>
      </header>

      <section className={styles.section}>
        <h2 className={['kLabel', styles.sectionTitle].join(' ')}>
          {t('field-ui:team.needsAttention')}
        </h2>
        {attention.length > 0 ? (
          <ul className={styles.alertList}>
            {attention.map((copy) => (
              <TeamAlertRow
                key={copy.alertId}
                copy={copy}
                ownPosition={mapData.ownPosition}
                now={now}
              />
            ))}
          </ul>
        ) : (
          <Card>
            <p className={styles.emptyText}>{t('field-ui:team.noOpenAlerts')}</p>
          </Card>
        )}
        <p className={styles.unavailableNote}>{t('field-ui:team.memberListUnavailable')}</p>
      </section>

      <Button
        variant="secondary"
        icon={IconAlertTriangle}
        onClick={() => void navigate('/team/alerts', { state: { from: '/team' } })}
      >
        {t('field-ui:team.alerts.title')}
      </Button>

      <TeamAssignmentCard assignment={view.assignment} />

      <div className={styles.actions}>
        <Button variant="quiet" onClick={() => void navigate('/field')}>
          {t('field-ui:team.back')}
        </Button>
      </div>
    </main>
  );
}
