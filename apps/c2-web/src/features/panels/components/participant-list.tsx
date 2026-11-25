import { useTranslation } from 'react-i18next';
import {
  participantTarget,
  selectedParticipantId,
  useUiActions,
  useUiState,
} from '../../../shared/ui-state/ui-state';
import { selectParticipantIds, useIncidentSelector } from '../../incident-state';
import styles from './participant-list.module.css';
import { ParticipantRow } from './participant-row';

/**
 * Every participant of the incident, also those without a position (they are listed, not drawn,
 * ICD-002 section 4.1). Selecting a row selects the participant on the map and opens the details.
 */
export function ParticipantList() {
  const { t } = useTranslation();
  const ids = useIncidentSelector(selectParticipantIds);
  const selectedId = useUiState((state) => selectedParticipantId(state.selection));
  const { select } = useUiActions();
  return (
    <section aria-labelledby="participants-title">
      <h2 id="participants-title" className={styles.title}>
        {t('panels:participants.title')}
      </h2>
      {ids.length === 0 ? (
        <p className={styles.empty}>{t('panels:participants.empty')}</p>
      ) : (
        <ul className={styles.list}>
          {ids.map((id) => (
            <ParticipantRow
              key={id}
              participationId={id}
              selected={id === selectedId}
              onSelect={(participationId) => {
                select(participantTarget(participationId));
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
