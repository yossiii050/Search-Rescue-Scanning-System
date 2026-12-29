import type { Alert } from '@sar/contracts';
import { type FormEvent, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUiActions } from '../../../shared/ui-state/ui-state';
import { useHasCapability } from '../../auth';
import { useAlertCommands } from '../hooks/use-alert-commands';
import styles from './alert-resolution-actions.module.css';

const MAX_SOS_NOTE_LEN = 1_000;
const MAX_REJECT_REASON_LEN = 500;

export interface AlertResolutionActionsProps {
  alert: Alert;
  /** Optional callback after a Subject found report is verified and the user clicks Open subjects. */
  onOpenSubjects?: () => void;
}

/**
 * Capability-gated resolution actions for Critical alerts (S7-23):
 * - SOS -> Resolve SOS with required note (`sos.resolve`, FR-808 AC 2)
 * - Subject found -> Verify / Reject with required reason (`reports.verify`, FR-809 AC 2–3);
 *   after Verify, prompts to open the Subjects view for FR-210 resolution.
 * - Critical finding -> Mark handled (`alerts.acknowledge`, FR-810).
 */
export function AlertResolutionActions({ alert, onOpenSubjects }: AlertResolutionActionsProps) {
  const { t } = useTranslation();
  const { showView } = useUiActions();
  const canResolveSos = useHasCapability('sos.resolve');
  const canVerifyReport = useHasCapability('reports.verify');
  const canHandleFinding = useHasCapability('alerts.acknowledge');

  const { submitting, errorMessage, clearError, resolveSos, verifySubjectFound, handleAlert } =
    useAlertCommands();

  const [mode, setMode] = useState<'idle' | 'resolve-sos' | 'reject-subject'>('idle');
  const [textInput, setTextInput] = useState('');
  const [validationError, setValidationError] = useState<string | undefined>(undefined);
  const [verifiedPrompt, setVerifiedPrompt] = useState(false);

  const inputId = useId();

  if (alert.state !== 'open' && !verifiedPrompt) return null;

  const openSubjects = () => {
    setVerifiedPrompt(false);
    if (onOpenSubjects) onOpenSubjects();
    else showView('subjects');
  };

  if (verifiedPrompt) {
    return (
      <div className={styles.prompt} role="status">
        <span>{t('alerts:resolution.verifiedPrompt')}</span>
        <div className={styles.row}>
          <button
            type="button"
            className={`${styles.button} ${styles.primary}`}
            onClick={openSubjects}
          >
            {t('alerts:resolution.openSubjects')}
          </button>
        </div>
      </div>
    );
  }

  const resetForm = () => {
    setMode('idle');
    setTextInput('');
    setValidationError(undefined);
    clearError();
  };

  const handleResolveSosSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = textInput.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_SOS_NOTE_LEN) {
      setValidationError(t('alerts:resolution.resolveSosNoteRequired'));
      return;
    }
    setValidationError(undefined);
    const updated = await resolveSos(alert, trimmed);
    if (updated) resetForm();
  };

  const handleRejectSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = textInput.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_REJECT_REASON_LEN) {
      setValidationError(t('alerts:resolution.rejectReasonRequired'));
      return;
    }
    setValidationError(undefined);
    const updated = await verifySubjectFound(alert, 'rejected', trimmed);
    if (updated) resetForm();
  };

  const handleVerifyClick = async () => {
    setValidationError(undefined);
    const updated = await verifySubjectFound(alert, 'verified');
    if (updated) setVerifiedPrompt(true);
  };

  const displayError = validationError ?? errorMessage;

  if (alert.type === 'sos') {
    if (!canResolveSos) return null;
    if (mode === 'resolve-sos') {
      return (
        <form
          className={styles.form}
          onSubmit={(event) => {
            void handleResolveSosSubmit(event);
          }}
          noValidate
        >
          <label htmlFor={inputId} className={styles.label}>
            {t('alerts:resolution.resolveSosNoteLabel')}
          </label>
          <textarea
            id={inputId}
            className={styles.textarea}
            value={textInput}
            placeholder={t('alerts:resolution.resolveSosNotePlaceholder')}
            onChange={(event) => {
              setTextInput(event.target.value);
              if (validationError) setValidationError(undefined);
            }}
          />
          {displayError ? (
            <p className={styles.error} role="alert">
              {displayError}
            </p>
          ) : null}
          <div className={styles.row}>
            <button
              type="submit"
              className={`${styles.button} ${styles.primary}`}
              aria-busy={submitting}
              disabled={submitting}
            >
              {submitting
                ? t('alerts:resolution.submitting')
                : t('alerts:resolution.confirmResolveSos')}
            </button>
            <button type="button" className={styles.button} onClick={resetForm}>
              {t('alerts:resolution.cancel')}
            </button>
          </div>
        </form>
      );
    }

    return (
      <div className={styles.wrap}>
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          onClick={() => {
            clearError();
            setMode('resolve-sos');
          }}
        >
          {t('alerts:resolution.resolveSos')}
        </button>
      </div>
    );
  }

  if (alert.type === 'subject-found') {
    if (!canVerifyReport) return null;
    if (mode === 'reject-subject') {
      return (
        <form
          className={styles.form}
          onSubmit={(event) => {
            void handleRejectSubmit(event);
          }}
          noValidate
        >
          <label htmlFor={inputId} className={styles.label}>
            {t('alerts:resolution.rejectReasonLabel')}
          </label>
          <textarea
            id={inputId}
            className={styles.textarea}
            value={textInput}
            placeholder={t('alerts:resolution.rejectReasonPlaceholder')}
            onChange={(event) => {
              setTextInput(event.target.value);
              if (validationError) setValidationError(undefined);
            }}
          />
          {displayError ? (
            <p className={styles.error} role="alert">
              {displayError}
            </p>
          ) : null}
          <div className={styles.row}>
            <button
              type="submit"
              className={`${styles.button} ${styles.danger}`}
              aria-busy={submitting}
              disabled={submitting}
            >
              {submitting
                ? t('alerts:resolution.submitting')
                : t('alerts:resolution.confirmReject')}
            </button>
            <button type="button" className={styles.button} onClick={resetForm}>
              {t('alerts:resolution.cancel')}
            </button>
          </div>
        </form>
      );
    }

    return (
      <div className={styles.wrap}>
        <div className={styles.row}>
          <button
            type="button"
            className={`${styles.button} ${styles.primary}`}
            disabled={submitting}
            aria-busy={submitting}
            onClick={() => {
              void handleVerifyClick();
            }}
          >
            {t('alerts:resolution.verifySubjectFound')}
          </button>
          <button
            type="button"
            className={`${styles.button} ${styles.danger}`}
            disabled={submitting}
            onClick={() => {
              clearError();
              setMode('reject-subject');
            }}
          >
            {t('alerts:resolution.rejectSubjectFound')}
          </button>
        </div>
        {displayError ? (
          <p className={styles.error} role="alert">
            {displayError}
          </p>
        ) : null}
      </div>
    );
  }

  if (alert.type === 'critical-finding') {
    if (!canHandleFinding) return null;
    return (
      <div className={styles.wrap}>
        <button
          type="button"
          className={styles.button}
          disabled={submitting}
          aria-busy={submitting}
          onClick={() => {
            void handleAlert(alert);
          }}
        >
          {submitting
            ? t('alerts:resolution.submitting')
            : t('alerts:resolution.markFindingHandled')}
        </button>
        {displayError ? (
          <p className={styles.error} role="alert">
            {displayError}
          </p>
        ) : null}
      </div>
    );
  }

  return null;
}
