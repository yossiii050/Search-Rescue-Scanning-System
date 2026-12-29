import type { IncidentSummary, UnaccountedParticipation } from '@sar/contracts';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { useHasCapability } from '../../auth';
import { describeCommandError, useCatalogs, useOperationsClient } from '../../commands';
import { useIncidentResync } from '../../incident-state';
import { Dialog } from '../../../shared/ui';
import styles from './incidents.module.css';

export interface CloseIncidentDialogProps {
  incident: IncidentSummary;
  onClosed: () => void;
  onCancel: () => void;
}

function extractUnaccounted(
  data: Readonly<Record<string, unknown>> | undefined,
): UnaccountedParticipation[] {
  if (!data || !Array.isArray(data.unaccounted)) return [];
  const result: UnaccountedParticipation[] = [];
  for (const item of data.unaccounted) {
    if (
      item &&
      typeof item === 'object' &&
      'participationId' in item &&
      'displayName' in item &&
      typeof item.participationId === 'string' &&
      typeof item.displayName === 'string'
    ) {
      result.push({
        participationId: item.participationId,
        displayName: item.displayName,
      });
    }
  }
  return result;
}

/**
 * Dialog to close an incident with outcome selection, accountability-block feedback (FR-213 AC 1),
 * and capability-gated accountability override requiring a non-empty reason (FR-213 AC 2).
 */
export function CloseIncidentDialog({ incident, onClosed, onCancel }: CloseIncidentDialogProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const outcomeId = useId();
  const outcomeTextId = useId();
  const overrideCheckId = useId();
  const overrideReasonId = useId();

  const operations = useOperationsClient();
  const catalogs = useCatalogs();
  const resync = useIncidentResync();

  const scopeMode =
    incident.mode === 'exercise' ? 'exercise' : incident.mode === 'real' ? 'real' : undefined;
  const canOverride = useHasCapability('incidents.close.override', scopeMode);

  const [outcome, setOutcome] = useState(catalogs.incidentOutcomes[0] ?? 'found-alive');
  const [outcomeText, setOutcomeText] = useState('');
  const [useOverride, setUseOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [unaccounted, setUnaccounted] = useState<readonly UnaccountedParticipation[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const effectiveOutcome = catalogs.incidentOutcomes.includes(outcome)
    ? outcome
    : (catalogs.incidentOutcomes[0] ?? outcome);

  const outcomeOptions = catalogs.incidentOutcomes.map((code) => ({
    code,
    label: codeLabel(t, 'incidentOutcomes', code),
  }));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
    if (effectiveOutcome === 'other' && outcomeText.trim().length === 0) {
      setErrorMessage(t('incidents:lifecycle.close.errors.outcomeTextRequired'));
      return;
    }
    if (useOverride) {
      const trimmedReason = overrideReason.trim();
      if (trimmedReason.length === 0 || trimmedReason.length > 1000) {
        setErrorMessage(t('incidents:lifecycle.close.errors.overrideReasonRequired'));
        return;
      }
    }

    setErrorMessage(undefined);
    setSubmitting(true);
    try {
      await operations.closeIncident(incident.incidentId, {
        outcome: effectiveOutcome,
        ...(outcomeText.trim() ? { outcomeText: outcomeText.trim() } : {}),
        ...(useOverride ? { override: { reason: overrideReason.trim() } } : {}),
        expectedVersion: incident.version,
      });
      onClosed();
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      setErrorMessage(info.message);
      if (info.reasonCode === 'incident.accountability-not-empty') {
        setUnaccounted(extractUnaccounted(info.data));
      }
      if (info.isConflict) {
        resync('operations');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open
      busy={submitting}
      title={t('incidents:lifecycle.close.title')}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      {errorMessage ? (
        <div role="alert" className={styles.alertError}>
          <p>{errorMessage}</p>
          {unaccounted.length > 0 ? (
            <>
              <p>{t('incidents:lifecycle.close.unaccountedHeading')}</p>
              <ul>
                {unaccounted.map((person) => (
                  <li key={person.participationId}>
                    <bdi>{person.displayName}</bdi>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}

      <form className={styles.formGrid} onSubmit={handleSubmit} noValidate>
        <div className={styles.field}>
          <label htmlFor={outcomeId} className={styles.label}>
            {t('incidents:lifecycle.close.outcomeLabel')}
          </label>
          <select
            id={outcomeId}
            className={styles.select}
            value={effectiveOutcome}
            onChange={(event) => setOutcome(event.target.value)}
          >
            {outcomeOptions.map((option) => (
              <option key={option.code} value={option.code}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        {effectiveOutcome === 'other' ? (
          <div className={styles.field}>
            <label htmlFor={outcomeTextId} className={styles.label}>
              {t('incidents:lifecycle.close.outcomeTextLabel')}
            </label>
            <input
              id={outcomeTextId}
              className={styles.input}
              type="text"
              maxLength={500}
              value={outcomeText}
              onChange={(event) => setOutcomeText(event.target.value)}
              required
            />
          </div>
        ) : null}

        {canOverride ? (
          <div className={styles.field}>
            <label htmlFor={overrideCheckId} className={styles.label}>
              <input
                id={overrideCheckId}
                type="checkbox"
                checked={useOverride}
                onChange={(event) => setUseOverride(event.target.checked)}
              />{' '}
              {t('incidents:lifecycle.close.overrideCheckbox')}
            </label>
            {useOverride ? (
              <>
                <label htmlFor={overrideReasonId} className={styles.label}>
                  {t('incidents:lifecycle.close.overrideReasonLabel')}
                </label>
                <textarea
                  id={overrideReasonId}
                  className={styles.input}
                  rows={3}
                  maxLength={1000}
                  value={overrideReason}
                  onChange={(event) => setOverrideReason(event.target.value)}
                  required
                />
              </>
            ) : null}
          </div>
        ) : null}

        <div className={styles.actionsRow}>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={onCancel}
            disabled={submitting}
          >
            {t('incidents:details.cancel')}
          </button>
          <button
            type="submit"
            className={styles.primaryButton}
            aria-busy={submitting}
            disabled={submitting}
          >
            {submitting
              ? t('incidents:lifecycle.close.submitting')
              : t('incidents:lifecycle.close.submit')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
