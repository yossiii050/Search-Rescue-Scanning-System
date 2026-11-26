import { useTranslation } from 'react-i18next';
import { formatPercent } from '../../../shared/lib/format';
import {
  selectCoverageItems,
  selectCoverageStats,
  selectCoverageStreamStatus,
  useIncidentSelector,
} from '../../incident-state';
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

  let notice: string | undefined;
  if (streamStatus === 'unavailable') {
    notice = t('panels:coverage.unavailable');
  } else if (streamStatus === 'failed') {
    notice = t('panels:coverage.failed');
  } else if (streamStatus === 'idle' || streamStatus === 'loading' || !stats || !items) {
    notice = t('panels:coverage.loading');
  } else if (Object.keys(items).length === 0) {
    notice = t('panels:coverage.empty');
  }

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
              value: formatPercent(stats!.searchArea.coveredPct, i18n.language, 1),
            })}
          </dd>
          <dt>{t('panels:coverage.lowAccuracyShare')}</dt>
          <dd>
            {t('panels:coverage.estimateValue', {
              value: formatPercent(stats!.searchArea.lowAccuracySharePct, i18n.language, 1),
            })}
          </dd>
        </dl>
      )}
    </section>
  );
}
