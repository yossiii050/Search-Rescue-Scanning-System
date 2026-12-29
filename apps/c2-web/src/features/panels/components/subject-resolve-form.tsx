import type { Subject } from '@sar/contracts';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { describeCommandError, useCatalogs, useOperationsClient } from '../../commands';
import { useIncidentResync } from '../../incident-state';
import styles from './subjects-panel.module.css';

export interface SubjectResolveFormProps {
  subject: Subject;
  onDone: () => void;
}

/**
 * Form to record a subject's resolution outcome (FR-210). Requires `outcomeText` when `outcome === 'other'`.
 */
export function SubjectResolveForm({ subject, onDone }: SubjectResolveFormProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const outcomeId = useId();
  const outcomeTextId = useId();

  const operations = useOperationsClient();
  const catalogs = useCatalogs();
  const resync = useIncidentResync();

  const [outcome, setOutcome] = useState(catalogs.subjectOutcomes[0] ?? 'found-alive');
  const [outcomeText, setOutcomeText] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const outcomeOptions = catalogs.subjectOutcomes.map((code) => ({
    code,
    label: codeLabel(t, 'subjectOutcomes', code),
  }));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
    if (outcome === 'other' && outcomeText.trim().length === 0) {
      setErrorMessage(t('panels:subjects.errors.outcomeTextRequired'));
      return;
    }
    setErrorMessage(undefined);
    setSaving(true);
    try {
      await operations.resolveSubject(subject.subjectId, {
        outcome,
        ...(outcomeText.trim() ? { outcomeText: outcomeText.trim() } : {}),
        expectedVersion: subject.version,
      });
      onDone();
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      setErrorMessage(info.message);
      if (info.isConflict) resync('operations');
    } finally {
      setSaving(false);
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
        <label htmlFor={outcomeId} className={styles.label}>
          {t('panels:subjects.resolve.outcomeLabel')}
        </label>
        <select
          id={outcomeId}
          className={styles.select}
          value={outcome}
          onChange={(event) => setOutcome(event.target.value)}
        >
          {outcomeOptions.map((option) => (
            <option key={option.code} value={option.code}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {outcome === 'other' ? (
        <div className={styles.field}>
          <label htmlFor={outcomeTextId} className={styles.label}>
            {t('panels:subjects.resolve.outcomeTextLabel')}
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

      <div className={styles.actionsRow}>
        <button type="button" className={styles.secondaryButton} onClick={onDone} disabled={saving}>
          {t('panels:subjects.cancel')}
        </button>
        <button type="submit" className={styles.primaryButton} aria-busy={saving} disabled={saving}>
          {saving ? t('panels:subjects.saving') : t('panels:subjects.resolve.submit')}
        </button>
      </div>
    </form>
  );
}
