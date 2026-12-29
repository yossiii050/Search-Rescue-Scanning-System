import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHasCapability } from '../../auth';
import { describeCommandError, useOperationsClient } from '../../commands';
import {
  selectIncident,
  useIncidentResync,
  useIncidentSelector,
  type Participant,
} from '../../incident-state';
import { isTerminalParticipantState } from '../model/participant-filters';
import styles from './participant-details.module.css';

type ActionMode = 'reject' | 'remove' | undefined;

/**
 * Capability-gated C2 actions for a participant (FR-305 AC 2–3/5, FR-318, FR-319, FR-709):
 * Approve, Reject (optional reason), Release, and Remove (confirmation + optional reason).
 * Hidden when the incident is closed or the user lacks the required capability.
 */
export function ParticipantActions({ participant }: { participant: Participant }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const incident = useIncidentSelector(selectIncident);
  const resync = useIncidentResync();
  const operations = useOperationsClient();
  const reasonId = useId();

  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const hasApproveCap = useHasCapability('participants.approve', scopeMode);
  const hasReleaseCap = useHasCapability('participants.release', scopeMode);
  const hasRemoveCap = useHasCapability('participants.remove', scopeMode);

  const [mode, setMode] = useState<ActionMode>(undefined);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // The command on its way, so that only its button shows it.
  const [running, setRunning] = useState<'approve' | 'release' | 'form'>();
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const summary = participant.summary;
  if (!incident || incident.state === 'closed' || !operations || !summary) return null;

  const isPending = summary.state === 'pending-approval';
  const isTerminal = isTerminalParticipantState(summary.state);

  const canApprove = isPending && hasApproveCap;
  const canReject = isPending && hasApproveCap;
  const canRelease = !isTerminal && hasReleaseCap;
  const canRemove = !isTerminal && hasRemoveCap;

  if (!canApprove && !canReject && !canRelease && !canRemove) return null;

  const handleError = (error: unknown) => {
    const info = describeCommandError(error, t, language);
    setErrorMessage(info.message);
    if (info.isConflict) resync('operations');
  };

  const runDirect = async (fn: () => Promise<unknown>) => {
    setErrorMessage(undefined);
    setSubmitting(true);
    try {
      await fn();
      setMode(undefined);
      setReason('');
    } catch (error: unknown) {
      handleError(error);
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprove = () => {
    setRunning('approve');
    void runDirect(() =>
      operations.approveParticipation(participant.participationId, {
        expectedVersion: summary.version,
      }),
    );
  };

  const handleRelease = () => {
    setRunning('release');
    void runDirect(() =>
      operations.releaseParticipation(participant.participationId, {
        expectedVersion: summary.version,
      }),
    );
  };

  const handleConfirmForm = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = reason.trim();
    setRunning('form');
    if (mode === 'reject') {
      void runDirect(() =>
        operations.rejectParticipation(participant.participationId, {
          ...(trimmed ? { reason: trimmed } : {}),
          expectedVersion: summary.version,
        }),
      );
    } else if (mode === 'remove') {
      void runDirect(() =>
        operations.removeParticipation(participant.participationId, {
          ...(trimmed ? { reason: trimmed } : {}),
          expectedVersion: summary.version,
        }),
      );
    }
  };

  return (
    <div className={styles.actionsBlock}>
      {errorMessage ? (
        <div role="alert" className={styles.alertError}>
          {errorMessage}
        </div>
      ) : null}

      <div className={styles.actionRow}>
        {canApprove ? (
          <button
            type="button"
            className={styles.primaryAction}
            disabled={submitting}
            aria-busy={submitting && running === 'approve'}
            onClick={handleApprove}
          >
            {submitting && running === 'approve'
              ? t('panels:details.actions.submitting')
              : t('panels:details.actions.approve')}
          </button>
        ) : null}
        {canReject ? (
          <button
            type="button"
            className={styles.action}
            disabled={submitting}
            onClick={() => {
              setErrorMessage(undefined);
              setReason('');
              setMode((current) => (current === 'reject' ? undefined : 'reject'));
            }}
          >
            {t('panels:details.actions.reject')}
          </button>
        ) : null}
        {canRelease ? (
          <button
            type="button"
            className={styles.action}
            disabled={submitting}
            aria-busy={submitting && running === 'release'}
            onClick={handleRelease}
          >
            {t('panels:details.actions.release')}
          </button>
        ) : null}
        {canRemove ? (
          <button
            type="button"
            className={styles.dangerAction}
            disabled={submitting}
            onClick={() => {
              setErrorMessage(undefined);
              setReason('');
              setMode((current) => (current === 'remove' ? undefined : 'remove'));
            }}
          >
            {t('panels:details.actions.remove')}
          </button>
        ) : null}
      </div>

      {mode === 'reject' || mode === 'remove' ? (
        <form className={styles.confirmBox} onSubmit={handleConfirmForm}>
          {mode === 'remove' ? (
            <p className={styles.confirmPrompt}>
              {t('panels:details.actions.removeConfirmPrompt', { name: summary.displayName })}
            </p>
          ) : null}
          <label htmlFor={reasonId} className={styles.fieldLabel}>
            {mode === 'reject'
              ? t('panels:details.actions.rejectReasonLabel')
              : t('panels:details.actions.removeReasonLabel')}
          </label>
          <input
            id={reasonId}
            type="text"
            maxLength={500}
            className={styles.textInput}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
          <div className={styles.actionRow}>
            <button
              type="submit"
              className={mode === 'remove' ? styles.dangerAction : styles.primaryAction}
              aria-busy={submitting}
              disabled={submitting}
            >
              {submitting
                ? t('panels:details.actions.submitting')
                : mode === 'reject'
                  ? t('panels:details.actions.confirmReject')
                  : t('panels:details.actions.confirmRemove')}
            </button>
            <button
              type="button"
              className={styles.action}
              disabled={submitting}
              onClick={() => {
                setMode(undefined);
                setReason('');
              }}
            >
              {t('panels:details.actions.cancel')}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
