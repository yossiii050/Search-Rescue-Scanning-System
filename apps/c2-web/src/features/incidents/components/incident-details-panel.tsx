import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatMetres } from '../../../shared/lib/format';
import { useHasCapability } from '../../auth';
import { describeCommandError, useCatalogs, useOperationsClient } from '../../commands';
import { selectIncident, useIncidentResync, useIncidentSelector } from '../../incident-state';
import styles from './incidents.module.css';

/**
 * Incident details and circular search-area radius editor (FR-203, FR-207, FR-701, FR-709).
 * All map-draggable changes have full keyboard equivalents here; 409 conflicts display
 * "changed by X at T" and trigger an operations resync.
 */
export function IncidentDetailsPanel() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const headingId = useId();
  const nameId = useId();
  const typeId = useId();
  const sensitivityId = useId();
  const radiusId = useId();

  const incident = useIncidentSelector(selectIncident);
  const resync = useIncidentResync();
  const operations = useOperationsClient();
  const catalogs = useCatalogs();
  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const hasEditCap = useHasCapability('incidents.edit', scopeMode);
  const hasAreaCap = useHasCapability('incidents.searcharea.edit', scopeMode);

  const [editingDetails, setEditingDetails] = useState(false);
  const [name, setName] = useState('');
  const [incidentType, setIncidentType] = useState('');
  const [sensitivity, setSensitivity] = useState('');
  const [savingDetails, setSavingDetails] = useState(false);

  const [editingArea, setEditingArea] = useState(false);
  const [radiusText, setRadiusText] = useState('');
  const [savingArea, setSavingArea] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  if (!incident) return null;

  const isClosed = incident.state === 'closed';
  const canEditDetails = !isClosed && Boolean(operations) && hasEditCap;
  const canEditSearchArea = !isClosed && Boolean(operations) && hasAreaCap;

  const typeLabelText = incident.type
    ? codeLabel(t, 'incidentTypes', incident.type)
    : t('incidents:details.none');
  const sensitivityLabelText = incident.sensitivity
    ? codeLabel(t, 'sensitivityLevels', incident.sensitivity)
    : t('incidents:details.none');
  const currentRadiusM =
    incident.searchAreaShape?.type === 'circle' ? incident.searchAreaShape.radiusM : undefined;
  const radiusLabelText =
    currentRadiusM !== undefined
      ? formatMetres(currentRadiusM, language)
      : t('incidents:details.none');

  const incidentTypeOptions = catalogs.incidentTypes.map((code) => ({
    code,
    label: codeLabel(t, 'incidentTypes', code),
  }));
  const sensitivityOptions = catalogs.sensitivityLevels.map((code) => ({
    code,
    label: codeLabel(t, 'sensitivityLevels', code),
  }));

  const startEditingDetails = () => {
    setErrorMessage(undefined);
    setName(incident.name);
    setIncidentType(incident.type ?? '');
    setSensitivity(incident.sensitivity ?? '');
    setEditingDetails(true);
  };

  const handleSaveDetails = async (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setErrorMessage(t('incidents:new.errors.nameRequired'));
      return;
    }
    if (trimmed.length > 200) {
      setErrorMessage(t('incidents:new.errors.nameTooLong'));
      return;
    }
    setErrorMessage(undefined);
    setSavingDetails(true);
    try {
      await operations.editIncident(incident.incidentId, {
        name: trimmed,
        ...(incidentType ? { type: incidentType } : {}),
        ...(sensitivity ? { sensitivity } : {}),
        expectedVersion: incident.version,
      });
      setEditingDetails(false);
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      setErrorMessage(info.message);
      if (info.isConflict) {
        setEditingDetails(false);
        resync('operations');
      }
    } finally {
      setSavingDetails(false);
    }
  };

  const startEditingArea = () => {
    setErrorMessage(undefined);
    setRadiusText(String(currentRadiusM ?? catalogs.searchArea.defaultRadiusM));
    setEditingArea(true);
  };

  const handleSaveArea = async (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
    const parsedRadius = Number(radiusText);
    const { minRadiusM, maxRadiusM } = catalogs.searchArea;
    if (!Number.isFinite(parsedRadius) || parsedRadius < minRadiusM || parsedRadius > maxRadiusM) {
      setErrorMessage(
        t('incidents:details.radiusOutOfRange', {
          min: formatMetres(minRadiusM, language),
          max: formatMetres(maxRadiusM, language),
        }),
      );
      return;
    }
    setErrorMessage(undefined);
    setSavingArea(true);
    try {
      await operations.changeSearchArea(incident.incidentId, {
        shape: { type: 'circle', radiusM: Math.round(parsedRadius) },
        expectedVersion: incident.version,
      });
      setEditingArea(false);
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      setErrorMessage(info.message);
      if (info.isConflict) {
        setEditingArea(false);
        resync('operations');
      }
    } finally {
      setSavingArea(false);
    }
  };

  return (
    <section className={styles.panelCard} aria-labelledby={headingId}>
      <div className={styles.headerRow}>
        <h2 id={headingId} className={styles.panelHeading}>
          {t('incidents:details.title')}
        </h2>
        <div className={styles.inlineActions}>
          {canEditDetails && !editingDetails ? (
            <button type="button" className={styles.secondaryButton} onClick={startEditingDetails}>
              {t('incidents:details.editButton')}
            </button>
          ) : null}
          {canEditSearchArea && !editingArea ? (
            <button type="button" className={styles.secondaryButton} onClick={startEditingArea}>
              {t('incidents:details.editAreaButton')}
            </button>
          ) : null}
        </div>
      </div>

      {errorMessage ? (
        <div role="alert" className={styles.alertError}>
          {errorMessage}
        </div>
      ) : null}

      <dl className={styles.metaList}>
        <div className={styles.metaRow}>
          <dt>{t('incidents:details.nameLabel')}</dt>
          <dd>
            <bdi>{incident.name}</bdi>
          </dd>
        </div>
        <div className={styles.metaRow}>
          <dt>{t('incidents:details.typeLabel')}</dt>
          <dd>{typeLabelText}</dd>
        </div>
        <div className={styles.metaRow}>
          <dt>{t('incidents:details.sensitivityLabel')}</dt>
          <dd>{sensitivityLabelText}</dd>
        </div>
        <div className={styles.metaRow}>
          <dt>{t('incidents:details.radiusLabel')}</dt>
          <dd>{radiusLabelText}</dd>
        </div>
      </dl>

      {editingDetails ? (
        <form className={styles.formGrid} onSubmit={handleSaveDetails} noValidate>
          <div className={styles.field}>
            <label htmlFor={nameId} className={styles.label}>
              {t('incidents:details.nameLabel')}
            </label>
            <input
              id={nameId}
              className={styles.input}
              type="text"
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </div>
          <div className={styles.field}>
            <label htmlFor={typeId} className={styles.label}>
              {t('incidents:details.typeLabel')}
            </label>
            <select
              id={typeId}
              className={styles.select}
              value={incidentType}
              onChange={(event) => setIncidentType(event.target.value)}
            >
              <option value="">{t('incidents:details.none')}</option>
              {incidentTypeOptions.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor={sensitivityId} className={styles.label}>
              {t('incidents:details.sensitivityLabel')}
            </label>
            <select
              id={sensitivityId}
              className={styles.select}
              value={sensitivity}
              onChange={(event) => setSensitivity(event.target.value)}
            >
              <option value="">{t('incidents:details.none')}</option>
              {sensitivityOptions.map((option) => (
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
              onClick={() => setEditingDetails(false)}
              disabled={savingDetails}
            >
              {t('incidents:details.cancel')}
            </button>
            <button
              type="submit"
              className={styles.primaryButton}
              aria-busy={savingDetails}
              disabled={savingDetails}
            >
              {savingDetails ? t('incidents:details.saving') : t('incidents:details.save')}
            </button>
          </div>
        </form>
      ) : null}

      {editingArea ? (
        <form className={styles.formGrid} onSubmit={handleSaveArea} noValidate>
          <div className={styles.field}>
            <label htmlFor={radiusId} className={styles.label}>
              {t('incidents:details.radiusInputLabel')}
            </label>
            <input
              id={radiusId}
              className={styles.input}
              type="number"
              min={catalogs.searchArea.minRadiusM}
              max={catalogs.searchArea.maxRadiusM}
              step={50}
              value={radiusText}
              onChange={(event) => setRadiusText(event.target.value)}
              required
            />
          </div>
          <div className={styles.actionsRow}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setEditingArea(false)}
              disabled={savingArea}
            >
              {t('incidents:details.cancel')}
            </button>
            <button
              type="submit"
              className={styles.primaryButton}
              aria-busy={savingArea}
              disabled={savingArea}
            >
              {savingArea ? t('incidents:details.saving') : t('incidents:details.saveArea')}
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
