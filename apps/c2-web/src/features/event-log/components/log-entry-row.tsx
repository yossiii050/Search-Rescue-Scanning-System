import type { LogEntry } from '@sar/contracts';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatCoordinates, formatDateTime } from '../../../shared/lib/format';
import { formatLogEntryDetails, isSensitiveSubjectFoundEntry } from '../model/format-log-entry';
import { LogCorrectionForm } from './log-correction-form';
import styles from './event-log-panel.module.css';

export interface LogEntryRowProps {
  incidentId: string;
  entry: LogEntry;
  originalEntry: LogEntry | undefined;
  corrections: readonly LogEntry[];
  canWrite: boolean;
  isCorrecting: boolean;
  onStartCorrect: () => void;
  onCancelCorrect: () => void;
  onCorrectionCreated: (created: LogEntry) => void;
}

/**
 * Renders a single append-only event log entry with linked correction badges (FR-904).
 * Never offers edit or delete actions.
 */
export function LogEntryRow({
  incidentId,
  entry,
  originalEntry,
  corrections,
  canWrite,
  isCorrecting,
  onStartCorrect,
  onCancelCorrect,
  onCorrectionCreated,
}: LogEntryRowProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;

  const typeLabel = codeLabel(t, 'logEntryTypes', entry.type);
  const timeLabel = formatDateTime(entry.serverTime, language);
  const detailsText = formatLogEntryDetails(entry, t, language);
  const showEntryText = Boolean(entry.text) && !isSensitiveSubjectFoundEntry(entry);
  const alertOrBroadcastRefs = entry.refs.filter(
    (ref) => ref.kind === 'alert' || ref.kind === 'broadcast',
  );
  const coordsText = entry.location
    ? formatCoordinates(entry.location.lat, entry.location.lon)
    : undefined;
  const correctsLabel = entry.correctsEntryId
    ? originalEntry
      ? t('event-log:links.correctsSeq', { seq: originalEntry.logSeq })
      : t('event-log:links.correctsId', { id: entry.correctsEntryId })
    : undefined;
  const correctedByLabel =
    corrections.length > 0
      ? t('event-log:links.correctedBy', {
          seqs: corrections.map((c) => `#${c.logSeq}`).join(', '),
        })
      : undefined;

  return (
    <li className={styles.entry} data-log-entry={entry.entryId}>
      <div className={styles.entryMeta}>
        <span className={styles.mono}>{`#${entry.logSeq}`}</span>
        <span className={styles.badge}>{typeLabel}</span>
        <time dateTime={entry.serverTime} className={styles.muted}>
          {timeLabel}
        </time>
        <span className={styles.muted}>
          <bdi>{entry.actor}</bdi>
        </span>
        {alertOrBroadcastRefs.map((ref) => (
          <span key={`${ref.kind}:${ref.id}`} className={styles.badge} title={ref.id}>
            {ref.kind === 'alert' ? t('event-log:refs.alert') : t('event-log:refs.broadcast')}
          </span>
        ))}
        {correctsLabel ? (
          <span className={`${styles.badge} ${styles.correctionBadge}`}>{correctsLabel}</span>
        ) : null}
        {correctedByLabel ? (
          <span className={`${styles.badge} ${styles.correctionBadge}`}>{correctedByLabel}</span>
        ) : null}
      </div>

      {detailsText ? (
        <p className={styles.muted}>
          <bdi>{detailsText}</bdi>
        </p>
      ) : null}

      {showEntryText ? (
        <p className={styles.entryText}>
          <bdi>{entry.text}</bdi>
        </p>
      ) : null}

      {coordsText ? <span className={styles.mono}>{coordsText}</span> : null}

      {canWrite && !isCorrecting ? (
        <div className={styles.actionsRow}>
          <button type="button" className={styles.secondaryButton} onClick={onStartCorrect}>
            {t('event-log:correction.button')}
          </button>
        </div>
      ) : null}

      {isCorrecting ? (
        <LogCorrectionForm
          incidentId={incidentId}
          targetEntry={entry}
          onCreated={onCorrectionCreated}
          onCancel={onCancelCorrect}
        />
      ) : null}
    </li>
  );
}
