import { ApiError } from '@sar/api-client';
import type { Contact, PutSensitiveRequest } from '@sar/contracts';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useHasCapability } from '../../auth';
import { describeCommandError, useCommandsClock, useSubjectVaultClient } from '../../commands';
import styles from './subjects-panel.module.css';
import { EmptyState } from '../../../shared/ui';

const MAX_CONTACTS = 10;
const RETRY_DELAY_MS = 250;

export interface SubjectSensitiveSectionProps {
  subjectId: string;
  incidentMode: string;
  isClosed: boolean;
  onClose: () => void;
}

interface EditableContact {
  name: string;
  relation: string;
  phone: string;
  notes: string;
}

function toEditable(contact: Contact): EditableContact {
  return {
    name: contact.name,
    relation: contact.relation ?? '',
    phone: contact.phone ?? '',
    notes: contact.notes ?? '',
  };
}

/**
 * Sensitive subject details loaded directly from `subject-vault` on demand (FR-1006, ADR-0022).
 *
 * All sensitive values live exclusively in local component state and are never written to any
 * shared store; unmounting this component discards them immediately (S5-16 AC 3).
 * Never mount this component unless the caller holds `subjects.sensitive.view` (S5-16 AC 2).
 */
export function SubjectSensitiveSection({
  subjectId,
  incidentMode,
  isClosed,
  onClose,
}: SubjectSensitiveSectionProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const bgId = useId();
  const subjectVault = useSubjectVaultClient();
  const clock = useCommandsClock();
  const scopeMode =
    incidentMode === 'exercise' ? 'exercise' : incidentMode === 'real' ? 'real' : undefined;
  const hasEditSensitiveCap = useHasCapability('subjects.sensitive.edit', scopeMode);
  const canEditSensitive = !isClosed && hasEditSensitiveCap;

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [background, setBackground] = useState('');
  const [contacts, setContacts] = useState<EditableContact[]>([]);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!subjectVault) return;
    const controller = new AbortController();
    subjectVault
      .getSensitiveFields(subjectId, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setBackground(data.sensitiveBackground ?? '');
        setContacts(data.contacts.map(toEditable));
        setVersion(data.version);
        setErrorMessage(undefined);
        setStatus('ready');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setErrorMessage(describeCommandError(error, t, language).message);
        setStatus('error');
      });
    return () => {
      controller.abort();
    };
  }, [subjectId, subjectVault, t, language]);

  const reloadSensitive = async () => {
    if (!subjectVault) return;
    try {
      const data = await subjectVault.getSensitiveFields(subjectId);
      setBackground(data.sensitiveBackground ?? '');
      setContacts(data.contacts.map(toEditable));
      setVersion(data.version);
      setStatus('ready');
    } catch (error: unknown) {
      setErrorMessage(describeCommandError(error, t, language).message);
    }
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!subjectVault) return;
    const cleanedContacts: Contact[] = contacts
      .filter((c) => c.name.trim().length > 0)
      .slice(0, MAX_CONTACTS)
      .map((c) => ({
        name: c.name.trim(),
        ...(c.relation.trim() ? { relation: c.relation.trim() } : {}),
        ...(c.phone.trim() ? { phone: c.phone.trim() } : {}),
        ...(c.notes.trim() ? { notes: c.notes.trim() } : {}),
      }));

    const payload: PutSensitiveRequest = {
      ...(background.trim() ? { sensitiveBackground: background.trim() } : {}),
      contacts: cleanedContacts as PutSensitiveRequest['contacts'],
      expectedVersion: version,
    };

    setErrorMessage(undefined);
    setSaving(true);
    try {
      let result;
      try {
        result = await subjectVault.putSensitiveFields(subjectId, payload);
      } catch (firstError: unknown) {
        // ADR-0022 rule 5 / Sprint 5 §9: retry once on 404 subject.not-found right after creation.
        if (
          firstError instanceof ApiError &&
          firstError.status === 404 &&
          firstError.reasonCode === 'subject.not-found'
        ) {
          await new Promise<void>((resolve) => {
            clock.setTimeout(resolve, RETRY_DELAY_MS);
          });
          result = await subjectVault.putSensitiveFields(subjectId, payload);
        } else {
          throw firstError;
        }
      }
      setVersion(result.version);
      setEditing(false);
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      setErrorMessage(info.message);
      if (info.isConflict) {
        setEditing(false);
        void reloadSensitive();
      }
    } finally {
      setSaving(false);
    }
  };

  const updateContact = (index: number, patch: Partial<EditableContact>) => {
    setContacts((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  };

  const removeContact = (index: number) => {
    setContacts((prev) => prev.filter((_, idx) => idx !== index));
  };

  const addContact = () => {
    if (contacts.length >= MAX_CONTACTS) return;
    setContacts((prev) => [...prev, { name: '', relation: '', phone: '', notes: '' }]);
  };

  return (
    <div className={styles.sensitiveBox} data-sensitive-section={subjectId}>
      <div className={styles.headerRow}>
        <strong>{t('panels:subjects.sensitive.title')}</strong>
        <div className={styles.actionsRow}>
          {canEditSensitive && status === 'ready' && !editing ? (
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setEditing(true)}
            >
              {t('panels:subjects.sensitive.editButton')}
            </button>
          ) : null}
          <button type="button" className={styles.secondaryButton} onClick={onClose}>
            {t('panels:subjects.sensitive.hideButton')}
          </button>
        </div>
      </div>

      {status === 'loading' ? (
        <p className={styles.muted} role="status">
          {t('panels:subjects.sensitive.loading')}
        </p>
      ) : null}

      {errorMessage ? (
        <div role="alert" className={styles.alertError}>
          {errorMessage}
        </div>
      ) : null}

      {status === 'ready' && !editing ? (
        <>
          <div>
            <span className={styles.label}>{t('panels:subjects.sensitive.backgroundLabel')}</span>
            <p className={styles.muted}>
              {background ? <bdi>{background}</bdi> : t('panels:subjects.sensitive.none')}
            </p>
          </div>
          <div>
            <span className={styles.label}>{t('panels:subjects.sensitive.contactsLabel')}</span>
            {contacts.length === 0 ? (
              <EmptyState>{t('panels:subjects.sensitive.noContacts')}</EmptyState>
            ) : (
              <ul className={styles.list}>
                {contacts.map((contact, idx) => (
                  <li key={idx} className={styles.contactCard}>
                    <strong>
                      <bdi>{contact.name}</bdi>
                    </strong>
                    {contact.relation ? (
                      <span className={styles.muted}>
                        <bdi>{contact.relation}</bdi>
                      </span>
                    ) : null}
                    {contact.phone ? (
                      <span className={styles.muted}>
                        <bdi>{contact.phone}</bdi>
                      </span>
                    ) : null}
                    {contact.notes ? (
                      <span className={styles.muted}>
                        <bdi>{contact.notes}</bdi>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}

      {status === 'ready' && editing ? (
        <form className={styles.form} onSubmit={handleSave} noValidate>
          <div className={styles.field}>
            <label htmlFor={bgId} className={styles.label}>
              {t('panels:subjects.sensitive.backgroundLabel')}
            </label>
            <textarea
              id={bgId}
              className={styles.textarea}
              rows={3}
              value={background}
              onChange={(event) => setBackground(event.target.value)}
            />
          </div>

          <div className={styles.headerRow}>
            <span className={styles.label}>{t('panels:subjects.sensitive.contactsLabel')}</span>
            {contacts.length < MAX_CONTACTS ? (
              <button type="button" className={styles.secondaryButton} onClick={addContact}>
                {t('panels:subjects.sensitive.addContact')}
              </button>
            ) : null}
          </div>

          {contacts.map((contact, idx) => (
            <div key={idx} className={styles.contactCard}>
              <input
                className={styles.input}
                type="text"
                aria-label={t('panels:subjects.sensitive.contactName')}
                placeholder={t('panels:subjects.sensitive.contactName')}
                value={contact.name}
                onChange={(event) => updateContact(idx, { name: event.target.value })}
              />
              <input
                className={styles.input}
                type="text"
                aria-label={t('panels:subjects.sensitive.contactRelation')}
                placeholder={t('panels:subjects.sensitive.contactRelation')}
                value={contact.relation}
                onChange={(event) => updateContact(idx, { relation: event.target.value })}
              />
              <input
                className={styles.input}
                type="tel"
                aria-label={t('panels:subjects.sensitive.contactPhone')}
                placeholder={t('panels:subjects.sensitive.contactPhone')}
                value={contact.phone}
                onChange={(event) => updateContact(idx, { phone: event.target.value })}
              />
              <input
                className={styles.input}
                type="text"
                aria-label={t('panels:subjects.sensitive.contactNotes')}
                placeholder={t('panels:subjects.sensitive.contactNotes')}
                value={contact.notes}
                onChange={(event) => updateContact(idx, { notes: event.target.value })}
              />
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => removeContact(idx)}
              >
                {t('panels:subjects.sensitive.removeContact')}
              </button>
            </div>
          ))}

          <div className={styles.actionsRow}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              {t('panels:subjects.cancel')}
            </button>
            <button
              type="submit"
              className={styles.primaryButton}
              aria-busy={saving}
              disabled={saving}
            >
              {saving ? t('panels:subjects.saving') : t('panels:subjects.save')}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
