import type { IncidentSummary } from '@sar/contracts';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatCoordinates } from '../../../shared/lib/format';
import { useCatalogs, useOperationsClient } from '../../commands';
import {
  mapOpenIncidentApiError,
  validateOpenIncidentForm,
  type OpenIncidentFieldErrors,
  type OpenIncidentFormValues,
} from '../model/incident-list';
import { Dialog } from '../../../shared/ui';
import styles from './incidents.module.css';
import { EmptyState } from '../../../shared/ui';

export interface MapPickerRenderProps {
  readonly point: { lat: number; lon: number } | undefined;
  readonly onPick: (point: { lat: number; lon: number }) => void;
}

export interface NewIncidentDialogProps {
  onCreated: (incident: IncidentSummary) => void;
  onCancel: () => void;
  renderMapPicker?: (props: MapPickerRenderProps) => ReactNode;
}

/**
 * Dialog/panel to open a new incident with minimum data: name and one reference point location (FR-201).
 * Supports clicking a point on the map (via `renderMapPicker` wired by `app-shell`) and keyboard entry.
 * Validation and server errors are shown as field errors translated from backend reason codes (FR-201 AC 2).
 */
export function NewIncidentDialog({
  onCreated,
  onCancel,
  renderMapPicker,
}: NewIncidentDialogProps) {
  const { t, i18n } = useTranslation();
  const operations = useOperationsClient();
  const catalogs = useCatalogs();
  const nameId = useId();
  const latId = useId();
  const lonId = useId();
  const typeId = useId();
  const sensitivityId = useId();

  const [values, setValues] = useState<OpenIncidentFormValues>({
    name: '',
    lat: '',
    lon: '',
    type: 'other',
    sensitivity: 'standard',
  });
  const [errors, setErrors] = useState<OpenIncidentFieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const parsedLat = values.lat.trim().length > 0 ? Number(values.lat) : Number.NaN;
  const parsedLon = values.lon.trim().length > 0 ? Number(values.lon) : Number.NaN;
  const selectedPoint =
    Number.isFinite(parsedLat) &&
    Number.isFinite(parsedLon) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    parsedLon >= -180 &&
    parsedLon <= 180
      ? { lat: parsedLat, lon: parsedLon }
      : undefined;

  const handleMapPick = (point: { lat: number; lon: number }) => {
    setValues((prev) => ({
      ...prev,
      lat: point.lat.toFixed(5),
      lon: point.lon.toFixed(5),
    }));
    setErrors((prev) => {
      if (!prev.location && !prev.form) return prev;
      const next: OpenIncidentFieldErrors = {};
      if (prev.name) next.name = prev.name;
      return next;
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!operations) return;

    const validation = validateOpenIncidentForm(values, t);
    if (!validation.ok) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setSubmitting(true);
    const language = i18n.resolvedLanguage ?? i18n.language;
    operations
      .openIncident({
        name: validation.data.name,
        primaryReferencePoint: {
          lat: validation.data.lat,
          lon: validation.data.lon,
        },
        type: validation.data.type,
        sensitivity: validation.data.sensitivity,
      })
      .then(
        (created) => {
          setSubmitting(false);
          onCreated(created);
        },
        (error: unknown) => {
          setSubmitting(false);
          setErrors(mapOpenIncidentApiError(error, values, t, language));
        },
      );
  };

  const incidentTypeOptions = catalogs.incidentTypes.map((code) => ({
    code,
    label: codeLabel(t, 'incidentTypes', code),
  }));
  const sensitivityOptions = catalogs.sensitivityLevels.map((code) => ({
    code,
    label: codeLabel(t, 'sensitivityLevels', code),
  }));

  return (
    <Dialog
      open
      busy={submitting}
      title={t('incidents:new.title')}
      description={t('incidents:new.hint')}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      {errors.form ? (
        <div className={styles.alertError} role="alert">
          {errors.form}
        </div>
      ) : null}

      <form className={styles.formGrid} onSubmit={handleSubmit} noValidate>
        <div className={styles.field}>
          <label htmlFor={nameId} className={styles.label}>
            {t('incidents:new.nameLabel')}
          </label>
          <input
            id={nameId}
            type="text"
            className={styles.input}
            value={values.name}
            maxLength={200}
            required
            aria-invalid={errors.name ? 'true' : undefined}
            onChange={(event) => {
              const nextName = event.target.value;
              setValues((prev) => ({ ...prev, name: nextName }));
            }}
          />
          {errors.name ? (
            <p className={styles.fieldError} role="alert">
              {errors.name}
            </p>
          ) : null}
        </div>

        <div className={styles.field}>
          <span className={styles.label}>{t('incidents:new.locationLabel')}</span>
          {renderMapPicker ? (
            <div className={styles.mapPickerFrame}>
              {renderMapPicker({ point: selectedPoint, onPick: handleMapPick })}
            </div>
          ) : null}
          {selectedPoint ? (
            <p className={styles.mono}>
              {t('incidents:new.selectedPoint', {
                coords: formatCoordinates(selectedPoint.lat, selectedPoint.lon),
              })}
            </p>
          ) : (
            <EmptyState>{t('incidents:new.pickOnMapHint')}</EmptyState>
          )}
          <div className={styles.fieldRow}>
            <div className={styles.field}>
              <label htmlFor={latId} className={styles.label}>
                {t('incidents:new.latLabel')}
              </label>
              <input
                id={latId}
                type="number"
                step="any"
                min={-90}
                max={90}
                className={styles.input}
                value={values.lat}
                aria-invalid={errors.location ? 'true' : undefined}
                onChange={(event) => {
                  const nextLat = event.target.value;
                  setValues((prev) => ({ ...prev, lat: nextLat }));
                }}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor={lonId} className={styles.label}>
                {t('incidents:new.lonLabel')}
              </label>
              <input
                id={lonId}
                type="number"
                step="any"
                min={-180}
                max={180}
                className={styles.input}
                value={values.lon}
                aria-invalid={errors.location ? 'true' : undefined}
                onChange={(event) => {
                  const nextLon = event.target.value;
                  setValues((prev) => ({ ...prev, lon: nextLon }));
                }}
              />
            </div>
          </div>
          {errors.location ? (
            <p className={styles.fieldError} role="alert">
              {errors.location}
            </p>
          ) : null}
        </div>

        <div className={styles.fieldRow}>
          <div className={styles.field}>
            <label htmlFor={typeId} className={styles.label}>
              {t('incidents:new.typeLabel')}
            </label>
            <select
              id={typeId}
              className={styles.select}
              value={values.type}
              onChange={(event) => {
                const nextType = event.target.value;
                setValues((prev) => ({ ...prev, type: nextType }));
              }}
            >
              {incidentTypeOptions.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor={sensitivityId} className={styles.label}>
              {t('incidents:new.sensitivityLabel')}
            </label>
            <select
              id={sensitivityId}
              className={styles.select}
              value={values.sensitivity}
              onChange={(event) => {
                const nextSensitivity = event.target.value;
                setValues((prev) => ({ ...prev, sensitivity: nextSensitivity }));
              }}
            >
              {sensitivityOptions.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={styles.actionsRow}>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={submitting}
            onClick={onCancel}
          >
            {t('incidents:new.cancel')}
          </button>
          <button
            type="submit"
            className={styles.primaryButton}
            aria-busy={submitting}
            disabled={submitting}
          >
            {submitting ? t('incidents:new.submitting') : t('incidents:new.submit')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
