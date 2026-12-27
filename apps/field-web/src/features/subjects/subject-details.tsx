import { useTranslation } from 'react-i18next';
import type { SubjectCard } from '../../core';
import { Card } from '../../ui';
import { SubjectPhoto } from './subject-photo';
import styles from './subjects.module.css';

/** The text fields of a subject, in reading order; the server leaves out those above the caller's tier (FR-1001). */
const DETAILS = ['description', 'clothing', 'equipment', 'circumstances'] as const;

type RowKey = 'name' | 'age' | (typeof DETAILS)[number];

export function SubjectDetails({ subject }: { readonly subject: SubjectCard }) {
  const { t } = useTranslation();
  const name = [subject.firstName, subject.lastName].filter(Boolean).join(' ');
  const rows = [
    ['name', name],
    ['age', subject.age],
    ...DETAILS.map((field) => [field, subject[field]] as const),
  ].filter((row) => row[1] !== undefined && row[1] !== '') as [RowKey, string | number][];
  return (
    <Card>
      <article className={styles.subject} aria-label={subject.displayLabel}>
        <h2 className={styles.name} dir="auto">
          {subject.displayLabel}
        </h2>
        {subject.photo ? (
          <SubjectPhoto
            photo={subject.photo}
            alt={t('field-ui:subjects.photoOf', { name: subject.displayLabel })}
          />
        ) : null}
        <dl className={styles.details}>
          {rows.map(([field, value]) => (
            <div key={field}>
              <dt>{t(`field-ui:subjects.${field}`)}</dt>
              <dd dir="auto">{value}</dd>
            </div>
          ))}
        </dl>
      </article>
    </Card>
  );
}
