import type { IncidentTask } from '@sar/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatMetres, formatPercent } from '../../../shared/lib/format';
import { selectTaskCoverage, useIncidentSelector } from '../../incident-state';
import { isTaskEditable } from '../model/task-validation';
import { TaskAssignmentsSection } from './task-assignments-section';
import { TaskEditForm } from './task-edit-form';
import styles from './tasks.module.css';
import { StateBadge } from '../../../shared/ui';

interface TaskDetailsCardProps {
  readonly task: IncidentTask;
  readonly canManage: boolean;
  readonly onTaskUpdated: (task: IncidentTask) => void;
}

/**
 * Displays a single task's details, beyond-search-area badge, per-task coverage % estimate
 * (FR-608, FR-610), and inline re-task editor (FR-410).
 */
export function TaskDetailsCard({ task, canManage, onTaskUpdated }: TaskDetailsCardProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const headingId = useId();
  const [editing, setEditing] = useState(false);
  const coverageStat = useIncidentSelector(selectTaskCoverage(task.taskId));

  const stateLabel = codeLabel(t, 'state', task.state);
  const typeLabel = codeLabel(t, 'taskTypes', task.type);
  const sweepWidthText = formatMetres(task.sweepWidthM, language);
  const coverageText =
    coverageStat !== undefined
      ? t('tasks:details.coverageValue', {
          value: formatPercent(coverageStat.coveredPct, language, 1),
        })
      : t('tasks:details.coverageNone');
  const instructionsText = task.instructions?.trim() || t('tasks:details.noInstructions');
  const editable = canManage && isTaskEditable(task);

  return (
    <article className={styles.card} aria-labelledby={headingId}>
      <div className={styles.headerRow}>
        <h3 id={headingId} className={styles.taskName}>
          {task.name}
        </h3>
        <div className={styles.badges}>
          <StateBadge code={task.state} label={stateLabel} />
          {task.extendsBeyondSearchArea ? (
            <span className={styles.warningBadge}>{t('tasks:details.beyondSearchAreaBadge')}</span>
          ) : null}
        </div>
      </div>

      <dl className={styles.metaList}>
        <dt>{t('tasks:details.typeLabel')}</dt>
        <dd>{typeLabel}</dd>
        <dt>{t('tasks:details.stateLabel')}</dt>
        <dd>
          <StateBadge code={task.state} label={stateLabel} />
        </dd>
        <dt>{t('tasks:details.sweepWidthLabel')}</dt>
        <dd>{sweepWidthText}</dd>
        <dt>{t('tasks:details.coverageLabel')}</dt>
        <dd>{coverageText}</dd>
        <dt>{t('tasks:details.instructionsLabel')}</dt>
        <dd>{instructionsText}</dd>
      </dl>

      {editable && !editing ? (
        <div className={styles.actionsRow}>
          <button type="button" className={styles.secondaryButton} onClick={() => setEditing(true)}>
            {t('tasks:details.editButton')}
          </button>
        </div>
      ) : null}

      {editable && editing ? (
        <TaskEditForm
          task={task}
          onSaved={(updated) => {
            setEditing(false);
            onTaskUpdated(updated);
          }}
          onCancel={() => setEditing(false)}
        />
      ) : null}

      <TaskAssignmentsSection task={task} canManage={canManage} />
    </article>
  );
}
