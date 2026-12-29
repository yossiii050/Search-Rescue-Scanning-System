import { useTranslation } from 'react-i18next';
import { formatPercent } from '../../../shared/lib/format';
import {
  selectCoverageItems,
  selectCoverageStats,
  selectCoverageStreamStatus,
  useIncidentSelector,
} from '../../incident-state';
import { deriveCoverageView } from '../model/coverage-view';
import styles from './coverage-summary.module.css';

/**
 * Live search-area coverage summary panel (S3-14, FR-605 AC 2, FR-608, FR-610 AC 1):
 * displays search-area coverage % and low-accuracy share, each marked as an estimate, or a clear
 * neutral state when coverage is unavailable, loading, failed, or has zero items yet.
 */
export function CoverageSummary() {
  const { t, i18n } = useTranslation();
  const streamStatus = useIncidentSelector(selectCoverageStreamStatus);
  const items = useIncidentSelector(selectCoverageItems);
  const stats = useIncidentSelector(selectCoverageStats);

  const view = deriveCoverageView(streamStatus, items, stats);
  const notice = view.kind === 'notice' ? t(`panels:coverage.${view.notice}`) : undefined;

  return (
    <section className={styles.panel} aria-label={t('panels:coverage.title')}>
      <div className={styles.header}>
        <h2 className={styles.title}>{t('panels:coverage.title')}</h2>
        {notice === undefined ? (
          <span className={styles.estimate}>{t('panels:coverage.estimateBadge')}</span>
        ) : null}
      </div>
      {notice !== undefined ? (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      ) : (
        <dl className={styles.metrics}>
          <dt>{t('panels:coverage.searchArea')}</dt>
          <dd>
            {t('panels:coverage.estimateValue', {
              value: formatPercent(view.kind === 'value' ? view.coveredPct : 0, i18n.language, 1),
            })}
            <progress
              className={styles.meter}
              max={100}
              value={view.kind === 'value' ? view.coveredPct : 0}
              aria-label={t('panels:coverage.estimateValue', {
                value: t('panels:coverage.searchArea'),
              })}
            />
          </dd>
          <dt>{t('panels:coverage.lowAccuracyShare')}</dt>
          <dd>
            {t('panels:coverage.estimateValue', {
              value: formatPercent(
                view.kind === 'value' ? view.lowAccuracySharePct : 0,
                i18n.language,
                1,
              ),
            })}
          </dd>
        </dl>
      )}
    </section>
  );
}
