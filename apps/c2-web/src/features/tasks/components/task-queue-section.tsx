import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatAgo, formatPercent } from '../../../shared/lib/format';
import { useNow } from '../../../shared/lib/use-now';
import { selectTaskCoverageById, selectTaskQueue, useIncidentSelector } from '../../incident-state';
import styles from './tasks.module.css';
import { EmptyState } from '../../../shared/ui';

/**
 * C2 task queue (FR-409): tasks that need attention, oldest first, each with the reason it is in
 * the queue and the time it entered. A task leaves the list as soon as the server publishes it
 * without a `queue` (assigned, closed or suspended, AC 2). A task returned because its assignee
 * left shows its computed coverage % (FR-411 AC 1).
 */
export function TaskQueueSection() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const now = useNow();
  const queue = useIncidentSelector(selectTaskQueue);
  const coverageById = useIncidentSelector(selectTaskCoverageById);

  const rows = queue.flatMap((task) =>
    task.queue
      ? [{ task, entry: task.queue, reasonLabel: codeLabel(t, 'reason', task.queue.reason) }]
      : [],
  );

  return (
    <section className={styles.queue} aria-label={t('tasks:queue.title')}>
      <h3 className={styles.sectionTitle}>{t('tasks:queue.title')}</h3>
      {queue.length === 0 ? (
        <EmptyState>{t('tasks:queue.empty')}</EmptyState>
      ) : (
        <ul className={styles.list}>
          {rows.map(({ task, entry, reasonLabel }) => {
            const since = Date.parse(entry.since);
            const coverage = coverageById[task.taskId];
            return (
              <li key={task.taskId} className={styles.card}>
                <span className={styles.taskName}>{task.name}</span>
                <dl className={styles.metaList}>
                  <dt>{t('tasks:queue.reasonLabel')}</dt>
                  <dd>{reasonLabel}</dd>
                  <dt>{t('tasks:queue.sinceLabel')}</dt>
                  <dd>
                    {Number.isNaN(since) ? (
                      entry.since
                    ) : (
                      <time dateTime={entry.since}>
                        {t('tasks:queue.sinceValue', { time: formatAgo(now - since, language) })}
                      </time>
                    )}
                  </dd>
                  <dt>{t('tasks:queue.coverageLabel')}</dt>
                  <dd>
                    {coverage
                      ? t('tasks:queue.coverageValue', {
                          value: formatPercent(coverage.coveredPct, language, 1),
                        })
                      : t('tasks:queue.coverageNone')}
                  </dd>
                </dl>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
