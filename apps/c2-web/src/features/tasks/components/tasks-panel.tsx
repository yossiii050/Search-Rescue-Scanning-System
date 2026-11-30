import type { IncidentTask } from '@sar/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHasCapability } from '../../auth';
import {
  selectIncident,
  selectTaskIds,
  selectTasks,
  useIncidentSelector,
} from '../../incident-state';
import { TaskCreateForm } from './task-create-form';
import { TaskDetailsCard } from './task-details-card';
import { TaskQueueSection } from './task-queue-section';
import styles from './tasks.module.css';
import { EmptyState } from '../../../shared/ui';

/**
 * Tasks panel (S6-25): area-task creation (FR-401, FR-402 AC 1), beyond-search-area warning,
 * task list with per-task coverage % (FR-608), and inline re-tasking (FR-410).
 */
export function TasksPanel() {
  const { t } = useTranslation();
  const incident = useIncidentSelector(selectIncident);
  const taskIds = useIncidentSelector(selectTaskIds);
  const tasks = useIncidentSelector(selectTasks);
  const hasTasksManage = useHasCapability('tasks.manage');

  const [creating, setCreating] = useState(false);
  const [beyondWarningTaskName, setBeyondWarningTaskName] = useState<string | undefined>(undefined);

  if (!incident) return null;

  const isClosed = incident.state === 'closed';
  const isDemobilizing = incident.subStatus === 'demobilizing';
  const canCreate = hasTasksManage && !isClosed && !isDemobilizing;
  const canManage = hasTasksManage && !isClosed;

  const visibleTasks: IncidentTask[] = [];
  for (const id of taskIds) {
    const task = tasks[id];
    if (task) visibleTasks.push(task);
  }

  function handleTaskChanged(task: IncidentTask) {
    if (task.extendsBeyondSearchArea) {
      setBeyondWarningTaskName(task.name);
    } else {
      setBeyondWarningTaskName(undefined);
    }
  }

  return (
    <section className={styles.panel} aria-label={t('tasks:title')}>
      <div className={styles.headerRow}>
        <h2 className={styles.title}>{t('tasks:title')}</h2>
        {canCreate && !creating ? (
          <button
            type="button"
            className={styles.primaryButton}
            onClick={() => {
              setBeyondWarningTaskName(undefined);
              setCreating(true);
            }}
          >
            {t('tasks:create.button')}
          </button>
        ) : null}
      </div>

      {beyondWarningTaskName ? (
        <div className={styles.warningBanner} role="status">
          {t('tasks:create.beyondSearchAreaWarning', { name: beyondWarningTaskName })}
        </div>
      ) : null}

      {canCreate && creating ? (
        <TaskCreateForm
          incidentId={incident.incidentId}
          onCreated={(created) => {
            setCreating(false);
            handleTaskChanged(created);
          }}
          onCancel={() => setCreating(false)}
        />
      ) : null}

      <TaskQueueSection />

      {visibleTasks.length === 0 ? (
        <EmptyState>{t('tasks:empty')}</EmptyState>
      ) : (
        <ul className={styles.list}>
          {visibleTasks.map((task) => (
            <li key={task.taskId}>
              <TaskDetailsCard
                task={task}
                canManage={canManage}
                onTaskUpdated={handleTaskChanged}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
