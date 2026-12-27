import { useTranslation } from 'react-i18next';
import type { SubjectCard } from '../../core';
import { Card } from '../../ui';
import { SubjectPhoto } from './subject-photo';
import styles from './subjects.module.css';

/** The text fields of a subject, in reading order; the server leaves out those above the caller's tier (FR-1001). */
const DETAILS = ['description', 'clothing', 'equipment', 'circumstances'] as const;

export function SubjectDetails({ subject }: { readonly subject: SubjectCard }) {
  const { t } = useTranslation();
  const name = [subject.firstName, subject.lastName].filter(Boolean).join(' ');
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
          {name ? (
            <>
              <dt>{t('field-ui:subjects.name')}</dt>
              <dd dir="auto">{name}</dd>
            </>
          ) : null}
          {subject.age !== undefined ? (
            <>
              <dt>{t('field-ui:subjects.age')}</dt>
              <dd>{subject.age}</dd>
            </>
          ) : null}
          {DETAILS.map((field) =>
            subject[field] ? (
              <div key={field} className={styles.detail}>
                <dt>{t(`field-ui:subjects.${field}`)}</dt>
                <dd dir="auto">{subject[field]}</dd>
              </div>
            ) : null,
          )}
        </dl>
      </article>
    </Card>
  );
}
