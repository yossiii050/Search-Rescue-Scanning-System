import type { LogEntry, LogRef } from '@sar/contracts';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { describeCommandError, useOperationsClient } from '../../commands';
import {
  selectParticipantIds,
  selectReferencePointIds,
  selectReferencePoints,
  selectSubjectIds,
  selectSubjects,
  useIncidentSelector,
} from '../../incident-state';
import styles from './event-log-panel.module.css';

export interface LogManualEntryFormProps {
  incidentId: string;
  pickedLocation?: { lat: number; lon: number } | undefined;
  pickingOnMap?: boolean;
  onTogglePickOnMap?: (() => void) | undefined;
  onClearPickedLocation?: (() => void) | undefined;
  onCreated: (entry: LogEntry) => void;
  onCancel: () => void;
}

/**
 * Form to append a manual event log entry with optional coordinates and related entity (FR-903 AC 1).
 */
export function LogManualEntryForm({
  incidentId,
  pickedLocation,
  pickingOnMap = false,
  onTogglePickOnMap,
  onClearPickedLocation,
  onCreated,
  onCancel,
}: LogManualEntryFormProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const textId = useId();
  const latId = useId();
  const lonId = useId();
  const refKindId = useId();
  const refIdInputId = useId();

  const operations = useOperationsClient();
  const participantIds = useIncidentSelector(selectParticipantIds);
  const subjectIds = useIncidentSelector(selectSubjectIds);
  const subjects = useIncidentSelector(selectSubjects);
  const refPointIds = useIncidentSelector(selectReferencePointIds);
  const refPoints = useIncidentSelector(selectReferencePoints);

  const [text, setText] = useState('');
  const [latText, setLatText] = useState('');
  const [lonText, setLonText] = useState('');
  const [refKind, setRefKind] = useState('');
  const [refId, setRefId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const effectiveLat = pickedLocation ? String(pickedLocation.lat) : latText;
  const effectiveLon = pickedLocation ? String(pickedLocation.lon) : lonText;

  const refOptions: { id: string; label: string }[] =
    refKind === 'subject'
      ? subjectIds.map((id) => ({ id, label: subjects[id]?.displayLabel ?? id }))
      : refKind === 'reference-point'
        ? refPointIds.map((id) => ({ id, label: refPoints[id]?.type ?? id }))
        : refKind === 'participation'
          ? participantIds.map((id) => ({ id, label: id }))
          : [];

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
    const trimmed = text.trim();
    if (!trimmed) {
      setErrorMessage(t('event-log:errors.textRequired'));
      return;
    }

    let location: { lat: number; lon: number } | undefined;
    if (effectiveLat.trim() !== '' || effectiveLon.trim() !== '') {
      const lat = Number(effectiveLat);
      const lon = Number(effectiveLon);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lat < -90 ||
        lat > 90 ||
        lon < -180 ||
        lon > 180
      ) {
        setErrorMessage(t('event-log:errors.locationInvalid'));
        return;
      }
      location = { lat, lon };
    }

    const ref: LogRef | undefined =
      refKind && refId.trim() ? { kind: refKind, id: refId.trim() } : undefined;

    setErrorMessage(undefined);
    setSubmitting(true);
    try {
      const created = await operations.addLogEntry(incidentId, {
        text: trimmed,
        ...(location ? { location } : {}),
        ...(ref ? { ref } : {}),
        requestId: crypto.randomUUID(),
      });
      onClearPickedLocation?.();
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
          {t('event-log:manual.textLabel')}
        </label>
        <textarea
          id={textId}
          className={styles.textarea}
          rows={3}
          maxLength={2000}
          value={text}
          onChange={(event) => setText(event.target.value)}
          required
        />
      </div>

      {onTogglePickOnMap ? (
        <div>
          <button
            type="button"
            className={styles.secondaryButton}
            aria-pressed={pickingOnMap}
            onClick={onTogglePickOnMap}
          >
            {pickingOnMap ? t('event-log:manual.pickingOnMap') : t('event-log:manual.pickOnMap')}
          </button>
        </div>
      ) : null}

      <div className={styles.filterRow}>
        <div className={styles.field}>
          <label htmlFor={latId} className={styles.label}>
            {t('event-log:manual.latLabel')}
          </label>
          <input
            id={latId}
            className={styles.input}
            type="number"
            step="any"
            value={effectiveLat}
            onChange={(event) => {
              onClearPickedLocation?.();
              setLatText(event.target.value);
            }}
          />
        </div>
        <div className={styles.field}>
          <label htmlFor={lonId} className={styles.label}>
            {t('event-log:manual.lonLabel')}
          </label>
          <input
            id={lonId}
            className={styles.input}
            type="number"
            step="any"
            value={effectiveLon}
            onChange={(event) => {
              onClearPickedLocation?.();
              setLonText(event.target.value);
            }}
          />
        </div>
      </div>

      <div className={styles.filterRow}>
        <div className={styles.field}>
          <label htmlFor={refKindId} className={styles.label}>
            {t('event-log:manual.refKindLabel')}
          </label>
          <select
            id={refKindId}
            className={styles.select}
            value={refKind}
            onChange={(event) => {
              setRefKind(event.target.value);
              setRefId('');
            }}
          >
            <option value="">{t('event-log:manual.refNone')}</option>
            <option value="subject">{t('event-log:manual.refKinds.subject')}</option>
            <option value="reference-point">{t('event-log:manual.refKinds.referencePoint')}</option>
            <option value="participation">{t('event-log:manual.refKinds.participation')}</option>
          </select>
        </div>
        {refKind ? (
          <div className={styles.field}>
            <label htmlFor={refIdInputId} className={styles.label}>
              {t('event-log:manual.refIdLabel')}
            </label>
            {refOptions.length > 0 ? (
              <select
                id={refIdInputId}
                className={styles.select}
                value={refId}
                onChange={(event) => setRefId(event.target.value)}
              >
                <option value="">{t('event-log:manual.refNone')}</option>
                {refOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={refIdInputId}
                className={styles.input}
                type="text"
                value={refId}
                onChange={(event) => setRefId(event.target.value)}
              />
            )}
          </div>
        ) : null}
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
          {submitting ? t('event-log:actions.saving') : t('event-log:manual.submit')}
        </button>
      </div>
    </form>
  );
}
