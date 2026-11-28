import type { Subject } from '@sar/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOperationsClient } from '../../commands';
import styles from './subjects-panel.module.css';

export interface SubjectPhotoProps {
  subject: Subject;
}

/**
 * Displays a subject's photo via `GET /v1/subjects/{id}/photo` using a short-lived object URL,
 * revoking it on cleanup. Shows an accessible placeholder when no photo is present.
 */
export function SubjectPhoto({ subject }: SubjectPhotoProps) {
  const { t } = useTranslation();
  const operations = useOperationsClient();
  const key = subject.hasPhoto ? `${subject.subjectId}:${subject.photoVersion ?? 0}` : undefined;
  const [loaded, setLoaded] = useState<{ key: string; url: string } | undefined>(undefined);

  useEffect(() => {
    if (!key || !operations || typeof operations.getSubjectPhoto !== 'function') return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    operations
      .getSubjectPhoto(subject.subjectId, { signal: controller.signal })
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setLoaded({ key, url: objectUrl });
      })
      .catch(() => {
        // Photo load failure falls back cleanly to the placeholder.
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [key, operations, subject.subjectId]);

  const photoUrl = key && loaded?.key === key ? loaded.url : undefined;
  if (photoUrl) {
    return (
      <img
        src={photoUrl}
        alt={t('panels:subjects.photoAlt', { name: subject.displayLabel })}
        className={styles.photoThumb}
      />
    );
  }
  return (
    <span className={styles.photoPlaceholder} aria-hidden="true">
      {t('panels:subjects.noPhoto')}
    </span>
  );
}
