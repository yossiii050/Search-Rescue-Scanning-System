import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import type { SubjectsView } from '../../core';
import { useCore, useParticipation, useSession } from '../../core/react';
import { Button } from '../../ui';
import { SosStrip } from '../critical-actions';
import { flowPath } from '../onboarding';
import { SubjectDetails } from './subject-details';
import styles from './subjects.module.css';

const REFRESH_MS = 30_000;

/** Who we are looking for (FR-209, FR-1001, FR-1002). */
export function SubjectsScreen() {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const participation = useParticipation();
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState<{ view: SubjectsView | undefined }>();

  const target = flowPath(session, participation);
  // A pending or rejected request sees nothing of the subjects (FR-1002).
  const allowed =
    participation.phase === 'participating' &&
    participation.view.fieldDataAvailable &&
    (target === '/field' || participation.view.participation.state === 'awaiting-team');

  useEffect(() => {
    if (!allowed) return;
    let gone = false;
    const load = async () => {
      const view = await core.getSubjects();
      if (!gone) setLoaded({ view });
    };
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      gone = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [core, allowed]);

  if (!allowed) return <Navigate to={target} replace />;
  const view = loaded?.view;

  return (
    <main data-screen="subjects" className={styles.screen}>
      <SosStrip />
      <header className={styles.head}>
        <h1 className={styles.title}>{t('field-ui:subjects.title')}</h1>
      </header>

      {!loaded ? <p role="status">{t('field-ui:subjects.loading')}</p> : null}
      {loaded && !view ? <p role="status">{t('field-ui:subjects.unavailable')}</p> : null}
      {view?.stale ? <p role="status">{t('field-ui:subjects.stale')}</p> : null}
      {view && view.items.length === 0 ? <p>{t('field-ui:subjects.none')}</p> : null}
      {view?.items.map((subject) => (
        <SubjectDetails key={subject.subjectId} subject={subject} />
      ))}

      <Button variant="secondary" onClick={() => void navigate(target)}>
        {t('field-ui:subjects.back')}
      </Button>
    </main>
  );
}
