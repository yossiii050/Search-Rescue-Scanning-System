import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatCoordinates, formatMetres, formatPercent } from '../../../shared/lib/format';
import { StateBadge } from '../../../shared/ui';
import {
  participantTarget,
  selectedParticipantId,
  useUiActions,
  useUiState,
} from '../../../shared/ui-state/ui-state';
import {
  selectParticipant,
  selectTasks,
  selectTeams,
  useIncidentSelector,
} from '../../incident-state';
import { lastUpdateMs } from '../model/last-update';
import { ParticipantActions } from './participant-actions';
import { ParticipantRoleBadges } from './role-badges';
import styles from './participant-details.module.css';
import { TimeSince } from './time-since';

/**
 * The details of the selected participant (FR-704): live fields, team, task, qualifications,
 * and capability-gated management actions (S6-23). Slides in from the inline-end side in both directions.
 */
export function ParticipantDetails() {
  const selectedId = useUiState((state) => selectedParticipantId(state.selection));
  const select = useMemo(() => selectParticipant(selectedId ?? ''), [selectedId]);
  const participant = useIncidentSelector(select);
  const teams = useIncidentSelector(selectTeams);
  const tasks = useIncidentSelector(selectTasks);
  const { select: setSelection, focus } = useUiActions();
  const { t, i18n } = useTranslation();
  if (!selectedId || !participant) return null;

  const { summary, position } = participant;
  const stateLabel = summary ? codeLabel(t, 'state', summary.state) : '';
  const trustLabel = summary ? codeLabel(t, 'trustLevel', summary.trustLevel) : '';
  const teamLabel = summary?.teamId ? (teams[summary.teamId]?.name ?? summary.teamId) : undefined;
  const taskLabel = summary?.taskId ? (tasks[summary.taskId]?.name ?? summary.taskId) : undefined;
  const qualificationsLabel =
    summary?.qualifications && summary.qualifications.length > 0
      ? summary.qualifications.map((code) => codeLabel(t, 'qualifications', code)).join(', ')
      : undefined;
  const commLabel = participant.commStatus
    ? codeLabel(t, 'commStatus', participant.commStatus)
    : t('panels:details.noData');
  const flagsLabel = (participant.sourceFlags ?? [])
    .map((flag) => codeLabel(t, 'flag', flag))
    .join(', ');
  return (
    <section className={styles.panel} aria-label={t('panels:details.region')}>
      <div className={styles.header}>
        <h2 className={styles.title}>
          <bdi>{summary?.displayName ?? selectedId}</bdi>
        </h2>
        <ParticipantRoleBadges participationId={participant.participationId} focusable />
        <button
          type="button"
          className={styles.close}
          aria-label={t('panels:details.close')}
          onClick={() => {
            setSelection(undefined);
          }}
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>
      <dl className={styles.fields}>
        {summary ? (
          <>
            <dt>{t('panels:details.state')}</dt>
            <dd>{summary ? <StateBadge code={summary.state} label={stateLabel} /> : null}</dd>
            <dt>{t('panels:details.trustLevel')}</dt>
            <dd>{trustLabel}</dd>
            {teamLabel ? (
              <>
                <dt>{t('panels:details.team')}</dt>
                <dd>
                  <bdi>{teamLabel}</bdi>
                </dd>
              </>
            ) : null}
            {taskLabel ? (
              <>
                <dt>{t('panels:details.task')}</dt>
                <dd>
                  <bdi>{taskLabel}</bdi>
                </dd>
              </>
            ) : null}
            {qualificationsLabel ? (
              <>
                <dt>{t('panels:details.qualifications')}</dt>
                <dd>{qualificationsLabel}</dd>
              </>
            ) : null}
            {summary.isSimulated ? (
              <>
                <dt>{t('panels:details.simulated')}</dt>
                <dd>{t('panels:participants.simulated')}</dd>
              </>
            ) : null}
          </>
        ) : null}
        <dt>{t('panels:details.communication')}</dt>
        <dd>{commLabel}</dd>
        <dt>{t('panels:details.lastUpdate')}</dt>
        <dd>
          <TimeSince since={lastUpdateMs(participant)} />
        </dd>
        <dt>{t('panels:details.position')}</dt>
        <dd className={styles.ltr}>
          {position
            ? formatCoordinates(position.lat, position.lon)
            : t('panels:participants.noPosition')}
        </dd>
        {position ? (
          <>
            <dt>{t('panels:details.accuracy')}</dt>
            <dd>
              {formatMetres(position.horizontalAccuracyM, i18n.language)}
              {position.lowAccuracy ? ` · ${t('panels:details.lowAccuracy')}` : ''}
            </dd>
            <dt>{t('panels:details.battery')}</dt>
            <dd>
              {position.batteryPct === undefined
                ? t('panels:details.noValue')
                : formatPercent(position.batteryPct, i18n.language)}
            </dd>
          </>
        ) : null}
        {participant.sourceFlags && participant.sourceFlags.length > 0 ? (
          <>
            <dt>{t('panels:details.flags')}</dt>
            <dd>{flagsLabel}</dd>
          </>
        ) : null}
      </dl>
      <button
        type="button"
        className={styles.action}
        disabled={!position}
        onClick={() => {
          focus(participantTarget(selectedId));
        }}
      >
        {t('panels:details.focus')}
      </button>
      <ParticipantActions key={selectedId} participant={participant} />
    </section>
  );
}
