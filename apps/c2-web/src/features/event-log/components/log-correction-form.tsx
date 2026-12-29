import type { LogEntry } from '@sar/contracts';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { describeCommandError, useOperationsClient } from '../../commands';
import styles from './event-log-panel.module.css';

export interface LogCorrectionFormProps {
  incidentId: string;
  targetEntry: LogEntry;
  onCreated: (entry: LogEntry) => void;
  onCancel: () => void;
}

/**
 * Form to append a linked correction entry for an existing log entry (FR-904 AC 2).
 */
export function LogCorrectionForm({
  incidentId,
  targetEntry,
  onCreated,
  onCancel,
}: LogCorrectionFormProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const textId = useId();
  const operations = useOperationsClient();

  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
    const trimmed = text.trim();
    if (!trimmed) {
      setErrorMessage(t('event-log:errors.textRequired'));
      return;
    }
    setErrorMessage(undefined);
    setSubmitting(true);
    try {
      const created = await operations.correctLogEntry(incidentId, targetEntry.entryId, {
        text: trimmed,
        requestId: crypto.randomUUID(),
      });
      onCreated(created);
    } catch (error: unknown) {
      setErrorMessage(describeCommandError(error, t, language).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate>
      {errorMessage ? (
        <div role="alert" className={styles.alertError}>
          {errorMessage}
        </div>
      ) : null}
      <div className={styles.field}>
        <label htmlFor={textId} className={styles.label}>
          {t('event-log:correction.label', { seq: targetEntry.logSeq })}
        </label>
        <textarea
          id={textId}
          className={styles.textarea}
          rows={2}
          maxLength={2000}
          value={text}
          onChange={(event) => setText(event.target.value)}
          required
        />
      </div>
      <div className={styles.actionsRow}>
        <button
          type="button"
          className={styles.secondaryButton}
          onClick={onCancel}
          disabled={submitting}
        >
          {t('event-log:actions.cancel')}
        </button>
        <button
          type="submit"
          className={styles.primaryButton}
          aria-busy={submitting}
          disabled={submitting}
        >
          {submitting ? t('event-log:actions.saving') : t('event-log:correction.submit')}
        </button>
      </div>
    </form>
  );
}
