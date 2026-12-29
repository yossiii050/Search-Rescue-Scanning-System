import type { Subject } from '@sar/contracts';
import { useId, useState, type ChangeEvent, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { describeCommandError, useOperationsClient } from '../../commands';
import { useIncidentResync } from '../../incident-state';
import styles from './subjects-panel.module.css';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const ALLOWED_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface SubjectFormProps {
  incidentId: string;
  /** When provided, edits the existing subject; otherwise creates a new subject. */
  subject?: Subject | undefined;
  onDone: () => void;
}

/**
 * Form for creating or editing non-sensitive subject fields and managing the subject photo
 * (FR-208, FR-209, ADR-0022). Always shows the fictional-data notice (FR-208 AC 4).
 */
export function SubjectForm({ incidentId, subject, onDone }: SubjectFormProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const displayLabelId = useId();
  const firstNameId = useId();
  const lastNameId = useId();
  const ageId = useId();
  const descriptionId = useId();
  const clothingId = useId();
  const equipmentId = useId();
  const circumstancesId = useId();
  const photoInputId = useId();

  const operations = useOperationsClient();
  const resync = useIncidentResync();

  const [displayLabel, setDisplayLabel] = useState(subject?.displayLabel ?? '');
  const [firstName, setFirstName] = useState(subject?.firstName ?? '');
  const [lastName, setLastName] = useState(subject?.lastName ?? '');
  const [ageText, setAgeText] = useState(subject?.age !== undefined ? String(subject.age) : '');
  const [description, setDescription] = useState(subject?.description ?? '');
  const [clothing, setClothing] = useState(subject?.clothing ?? '');
  const [equipment, setEquipment] = useState(subject?.equipment ?? '');
  const [circumstances, setCircumstances] = useState(subject?.circumstances ?? '');
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!operations) return;
    const trimmedLabel = displayLabel.trim();
    if (!trimmedLabel) {
      setErrorMessage(t('panels:subjects.errors.displayLabelRequired'));
      return;
    }
    const parsedAge = ageText.trim() === '' ? undefined : Number(ageText);
    if (
      parsedAge !== undefined &&
      (!Number.isInteger(parsedAge) || parsedAge < 0 || parsedAge > 130)
    ) {
      setErrorMessage(t('panels:subjects.errors.ageInvalid'));
      return;
    }

    setErrorMessage(undefined);
    setSaving(true);
    try {
      if (subject) {
        await operations.editSubject(subject.subjectId, {
          displayLabel: trimmedLabel,
          firstName: firstName.trim() || null,
          lastName: lastName.trim() || null,
          age: parsedAge ?? null,
          description: description.trim() || null,
          clothing: clothing.trim() || null,
          equipment: equipment.trim() || null,
          circumstances: circumstances.trim() || null,
          expectedVersion: subject.version,
        });
      } else {
        await operations.addSubject(incidentId, {
          displayLabel: trimmedLabel,
          ...(firstName.trim() ? { firstName: firstName.trim() } : {}),
          ...(lastName.trim() ? { lastName: lastName.trim() } : {}),
          ...(parsedAge !== undefined ? { age: parsedAge } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(clothing.trim() ? { clothing: clothing.trim() } : {}),
          ...(equipment.trim() ? { equipment: equipment.trim() } : {}),
          ...(circumstances.trim() ? { circumstances: circumstances.trim() } : {}),
          requestId: crypto.randomUUID(),
        });
      }
      onDone();
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      setErrorMessage(info.message);
      if (info.isConflict) {
        resync('operations');
      }
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !subject || !operations) return;
    if (!ALLOWED_PHOTO_TYPES.has(file.type)) {
      setErrorMessage(t('panels:subjects.errors.photoType'));
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setErrorMessage(t('panels:subjects.errors.photoTooLarge'));
      return;
    }
    setErrorMessage(undefined);
    setPhotoBusy(true);
    try {
      await operations.putSubjectPhoto(subject.subjectId, file, file.type);
    } catch (error: unknown) {
      setErrorMessage(describeCommandError(error, t, language).message);
    } finally {
      setPhotoBusy(false);
    }
  };

  const handlePhotoDelete = async () => {
    if (!subject || !operations) return;
    setErrorMessage(undefined);
    setPhotoBusy(true);
    try {
      await operations.deleteSubjectPhoto(subject.subjectId);
    } catch (error: unknown) {
      setErrorMessage(describeCommandError(error, t, language).message);
    } finally {
      setPhotoBusy(false);
    }
  };

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate>
      <p className={styles.notice} role="note">
        {t('panels:subjects.fictionalDataNotice')}
      </p>

      {errorMessage ? (
        <div role="alert" className={styles.alertError}>
          {errorMessage}
        </div>
      ) : null}

      <div className={styles.field}>
        <label htmlFor={displayLabelId} className={styles.label}>
          {t('panels:subjects.fields.displayLabel')}
        </label>
        <input
          id={displayLabelId}
          className={styles.input}
          type="text"
          maxLength={200}
          placeholder={t('panels:subjects.fields.displayLabelPlaceholder')}
          value={displayLabel}
          onChange={(event) => setDisplayLabel(event.target.value)}
          required
        />
      </div>

      <div className={styles.field}>
        <label htmlFor={firstNameId} className={styles.label}>
          {t('panels:subjects.fields.firstName')}
        </label>
        <input
          id={firstNameId}
          className={styles.input}
          type="text"
          maxLength={100}
          value={firstName}
          onChange={(event) => setFirstName(event.target.value)}
        />
      </div>

      <div className={styles.field}>
        <label htmlFor={lastNameId} className={styles.label}>
          {t('panels:subjects.fields.lastName')}
        </label>
        <input
          id={lastNameId}
          className={styles.input}
          type="text"
          maxLength={100}
          value={lastName}
          onChange={(event) => setLastName(event.target.value)}
        />
      </div>

      <div className={styles.field}>
        <label htmlFor={ageId} className={styles.label}>
          {t('panels:subjects.fields.age')}
        </label>
        <input
          id={ageId}
          className={styles.input}
          type="number"
          min={0}
          max={130}
          value={ageText}
          onChange={(event) => setAgeText(event.target.value)}
        />
      </div>

      <div className={styles.field}>
        <label htmlFor={descriptionId} className={styles.label}>
          {t('panels:subjects.fields.description')}
        </label>
        <textarea
          id={descriptionId}
          className={styles.textarea}
          rows={2}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>

      <div className={styles.field}>
        <label htmlFor={clothingId} className={styles.label}>
          {t('panels:subjects.fields.clothing')}
        </label>
        <input
          id={clothingId}
          className={styles.input}
          type="text"
          value={clothing}
          onChange={(event) => setClothing(event.target.value)}
        />
      </div>

      <div className={styles.field}>
        <label htmlFor={equipmentId} className={styles.label}>
          {t('panels:subjects.fields.equipment')}
        </label>
        <input
          id={equipmentId}
          className={styles.input}
          type="text"
          value={equipment}
          onChange={(event) => setEquipment(event.target.value)}
        />
      </div>

      <div className={styles.field}>
        <label htmlFor={circumstancesId} className={styles.label}>
          {t('panels:subjects.fields.circumstances')}
        </label>
        <textarea
          id={circumstancesId}
          className={styles.textarea}
          rows={2}
          value={circumstances}
          onChange={(event) => setCircumstances(event.target.value)}
        />
      </div>

      {subject ? (
        <div className={styles.field}>
          <label htmlFor={photoInputId} className={styles.label}>
            {t('panels:subjects.fields.photo')}
          </label>
          <input
            id={photoInputId}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handlePhotoChange}
            disabled={photoBusy}
          />
          {subject.hasPhoto ? (
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={handlePhotoDelete}
              disabled={photoBusy}
              aria-busy={photoBusy}
            >
              {t('panels:subjects.removePhoto')}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className={styles.actionsRow}>
        <button
          type="button"
          className={styles.secondaryButton}
          onClick={onDone}
          disabled={saving || photoBusy}
        >
          {t('panels:subjects.cancel')}
        </button>
        <button
          type="submit"
          className={styles.primaryButton}
          aria-busy={saving}
          disabled={saving || photoBusy}
        >
          {saving ? t('panels:subjects.saving') : t('panels:subjects.save')}
        </button>
      </div>
    </form>
  );
}
