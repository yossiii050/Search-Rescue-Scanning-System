import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatMetres, formatPercent } from '../../../shared/lib/format';
import { IconButton, StateBadge } from '../../../shared/ui';
import { selectedParticipantId, useUiState } from '../../../shared/ui-state/ui-state';
import {
  selectParticipant,
  selectTasks,
  selectTeams,
  useIncidentSelector,
} from '../../incident-state';
import { lastUpdateMs } from '../model/last-update';
import styles from './participant-card.module.css';
import { ParticipantRoleBadges } from './role-badges';
import { TimeSince } from './time-since';

export interface ParticipantCardProps {
  onFocus: () => void;
  /** Opens the Searchers view with the full details. */
  onDetails: () => void;
  onClose: () => void;
}

/**
 * The compact card of the selected participant (design §3.4): name, role badges, state and
 * communication, team, current task, time since the last update (live), battery, accuracy. Live data
 * only; the position on screen is the business of the app shell.
 */
export function ParticipantCard({ onFocus, onDetails, onClose }: ParticipantCardProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const selectedId = useUiState((state) => selectedParticipantId(state.selection));
  const select = useMemo(() => selectParticipant(selectedId ?? ''), [selectedId]);
  const participant = useIncidentSelector(select);
  const teams = useIncidentSelector(selectTeams);
  const tasks = useIncidentSelector(selectTasks);
  if (!selectedId || !participant) return null;

  const { summary, position } = participant;
  const team = summary?.teamId ? (teams[summary.teamId]?.name ?? summary.teamId) : undefined;
  const task = summary?.taskId ? (tasks[summary.taskId]?.name ?? summary.taskId) : undefined;
  const state = summary ? codeLabel(t, 'state', summary.state) : undefined;
  const comm = participant.commStatus
    ? codeLabel(t, 'commStatus', participant.commStatus)
    : undefined;

  return (
    <section className={styles.card} aria-label={t('panels:card.region')}>
      <header className={styles.header}>
        <h2 className={styles.name}>
          <bdi>{summary?.displayName ?? selectedId}</bdi>
        </h2>
        <ParticipantRoleBadges participationId={selectedId} focusable />
        <IconButton icon="close" label={t('panels:card.close')} onClick={onClose} />
      </header>
      <dl className={styles.fields}>
        {state ? (
          <>
            <dt>{t('panels:details.state')}</dt>
            <dd>
              <StateBadge code={summary?.state ?? ''} label={state} />
            </dd>
          </>
        ) : null}
        {comm ? (
          <>
            <dt>{t('panels:details.communication')}</dt>
            <dd>{comm}</dd>
          </>
        ) : null}
        {team ? (
          <>
            <dt>{t('panels:details.team')}</dt>
            <dd>
              <bdi>{team}</bdi>
            </dd>
          </>
        ) : null}
        {task ? (
          <>
            <dt>{t('panels:details.task')}</dt>
            <dd>
              <bdi>{task}</bdi>
            </dd>
          </>
        ) : null}
        <dt>{t('panels:details.lastUpdate')}</dt>
        <dd className={styles.live}>
          <TimeSince since={lastUpdateMs(participant)} />
        </dd>
        {position ? (
          <>
            <dt>{t('panels:details.battery')}</dt>
            <dd className={styles.live}>
              {position.batteryPct === undefined
                ? t('panels:details.noValue')
                : formatPercent(position.batteryPct, language)}
            </dd>
            <dt>{t('panels:details.accuracy')}</dt>
            <dd className={styles.live}>{formatMetres(position.horizontalAccuracyM, language)}</dd>
          </>
        ) : null}
      </dl>
      <div className={styles.actions}>
        <button type="button" className={styles.action} onClick={onFocus}>
          {t('panels:card.focus')}
        </button>
        <button type="button" className={styles.action} onClick={onDetails}>
          {t('panels:card.details')}
        </button>
      </div>
    </section>
  );
}
