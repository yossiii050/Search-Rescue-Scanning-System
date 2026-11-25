import { Link, Outlet, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ExerciseBanner } from './exercise-banner';
import { useIncidentMode } from './incident-mode';
import styles from './screens.module.css';

/**
 * Layout of every screen that belongs to an incident. The EXERCISE banner follows the mode of the
 * incident in the incident state (FR-217). While the mode is not known, or the incident cannot be
 * shown, the screens are not rendered: a neutral notice replaces them, never a guessed banner.
 */
export function IncidentLayout() {
  const { t } = useTranslation();
  const { incidentId = '' } = useParams();
  const mode = useIncidentMode(incidentId);

  if (mode === 'loading') {
    return (
      <section className={styles.screen}>
        <p className={styles.muted} role="status">
          {t('app-shell:incident.loading')}
        </p>
      </section>
    );
  }
  if (mode === 'unavailable') {
    return (
      <section className={styles.screen}>
        <p className={styles.muted} role="alert">
          {t('app-shell:incident.unavailable')}
        </p>
        <Link to="/">{t('app-shell:incident.backToList')}</Link>
      </section>
    );
  }
  return (
    <>
      {mode === 'exercise' ? <ExerciseBanner /> : null}
      <Outlet />
    </>
  );
}
