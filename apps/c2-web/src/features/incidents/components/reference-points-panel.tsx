import type { ReferencePoint } from '@sar/contracts';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatCoordinates, formatDateTime } from '../../../shared/lib/format';
import { useHasCapability } from '../../auth';
import { describeCommandError, useCatalogs, useOperationsClient } from '../../commands';
import {
  selectIncident,
  selectReferencePointIds,
  selectReferencePoints,
  useIncidentSelector,
} from '../../incident-state';
import { ReferencePointEditForm } from './reference-point-edit-form';
import styles from './incidents.module.css';

export interface ReferencePointsPanelProps {
  /** Coordinates last picked from the map when pick mode is active (optional). */
  pickedLocation?: { lat: number; lon: number } | undefined;
  /** Whether the parent screen is currently listening for a map click to pick coordinates. */
  pickingOnMap?: boolean;
  /** Toggles map-click coordinate picking for the add form. */
  onTogglePickOnMap?: (() => void) | undefined;
  /** Clears any picked coordinates after the form closes or submits. */
  onClearPickedLocation?: (() => void) | undefined;
}

/**
 * Lists all reference points of the incident and provides keyboard forms to add, edit, and move
 * them (FR-206, FR-701, FR-709).
 */
export function ReferencePointsPanel({
  pickedLocation,
  pickingOnMap = false,
  onTogglePickOnMap,
  onClearPickedLocation,
}: ReferencePointsPanelProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const headingId = useId();
  const addTypeId = useId();
  const addLatId = useId();
  const addLonId = useId();
  const addSourceId = useId();
  const addConfidenceId = useId();

  const incident = useIncidentSelector(selectIncident);
  const referencePoints = useIncidentSelector(selectReferencePoints);
  const referencePointIds = useIncidentSelector(selectReferencePointIds);
  const operations = useOperationsClient();
  const catalogs = useCatalogs();
  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const hasRefPointsCap = useHasCapability('incidents.refpoints.manage', scopeMode);

  const [adding, setAdding] = useState(false);
  const [newType, setNewType] = useState('pls');
  const [newLatText, setNewLatText] = useState('');
  const [newLonText, setNewLonText] = useState('');
  const [newSource, setNewSource] = useState('');
  const [newConfidence, setNewConfidence] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  if (!incident) return null;

  const isClosed = incident.state === 'closed';
  const canManage = !isClosed && Boolean(operations) && hasRefPointsCap;

  const points: ReferencePoint[] = referencePointIds
    .map((id) => referencePoints[id])
    .filter((rp): rp is ReferencePoint => rp !== undefined);

  const typeOptions = catalogs.referencePointTypes.map((code) => ({
    code,
    label: codeLabel(t, 'referencePointTypes', code),
  }));
  const confidenceOptions = catalogs.referencePointConfidences.map((code) => ({
    code,
    label: codeLabel(t, 'referencePointConfidences', code),
  }));

  const effectiveLat = pickedLocation ? String(pickedLocation.lat) : newLatText;
  const effectiveLon = pickedLocation ? String(pickedLocation.lon) : newLonText;

  const openAddForm = () => {
    setErrorMessage(undefined);
    setEditingId(undefined);
    setNewType(catalogs.referencePointTypes[0] ?? 'pls');
    setNewLatText(String(incident.primaryReferencePoint.lat));
    setNewLonText(String(incident.primaryReferencePoint.lon));
    setNewSource('');
    setNewConfidence('');
    setAdding(true);
  };

  const closeAddForm = () => {
    setAdding(false);
    if (pickingOnMap) onTogglePickOnMap?.();
    onClearPickedLocation?.();
  };

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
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
      setErrorMessage(t('incidents:new.errors.locationRequired'));
      return;
    }
    setErrorMessage(undefined);
    setSubmitting(true);
    try {
      await operations.addReferencePoint(incident.incidentId, {
        type: newType,
        location: { lat, lon },
        ...(newSource.trim() ? { source: newSource.trim() } : {}),
        ...(newConfidence ? { confidence: newConfidence } : {}),
        requestId: crypto.randomUUID(),
      });
      closeAddForm();
    } catch (error: unknown) {
      setErrorMessage(describeCommandError(error, t, language).message);
    } finally {
      setSubmitting(false);
    }
  };

  const renderedPoints = points.map((point) => ({
    point,
    typeText: codeLabel(t, 'referencePointTypes', point.type),
    coordsText: formatCoordinates(point.location.lat, point.location.lon),
    timeText: point.time ? formatDateTime(point.time, language) : undefined,
    confidenceText: point.confidence
      ? codeLabel(t, 'referencePointConfidences', point.confidence)
      : undefined,
  }));

  const primaryFallbackCoords = formatCoordinates(
    incident.primaryReferencePoint.lat,
    incident.primaryReferencePoint.lon,
  );
  const primaryFallbackType = codeLabel(t, 'referencePointTypes', 'ipp');

  return (
    <section className={styles.panelCard} aria-labelledby={headingId}>
      <div className={styles.headerRow}>
        <h2 id={headingId} className={styles.panelHeading}>
          {t('incidents:referencePoints.title')}
        </h2>
        {canManage && !adding ? (
          <button type="button" className={styles.secondaryButton} onClick={openAddForm}>
            {t('incidents:referencePoints.addButton')}
          </button>
        ) : null}
      </div>

      {errorMessage ? (
        <div role="alert" className={styles.alertError}>
          {errorMessage}
        </div>
      ) : null}

      {adding ? (
        <form className={styles.formGrid} onSubmit={handleAdd} noValidate>
          <div className={styles.field}>
            <label htmlFor={addTypeId} className={styles.label}>
              {t('incidents:referencePoints.typeLabel')}
            </label>
            <select
              id={addTypeId}
              className={styles.select}
              value={newType}
              onChange={(event) => setNewType(event.target.value)}
            >
              {typeOptions.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          {onTogglePickOnMap ? (
            <div>
              <button
                type="button"
                className={styles.secondaryButton}
                aria-pressed={pickingOnMap}
                onClick={onTogglePickOnMap}
              >
                {pickingOnMap
                  ? t('incidents:referencePoints.pickingOnMap')
                  : t('incidents:referencePoints.pickOnMap')}
              </button>
            </div>
          ) : null}
          <div className={styles.fieldRow}>
            <div className={styles.field}>
              <label htmlFor={addLatId} className={styles.label}>
                {t('incidents:new.latLabel')}
              </label>
              <input
                id={addLatId}
                className={styles.input}
                type="number"
                step="any"
                value={effectiveLat}
                onChange={(event) => {
                  onClearPickedLocation?.();
                  setNewLatText(event.target.value);
                }}
                required
              />
            </div>
            <div className={styles.field}>
              <label htmlFor={addLonId} className={styles.label}>
                {t('incidents:new.lonLabel')}
              </label>
              <input
                id={addLonId}
                className={styles.input}
                type="number"
                step="any"
                value={effectiveLon}
                onChange={(event) => {
                  onClearPickedLocation?.();
                  setNewLonText(event.target.value);
                }}
                required
              />
            </div>
          </div>
          <div className={styles.field}>
            <label htmlFor={addSourceId} className={styles.label}>
              {t('incidents:referencePoints.sourceLabel')}
            </label>
            <input
              id={addSourceId}
              className={styles.input}
              type="text"
              maxLength={200}
              value={newSource}
              onChange={(event) => setNewSource(event.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor={addConfidenceId} className={styles.label}>
              {t('incidents:referencePoints.confidenceLabel')}
            </label>
            <select
              id={addConfidenceId}
              className={styles.select}
              value={newConfidence}
              onChange={(event) => setNewConfidence(event.target.value)}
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
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={closeAddForm}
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
              {submitting ? t('incidents:details.saving') : t('incidents:referencePoints.submit')}
            </button>
          </div>
        </form>
      ) : null}

      <ul className={styles.panelList}>
        {renderedPoints.length > 0 ? (
          renderedPoints.map(({ point, typeText, coordsText, timeText, confidenceText }) => (
            <li key={point.referencePointId} className={styles.panelListItem}>
              <div className={styles.headerRow}>
                <span>
                  <strong>{typeText}</strong>
                  {point.isPrimary ? (
                    <span className={styles.badgeSubStatus}>
                      {t('incidents:referencePoints.primaryBadge')}
                    </span>
                  ) : null}
                </span>
                {canManage && editingId !== point.referencePointId ? (
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => {
                      setErrorMessage(undefined);
                      setEditingId(point.referencePointId);
                    }}
                  >
                    {t('incidents:referencePoints.editButton')}
                  </button>
                ) : null}
              </div>
              <p className={styles.mono}>{coordsText}</p>
              {point.source ? (
                <p className={styles.muted}>
                  <bdi>{point.source}</bdi>
                </p>
              ) : null}
              {confidenceText || timeText ? (
                <p className={styles.muted}>
                  {[confidenceText, timeText].filter(Boolean).join(' · ')}
                </p>
              ) : null}
              {editingId === point.referencePointId ? (
                <ReferencePointEditForm
                  point={point}
                  onDone={() => setEditingId(undefined)}
                  onError={(msg) => setErrorMessage(msg)}
                />
              ) : null}
            </li>
          ))
        ) : (
          <li className={styles.panelListItem}>
            <strong>{primaryFallbackType}</strong>
            <span className={styles.badgeSubStatus}>
              {t('incidents:referencePoints.primaryBadge')}
            </span>
            <p className={styles.mono}>{primaryFallbackCoords}</p>
          </li>
        )}
      </ul>
    </section>
  );
}
