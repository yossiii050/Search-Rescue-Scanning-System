import type { Alert, AlertReportText } from '@sar/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHasCapability } from '../../auth';
import { useAlertCommands } from '../hooks/use-alert-commands';
import styles from './report-text.module.css';

/**
 * The Sensitive report text of a `subject-found` alert (FR-809): fetched only when asked for, and every read is
 * recorded. Text added later (FR-806 AC 3) changes the alert's version, so it is asked for again.
 */
export function ReportText({ alert }: { alert: Alert }) {
  const { t } = useTranslation();
  const canRead = useHasCapability('alerts.subjectfound.receive');
  const { errorMessage, getAlertReportText } = useAlertCommands();
  const [loaded, setLoaded] = useState<{ key: string; report: AlertReportText }>();
  const [loadingKey, setLoadingKey] = useState<string>();

  if (alert.type !== 'subject-found' || !alert.hasReportText || !canRead) return null;

  const key = `${alert.alertId}:${alert.version}`;
  const report = loaded?.key === key ? loaded.report : undefined;
  const loading = loadingKey === key;

  const load = async () => {
    setLoadingKey(key);
    const result = await getAlertReportText(alert.alertId);
    setLoadingKey(undefined);
    if (result) setLoaded({ key, report: result });
  };

  return (
    <div className={styles.box}>
      <strong>{t('alerts:takeover.reportText')}</strong>
      {report ? (
        [{ text: report.text }, ...(report.addedTexts ?? [])].map((entry, index) => (
          <div key={index}>
            <bdi>{entry.text}</bdi>
          </div>
        ))
      ) : (
        <div>
          <button
            type="button"
            className={styles.button}
            disabled={loading}
            aria-busy={loading}
            onClick={() => {
              void load();
            }}
          >
            {loading ? t('alerts:takeover.loadingReportText') : t('alerts:takeover.loadReportText')}
          </button>
        </div>
      )}
      {errorMessage ? (
        <p className={styles.error} role="alert">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
