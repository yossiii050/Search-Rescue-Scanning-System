import type { ReferencePoint } from '@sar/contracts';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { describeCommandError, useCatalogs, useOperationsClient } from '../../commands';
import { useIncidentResync } from '../../incident-state';
import styles from './incidents.module.css';

export interface ReferencePointEditFormProps {
  point: ReferencePoint;
  onDone: () => void;
  onError: (message: string) => void;
}

/**
 * Keyboard form to edit or move an existing reference point (FR-206, FR-701, FR-709).
 */
export function ReferencePointEditForm({ point, onDone, onError }: ReferencePointEditFormProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const typeId = useId();
  const latId = useId();
  const lonId = useId();
  const sourceId = useId();
  const confidenceId = useId();

  const operations = useOperationsClient();
  const catalogs = useCatalogs();
  const resync = useIncidentResync();

  const [type, setType] = useState(point.type);
  const [latText, setLatText] = useState(String(point.location.lat));
  const [lonText, setLonText] = useState(String(point.location.lon));
  const [source, setSource] = useState(point.source ?? '');
  const [confidence, setConfidence] = useState(point.confidence ?? '');
  const [saving, setSaving] = useState(false);

  const typeOptions = catalogs.referencePointTypes.map((code) => ({
    code,
    label: codeLabel(t, 'referencePointTypes', code),
  }));
  const confidenceOptions = catalogs.referencePointConfidences.map((code) => ({
    code,
    label: codeLabel(t, 'referencePointConfidences', code),
  }));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
    const lat = Number(latText);
    const lon = Number(lonText);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      onError(t('incidents:new.errors.locationRequired'));
      return;
    }
    setSaving(true);
    try {
      await operations.editReferencePoint(point.referencePointId, {
        type,
        location: { lat, lon },
        source: source.trim() ? source.trim() : null,
        confidence: confidence ? confidence : null,
        expectedVersion: point.version,
      });
      onDone();
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      onError(info.message);
      if (info.isConflict) {
        resync('operations');
        onDone();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className={styles.formGrid} onSubmit={handleSubmit} noValidate>
      <div className={styles.field}>
        <label htmlFor={typeId} className={styles.label}>
          {t('incidents:referencePoints.typeLabel')}
        </label>
        <select
          id={typeId}
          className={styles.select}
          value={type}
          onChange={(event) => setType(event.target.value)}
        >
          {typeOptions.map((option) => (
            <option key={option.code} value={option.code}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <div className={styles.fieldRow}>
        <div className={styles.field}>
          <label htmlFor={latId} className={styles.label}>
            {t('incidents:new.latLabel')}
          </label>
          <input
            id={latId}
            className={styles.input}
            type="number"
            step="any"
            value={latText}
            onChange={(event) => setLatText(event.target.value)}
            required
          />
        </div>
        <div className={styles.field}>
          <label htmlFor={lonId} className={styles.label}>
            {t('incidents:new.lonLabel')}
          </label>
          <input
            id={lonId}
            className={styles.input}
            type="number"
            step="any"
            value={lonText}
            onChange={(event) => setLonText(event.target.value)}
            required
          />
        </div>
      </div>
      <div className={styles.field}>
        <label htmlFor={sourceId} className={styles.label}>
          {t('incidents:referencePoints.sourceLabel')}
        </label>
        <input
          id={sourceId}
          className={styles.input}
          type="text"
          maxLength={200}
          value={source}
          onChange={(event) => setSource(event.target.value)}
        />
      </div>
      <div className={styles.field}>
        <label htmlFor={confidenceId} className={styles.label}>
          {t('incidents:referencePoints.confidenceLabel')}
        </label>
        <select
          id={confidenceId}
          className={styles.select}
          value={confidence}
          onChange={(event) => setConfidence(event.target.value)}
        >
          <option value="">{t('incidents:details.none')}</option>
          {confidenceOptions.map((option) => (
            <option key={option.code} value={option.code}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <div className={styles.actionsRow}>
        <button type="button" className={styles.secondaryButton} onClick={onDone} disabled={saving}>
          {t('incidents:details.cancel')}
        </button>
        <button type="submit" className={styles.primaryButton} aria-busy={saving} disabled={saving}>
          {saving ? t('incidents:details.saving') : t('incidents:details.save')}
        </button>
      </div>
    </form>
  );
}
