import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { selectParticipant, useIncidentSelector } from '../../incident-state';
import { useMemo } from 'react';
import { lastUpdateMs } from '../model/last-update';
import styles from './participant-list.module.css';
import { TimeSince } from './time-since';

/** One participant in the list: name, communication status, time since last update, simulated marker. */
export function ParticipantRow({
  participationId,
  selected,
  onSelect,
}: {
  participationId: string;
  selected: boolean;
  onSelect: (participationId: string) => void;
}) {
  const { t } = useTranslation();
  const select = useMemo(() => selectParticipant(participationId), [participationId]);
  const participant = useIncidentSelector(select);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // A participant selected on the map comes into view in the list.
    if (selected) button.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  if (!participant) return null;
  const commLabel = participant.commStatus
    ? codeLabel(t, 'commStatus', participant.commStatus)
    : '';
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
          <bdi>{participant.summary?.displayName ?? participationId}</bdi>
        </span>
        <span className={styles.meta}>{commLabel}</span>
        <span className={styles.meta}>
          {participant.position ? null : `${t('panels:participants.noPosition')} · `}
          <TimeSince since={lastUpdateMs(participant)} />
        </span>
        {participant.summary?.isSimulated ? (
          <span className={styles.badge}>{t('panels:participants.simulated')}</span>
        ) : (
          <span />
        )}
      </button>
    </li>
  );
}
