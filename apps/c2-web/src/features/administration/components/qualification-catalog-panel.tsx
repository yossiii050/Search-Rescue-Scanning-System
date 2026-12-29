import type { QualificationTag } from '@sar/contracts';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { describeApiError } from '../model/constants';
import { useIdentityClient } from './administration-context';
import styles from './administration.module.css';

export interface QualificationCatalogPanelProps {
  catalog: readonly QualificationTag[];
  onCatalogUpdated: (tags: QualificationTag[]) => void;
}

/**
 * Qualification catalog management panel (S4-15, FR-109 AC 2):
 * Lists tags with their sensitive flag and adds new tags without requiring a reload.
 */
export function QualificationCatalogPanel({
  catalog,
  onCatalogUpdated,
}: QualificationCatalogPanelProps) {
  const { t } = useTranslation();
  const client = useIdentityClient();

  const [code, setCode] = useState('');
  const [sensitive, setSensitive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = code.trim();
    if (!client || trimmed === '') return;
    setBusy(true);
    setNotice(null);
    setErrorMessage(null);
    void client
      .addQualificationTag({ code: trimmed, sensitive })
      .then((updated) => {
        onCatalogUpdated(updated.tags);
        setCode('');
        setSensitive(false);
        setNotice(t('administration:catalog.addedNotice'));
      })
      .catch((error: unknown) => {
        setErrorMessage(describeApiError(error, t).message);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const entries = catalog.map((tag) => ({
    ...tag,
    label: codeLabel(t, 'qualificationCodes', tag.code),
  }));

  return (
    <section className={styles.panel} aria-labelledby="qual-catalog-heading">
      <h2 id="qual-catalog-heading" className={styles.sectionTitle}>
        {t('administration:catalog.title')}
      </h2>

      {errorMessage ? (
        <div className={styles.alertError} role="alert">
          {errorMessage}
        </div>
      ) : null}

      {notice ? (
        <div className={styles.alertSuccess} role="status">
          {notice}
        </div>
      ) : null}

      <form className={styles.searchBar} onSubmit={handleSubmit}>
        <label htmlFor="catalog-tag-code" className={styles.muted}>
          {t('administration:catalog.codeLabel')}
        </label>
        <input
          id="catalog-tag-code"
          type="text"
          className={styles.input}
          value={code}
          placeholder={t('administration:catalog.codePlaceholder')}
          disabled={busy}
          onChange={(e) => setCode(e.target.value)}
        />
        <label className={styles.checkboxLabel}>
          <input
            type="checkbox"
            checked={sensitive}
            disabled={busy}
            onChange={(e) => setSensitive(e.target.checked)}
          />
          <span>{t('administration:catalog.sensitiveLabel')}</span>
        </label>
        <button
          type="submit"
          className={styles.primaryButton}
          aria-busy={busy}
          disabled={busy || code.trim() === ''}
        >
          {t('administration:catalog.addButton')}
        </button>
      </form>

      <div className={styles.section}>
        {entries.length === 0 ? (
          <p className={styles.muted}>{t('administration:catalog.empty')}</p>
        ) : (
          <ul className={styles.list}>
            {entries.map((tag) => (
              <li key={tag.code} className={styles.catalogRow}>
                <span>
                  <strong>{tag.label}</strong>{' '}
                  <span className={styles.muted} dir="ltr">
                    ({tag.code})
                  </span>
                </span>
                {tag.sensitive ? (
                  <span className={styles.badgeSensitive}>
                    {t('administration:detail.sensitiveBadge')}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
