import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { QUALIFICATION_ROLES } from '../../map-layers';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatPercent } from '../../../shared/lib/format';
import { selectParticipant, selectTeams, useIncidentSelector } from '../../incident-state';
import { lastUpdateMs } from '../model/last-update';
import { CRITICAL_BATTERY_PCT } from '../model/participant-filters';
import styles from './participant-list.module.css';
import { ParticipantRoleBadges } from './role-badges';
import { TimeSince } from './time-since';

/**
 * One participant in the FR-308 list: name, state, overlay statuses, trust level, team name,
 * qualifications, battery level, time since last update, and simulated marker.
 */
export function ParticipantRow({
  participationId,
  selected,
  onSelect,
}: {
  participationId: string;
  selected: boolean;
  onSelect: (participationId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const select = useMemo(() => selectParticipant(participationId), [participationId]);
  const participant = useIncidentSelector(select);
  const teams = useIncidentSelector(selectTeams);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // A participant selected on the map comes into view in the list.
    if (selected) button.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  if (!participant) return null;

  const { summary, position } = participant;
  const stateLabel = summary ? codeLabel(t, 'state', summary.state) : '';
  const trustLabel = summary ? codeLabel(t, 'trustLevel', summary.trustLevel) : '';
  const teamDisplay = summary?.teamId ? (teams[summary.teamId]?.name ?? summary.teamId) : undefined;
  const teamLabel = teamDisplay
    ? t('panels:participants.teamPlaceholder', { team: teamDisplay })
    : t('panels:participants.noTeam');
  const commLabel = participant.commStatus
    ? codeLabel(t, 'commStatus', participant.commStatus)
    : '';
  const isCommDegraded = participant.commStatus !== undefined && participant.commStatus !== 'ok';
  const batteryPct = position?.batteryPct;
  const isBatteryCritical = batteryPct !== undefined && batteryPct <= CRITICAL_BATTERY_PCT;
  const flagItems = (participant.sourceFlags ?? []).map((flag) => ({
    flag,
    label: codeLabel(t, 'flag', flag),
  }));
  const qualificationItems = (summary?.qualifications ?? []).map((code) => ({
    code,
    label: codeLabel(t, 'qualifications', code),
  }));

  return (
    <li>
      <button
        ref={button}
        type="button"
        className={`${styles.row} ${selected ? styles.selected : ''}`}
        aria-current={selected ? 'true' : undefined}
        onClick={() => {
          onSelect(participationId);
        }}
      >
        <span className={styles.name}>
          <bdi>{summary?.displayName ?? participationId}</bdi>{' '}
          <ParticipantRoleBadges participationId={participationId} />
        </span>
        <span className={styles.badges}>
          {summary?.isSimulated ? (
            <span className={styles.badge}>{t('panels:participants.simulated')}</span>
          ) : null}
          {stateLabel ? <span className={styles.stateBadge}>{stateLabel}</span> : null}
        </span>

        <span className={styles.meta}>
          {trustLabel ? `${trustLabel} · ` : ''}
          <bdi>{teamLabel}</bdi>
        </span>
        <span className={styles.meta}>
          {position ? null : `${t('panels:participants.noPosition')} · `}
          <TimeSince since={lastUpdateMs(participant)} />
        </span>

        <span className={styles.overlays}>
          {commLabel ? (
            <span className={isCommDegraded ? styles.overlayWarning : styles.meta}>
              {commLabel}
            </span>
          ) : null}
          {position?.lowAccuracy ? (
            <span className={styles.overlayWarning}>{t('panels:details.lowAccuracy')}</span>
          ) : null}
          {isBatteryCritical ? (
            <span className={styles.overlayDanger}>{t('panels:participants.batteryCritical')}</span>
          ) : null}
          {batteryPct !== undefined ? (
            <span className={styles.meta}>
              {t('panels:participants.battery', { value: formatPercent(batteryPct, language) })}
            </span>
          ) : null}
          {qualificationItems
            // A qualification with a role badge is shown by the badge only (FR-308 keeps the filter).
            .filter(({ code }) => !(code in QUALIFICATION_ROLES))
            .map(({ code, label }) => (
              <span key={code} className={styles.badge}>
                {label}
              </span>
            ))}
          {flagItems.map(({ flag, label }) => (
            <span key={flag} className={styles.overlayWarning}>
              {label}
            </span>
          ))}
        </span>
      </button>
    </li>
  );
}
