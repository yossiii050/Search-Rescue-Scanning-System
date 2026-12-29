import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatCount, formatPercent } from '../../../shared/lib/format';
import {
  selectCoverageItems,
  selectCoverageStats,
  selectCoverageStreamStatus,
  selectOpenCriticalAlerts,
  selectOpenWarnings,
  selectParticipantIds,
  selectParticipants,
  selectSubjectIds,
  selectSubjects,
  selectTaskCoverageById,
  selectTaskIds,
  selectTasks,
  useIncidentSelector,
} from '../../incident-state';
import { deriveCoverageView } from '../model/coverage-view';
import { countByState, unresolvedLabels } from '../model/commander-summary';
import styles from './coverage-summary.module.css';

/**
 * The commander's figures beside the coverage summary (FR-706): participants per state, open Critical and Warning alerts, unresolved
 * subjects, and the coverage of each task. All from the live incident state, so it follows the map.
 */
export function CommanderSummary() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const participantIds = useIncidentSelector(selectParticipantIds);
  const participants = useIncidentSelector(selectParticipants);
  const critical = useIncidentSelector(selectOpenCriticalAlerts);
  const warnings = useIncidentSelector(selectOpenWarnings);
  const subjectIds = useIncidentSelector(selectSubjectIds);
  const subjects = useIncidentSelector(selectSubjects);
  const taskIds = useIncidentSelector(selectTaskIds);
  const tasks = useIncidentSelector(selectTasks);
  const taskCoverage = useIncidentSelector(selectTaskCoverageById);
  const coverage = deriveCoverageView(
    useIncidentSelector(selectCoverageStreamStatus),
    useIncidentSelector(selectCoverageItems),
    useIncidentSelector(selectCoverageStats),
  );
  // Coverage that is loading, failed, or not served is unknown, not absent: say so instead of a figure per task (FR-610).
  const coverageNotice =
    coverage.kind === 'notice' && coverage.notice !== 'empty' ? coverage.notice : undefined;

  const states = countByState(participantIds, participants);
  const unresolved = unresolvedLabels(subjectIds, subjects);
  const stateLabel = (state: string) => codeLabel(t, 'state', state);
  const listed = taskIds.flatMap((id) => (tasks[id] ? [tasks[id]] : []));

  return (
    <section className={styles.panel} aria-label={t('panels:commander.title')}>
      <div className={styles.header}>
        <h2 className={styles.title}>{t('panels:commander.title')}</h2>
      </div>

      <h3 className={styles.subtitle}>{t('panels:commander.participants')}</h3>
      {states.length === 0 ? (
        <p className={styles.notice}>{t('panels:commander.noParticipants')}</p>
      ) : (
        <dl className={styles.metrics}>
          {states.map(([state, count]) => (
            <div key={state} className={styles.row}>
              <dt>{stateLabel(state)}</dt>
              <dd>{formatCount(count, language)}</dd>
            </div>
          ))}
        </dl>
      )}

      <h3 className={styles.subtitle}>{t('panels:commander.alerts')}</h3>
      <dl className={styles.metrics}>
        <div className={styles.row}>
          <dt>{t('panels:commander.openCritical')}</dt>
          <dd>{formatCount(critical.length, language)}</dd>
        </div>
        <div className={styles.row}>
          <dt>{t('panels:commander.openWarnings')}</dt>
          <dd>{formatCount(warnings.length, language)}</dd>
        </div>
      </dl>

      <h3 className={styles.subtitle}>{t('panels:commander.subjects')}</h3>
      {unresolved.length === 0 ? (
        <p className={styles.notice}>{t('panels:commander.noUnresolved')}</p>
      ) : (
        <ul className={styles.list}>
          {unresolved.map((subject) => (
            <li key={subject.id}>
              <bdi>{subject.label}</bdi>
            </li>
          ))}
        </ul>
      )}

      <h3 className={styles.subtitle}>{t('panels:commander.taskCoverage')}</h3>
      {listed.length === 0 ? (
        <p className={styles.notice}>{t('panels:commander.noTasks')}</p>
      ) : coverageNotice ? (
        <p className={styles.notice}>{t(`panels:coverage.${coverageNotice}`)}</p>
      ) : (
        <dl className={styles.metrics}>
          {listed.map((task) => {
            const covered = taskCoverage[task.taskId]?.coveredPct;
            return (
              <div key={task.taskId} className={styles.row}>
                <dt>
                  <bdi>{task.name}</bdi> · {stateLabel(task.state)}
                </dt>
                <dd>
                  {covered === undefined
                    ? t('panels:commander.noCoverage')
                    : t('panels:coverage.estimateValue', {
                        value: formatPercent(covered, language, 1),
                      })}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}
