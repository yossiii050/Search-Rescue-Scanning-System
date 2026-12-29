import type { AuditEntry } from '@sar/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatDateTime } from '../../../shared/lib/format';
import { describeApiError } from '../model/constants';
import { useIdentityClient } from './administration-context';
import styles from './administration.module.css';

function formatAuditValue(value: Record<string, unknown> | undefined, fallback: string): string {
  if (!value) return fallback;
  return JSON.stringify(value);
}

/**
 * Administrative audit trail table filterable by actor, target, and time (S4-15 AC 2, FR-115).
 */
export function AuditTrailPanel() {
  const { t, i18n } = useTranslation();
  const client = useIdentityClient();

  const [actorId, setActorId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [fromTime, setFromTime] = useState('');
  const [toTime, setToTime] = useState('');
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadEntries = useCallback(
    async (
      filters: { actorId?: string; targetId?: string; from?: string; to?: string },
      cursor?: string,
    ) => {
      if (!client) return;
      setLoading(true);
      setErrorMessage(null);
      try {
        const page = await client.listAuditEntries({
          ...(filters.actorId ? { actorId: filters.actorId } : {}),
          ...(filters.targetId ? { targetId: filters.targetId } : {}),
          ...(filters.from ? { from: filters.from } : {}),
          ...(filters.to ? { to: filters.to } : {}),
          ...(cursor ? { cursor } : {}),
        });
        setEntries((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
      } catch (error) {
        setErrorMessage(describeApiError(error, t).message);
      } finally {
        setLoading(false);
      }
    },
    [client, t],
  );

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    void client
      .listAuditEntries()
      .then((page) => {
        if (cancelled) return;
        setEntries(page.items);
        setNextCursor(page.nextCursor);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setErrorMessage(describeApiError(error, t).message);
      });
    return () => {
      cancelled = true;
    };
  }, [client, t]);

  const currentFilters = () => ({
    ...(actorId.trim() !== '' ? { actorId: actorId.trim() } : {}),
    ...(targetId.trim() !== '' ? { targetId: targetId.trim() } : {}),
    ...(fromTime.trim() !== '' ? { from: fromTime.trim() } : {}),
    ...(toTime.trim() !== '' ? { to: toTime.trim() } : {}),
  });

  const handleFilter = (event: FormEvent) => {
    event.preventDefault();
    void loadEntries(currentFilters());
  };

  const noneText = t('administration:audit.none');
  const rows = entries.map((entry) => ({
    entry,
    formattedTime: formatDateTime(entry.time, i18n.language),
    actionLabel: codeLabel(t, 'action', entry.action),
    oldText: formatAuditValue(entry.oldValue, noneText),
    newText: formatAuditValue(entry.newValue, noneText),
  }));

  return (
    <section className={styles.panel} aria-labelledby="audit-trail-heading">
      <h2 id="audit-trail-heading" className={styles.sectionTitle}>
        {t('administration:audit.title')}
      </h2>

      <form className={styles.searchBar} onSubmit={handleFilter}>
        <input
          type="text"
          className={styles.input}
          aria-label={t('administration:audit.actorLabel')}
          placeholder={t('administration:audit.actorPlaceholder')}
          value={actorId}
          onChange={(e) => setActorId(e.target.value)}
        />
        <input
          type="text"
          className={styles.input}
          aria-label={t('administration:audit.targetLabel')}
          placeholder={t('administration:audit.targetPlaceholder')}
          value={targetId}
          onChange={(e) => setTargetId(e.target.value)}
        />
        <input
          type="text"
          className={styles.input}
          aria-label={t('administration:audit.fromLabel')}
          placeholder={t('administration:audit.fromLabel')}
          value={fromTime}
          onChange={(e) => setFromTime(e.target.value)}
        />
        <input
          type="text"
          className={styles.input}
          aria-label={t('administration:audit.toLabel')}
          placeholder={t('administration:audit.toLabel')}
          value={toTime}
          onChange={(e) => setToTime(e.target.value)}
        />
        <button
          type="submit"
          className={styles.primaryButton}
          aria-busy={loading}
          disabled={loading}
        >
          {t('administration:audit.filterButton')}
        </button>
      </form>

      {errorMessage ? (
        <div className={styles.alertError} role="alert">
          {errorMessage}
        </div>
      ) : null}

      <div className={styles.tableWrap}>
        {loading && rows.length === 0 ? (
          <p className={styles.muted} role="status">
            {t('administration:audit.loading')}
          </p>
        ) : rows.length === 0 ? (
          <p className={styles.muted} role="status">
            {t('administration:audit.empty')}
          </p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t('administration:audit.colTime')}</th>
                <th scope="col">{t('administration:audit.colActor')}</th>
                <th scope="col">{t('administration:audit.colAction')}</th>
                <th scope="col">{t('administration:audit.colTarget')}</th>
                <th scope="col">{t('administration:audit.colOldValue')}</th>
                <th scope="col">{t('administration:audit.colNewValue')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ entry, formattedTime, actionLabel, oldText, newText }) => (
                <tr key={entry.entryId}>
                  <td>{formattedTime}</td>
                  <td dir="ltr">
                    <bdi>{entry.actor}</bdi>
                  </td>
                  <td>{actionLabel}</td>
                  <td dir="ltr">{entry.targetUserId ?? noneText}</td>
                  <td dir="ltr">
                    <code className={styles.codeCell}>{oldText}</code>
                  </td>
                  <td dir="ltr">
                    <code className={styles.codeCell}>{newText}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {nextCursor ? (
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={loading}
            onClick={() => {
              void loadEntries(currentFilters(), nextCursor);
            }}
          >
            {t('administration:audit.loadMore')}
          </button>
        </div>
      ) : null}
    </section>
  );
}
