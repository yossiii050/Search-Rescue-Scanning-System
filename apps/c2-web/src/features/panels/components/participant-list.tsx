import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import {
  participantTarget,
  selectedParticipantId,
  useUiActions,
  useUiState,
} from '../../../shared/ui-state/ui-state';
import {
  selectParticipantIds,
  selectParticipants,
  useIncidentSelector,
} from '../../incident-state';
import {
  filterParticipantIdsByState,
  PARTICIPANT_STATES,
  splitAwaitingTeam,
} from '../model/participant-filters';
import styles from './participant-list.module.css';
import { ParticipantRow } from './participant-row';

/**
 * C2 participant list (FR-308, FR-306 AC 3). Shows every participant of the incident including
 * those without a position yet, supports filtering by state, displays Awaiting-team participants
 * as a distinct group, and focuses the participant on the map when a row is selected.
 */
export function ParticipantList() {
  const { t } = useTranslation();
  const titleId = useId();
  const filterId = useId();
  const awaitingId = useId();
  const [stateFilter, setStateFilter] = useState('');
  const ids = useIncidentSelector(selectParticipantIds);
  const participants = useIncidentSelector(selectParticipants);
  const selectedId = useUiState((state) => selectedParticipantId(state.selection));
  const { select, focus } = useUiActions();

  const filteredIds = useMemo(
    () => filterParticipantIdsByState(ids, participants, stateFilter),
    [ids, participants, stateFilter],
  );
  const { awaitingTeam, others } = useMemo(
    () => splitAwaitingTeam(filteredIds, participants),
    [filteredIds, participants],
  );

  const stateOptions = useMemo(
    () =>
      PARTICIPANT_STATES.map((state) => ({ value: state, label: codeLabel(t, 'state', state) })),
    [t],
  );

  const handleSelectRow = (participationId: string) => {
    const target = participantTarget(participationId);
    select(target);
    focus(target);
  };

  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.title}>
        {t('panels:participants.title')}
      </h2>
      {ids.length > 0 ? (
        <div className={styles.filters}>
          <label htmlFor={filterId} className={styles.filterLabel}>
            {t('panels:participants.filterState')}
          </label>
          <select
            id={filterId}
            className={styles.filterSelect}
            value={stateFilter}
            onChange={(event) => {
              setStateFilter(event.target.value);
            }}
          >
            <option value="">{t('panels:participants.allStates')}</option>
            {stateOptions.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {ids.length === 0 ? (
        <p className={styles.empty}>{t('panels:participants.empty')}</p>
      ) : filteredIds.length === 0 ? (
        <p className={styles.empty}>{t('panels:participants.noMatch')}</p>
      ) : (
        <>
          {awaitingTeam.length > 0 ? (
            <div role="group" aria-labelledby={awaitingId} className={styles.awaitingGroup}>
              <h3 id={awaitingId} className={styles.groupHeading}>
                {t('panels:participants.awaitingTeamGroup', { count: awaitingTeam.length })}
              </h3>
              <ul className={styles.list}>
                {awaitingTeam.map((id) => (
                  <ParticipantRow
                    key={id}
                    participationId={id}
                    selected={id === selectedId}
                    onSelect={handleSelectRow}
                  />
                ))}
              </ul>
            </div>
          ) : null}
          {others.length > 0 ? (
            <ul className={styles.list}>
              {others.map((id) => (
                <ParticipantRow
                  key={id}
                  participationId={id}
                  selected={id === selectedId}
                  onSelect={handleSelectRow}
                />
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}
