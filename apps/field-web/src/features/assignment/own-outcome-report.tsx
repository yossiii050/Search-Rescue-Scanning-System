import { useTranslation } from 'react-i18next';
import { mayReportOutcome } from '../../core';
import { useParticipation } from '../../core/react';
import { OutcomeReport } from './outcome-report';

/** The outcome of the caller's own accepted assignment, or of the team's for its leader (FR-408). */
export function OwnOutcomeReport() {
  const { t } = useTranslation();
  const participation = useParticipation();
  if (participation.phase !== 'participating') return null;
  const { assignment } = participation.view;
  if (!mayReportOutcome(participation.view) || assignment?.taskVersion === undefined) return null;
  return (
    <OutcomeReport
      key={assignment.assignmentId}
      target={{ assignmentId: assignment.assignmentId, taskVersion: assignment.taskVersion }}
      label={t('field-ui:assignment.report.open')}
    />
  );
}
