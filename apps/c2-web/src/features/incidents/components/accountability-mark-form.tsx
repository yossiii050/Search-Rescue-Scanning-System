import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { describeCommandError, useOperationsClient } from '../../commands';
import { useIncidentResync } from '../../incident-state';
import styles from './incidents.module.css';

/**
 * Inline form to mark a removed participant accounted for with a mandatory note (FR-212 AC 2,
 * ICD-004 §1.14). Calls `markParticipationAccountedFor` with `expectedVersion` and surfaces
 * FR-709 conflicts.
 */
export function AccountabilityMarkForm({
  participationId,
  expectedVersion,
  onMarked,
}: {
  participationId: string;
  expectedVersion: number;
  onMarked: () => void;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const operations = useOperationsClient();
  const resync = useIncidentResync();
  const noteId = useId();

  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [validationError, setValidationError] = useState<string | undefined>(undefined);
  const [commandError, setCommandError] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);

  if (!operations) return null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = note.trim();
    if (trimmed.length === 0 || trimmed.length > 1000) {
      setValidationError(t('incidents:lifecycle.accountability.noteRequired'));
      return;
    }
    setValidationError(undefined);
    setCommandError(undefined);
    setSubmitting(true);
    try {
      await operations.markParticipationAccountedFor(participationId, {
        note: trimmed,
        expectedVersion,
      });
      setOpen(false);
      setNote('');
      onMarked();
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      setCommandError(info.message);
      if (info.isConflict) resync('operations');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) {
    return (
      <div className={styles.inlineActions}>
        <button
          type="button"
          className={styles.secondaryButton}
          onClick={() => {
            setValidationError(undefined);
            setCommandError(undefined);
            setOpen(true);
          }}
        >
          {t('incidents:lifecycle.accountability.markAccountedFor')}
        </button>
      </div>
    );
  }

  return (
    <form
      className={styles.formGrid}
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
    >
      {commandError ? (
        <div role="alert" className={styles.alertError}>
          {commandError}
        </div>
      ) : null}
      <div className={styles.field}>
        <label htmlFor={noteId} className={styles.label}>
          {t('incidents:lifecycle.accountability.noteLabel')}
        </label>
        <input
          id={noteId}
          type="text"
          maxLength={1000}
          className={styles.input}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
            if (validationError) setValidationError(undefined);
          }}
        />
        {validationError ? (
          <p role="alert" className={styles.fieldError}>
            {validationError}
          </p>
        ) : null}
      </div>
      <div className={styles.inlineActions}>
        <button
          type="submit"
          className={styles.primaryButton}
          aria-busy={submitting}
          disabled={submitting}
        >
          {submitting
            ? t('incidents:lifecycle.accountability.submitting')
            : t('incidents:lifecycle.accountability.confirmMark')}
        </button>
        <button
          type="button"
          className={styles.secondaryButton}
          disabled={submitting}
          onClick={() => {
            setOpen(false);
            setNote('');
            setValidationError(undefined);
            setCommandError(undefined);
          }}
        >
          {t('incidents:lifecycle.accountability.cancel')}
        </button>
      </div>
    </form>
  );
}
