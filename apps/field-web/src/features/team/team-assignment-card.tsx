import { useTranslation } from 'react-i18next';
import { fieldCodeKey, type ParticipationView } from '../../core';
import { Card, Icon, IconAlertTriangle, IconCheck } from '../../ui';
import styles from './team.module.css';

type TeamAssignment = NonNullable<ParticipationView['assignment']>;

/**
 * Read-only team assignment card on My team (S9-12, spec §4.3, AC 2).
 * Shows task name, assignment state, sweep width, instructions, and the ADR-0024 rule 12 note.
 * In state `offered`, explains that accepting from the field app is not available yet (OQ-177).
 * Offers no action buttons.
 */
export function TeamAssignmentCard({ assignment }: { assignment: TeamAssignment | undefined }) {
  const { t } = useTranslation();

  if (!assignment) {
    return (
      <Card>
        <div className={styles.assignmentBody}>
          <h2 className={['kLabel', styles.sectionTitle].join(' ')}>
            {t('field-ui:team.assignment.title')}
          </h2>
          <p className={styles.emptyText}>{t('field-ui:team.assignment.none')}</p>
        </div>
      </Card>
    );
  }

  const isOffered = assignment.state === 'offered';
  const isActive = assignment.state === 'accepted' || assignment.state === 'in-progress';
  const stateClasses = [
    styles.assignmentState,
    isOffered ? styles.assignmentStateWarn : isActive ? styles.assignmentStateOk : undefined,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Card>
      <div className={styles.assignmentBody}>
        <h2 className={['kLabel', styles.sectionTitle].join(' ')}>
          {t('field-ui:team.assignment.title')}
        </h2>

        <div className={styles.assignmentHead}>
          <p className={styles.taskName} dir="auto">
            {assignment.taskName}
          </p>
          <span className={stateClasses}>
            {isOffered ? <Icon icon={IconAlertTriangle} size={16} /> : null}
            {isActive ? <Icon icon={IconCheck} size={16} /> : null}
            {t(fieldCodeKey('assignmentState', assignment.state))}
          </span>
        </div>

        <p className={styles.assignmentMeta}>
          {t('field-ui:team.assignment.sweepWidth', { value: assignment.sweepWidthM })}
        </p>

        {assignment.instructions ? (
          <p className={styles.assignmentInstructions} dir="auto">
            {assignment.instructions}
          </p>
        ) : null}

        {isOffered ? (
          <p className={styles.offeredNotice}>
            <Icon icon={IconAlertTriangle} size={18} className={styles.offeredIcon} />
            <span>{t('field-ui:team.assignment.offeredNoAnswer')}</span>
          </p>
        ) : null}

        <p className={styles.assignmentNote}>{t('field-ui:team.assignment.allMembers')}</p>
      </div>
    </Card>
  );
}
