import { Link, Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../shared/lib/code-label';
import { ExerciseBanner } from './exercise-banner';
import { useFeedHealth } from './feed-health-context';
import { useIncidentMode } from './incident-mode';
import { StreamHealthIndicator } from './stream-health-indicator';
import styles from './screens.module.css';

/**
 * Renders the incident chrome (EXERCISE banner or translated hub error/loading notice) inside
 * `IncidentSessionBoundary` so it reads the active incident's store and feed health (FR-217,
 * ICD-002 §2.2 rule 3).
 */
export function IncidentLayoutContent({ incidentId }: { incidentId: string }) {
  const { t } = useTranslation();
  const mode = useIncidentMode(incidentId);
  const feedHealth = useFeedHealth();
  const hubErrorCode = feedHealth?.hubErrorCode;

  if (hubErrorCode === 'incident.not-found') {
    const notFoundMessage = codeLabel(t, 'reasonCode', 'incident.not-found');
    return (
      <section className={styles.screen}>
        <p className={styles.muted} role="alert">
          {notFoundMessage}
        </p>
        <StreamHealthIndicator />
        <Link to="/">{t('app-shell:incident.backToList')}</Link>
      </section>
    );
  }

  if (mode === 'loading') {
    const loadingMessage =
      hubErrorCode === 'incident.lookup-unavailable'
        ? codeLabel(t, 'reasonCode', 'incident.lookup-unavailable')
        : t('app-shell:incident.loading');
    return (
      <section className={styles.screen}>
        <p className={styles.muted} role="status">
          {loadingMessage}
        </p>
        <StreamHealthIndicator />
        <Link to="/">{t('app-shell:incident.backToList')}</Link>
      </section>
    );
  }
  if (mode === 'unavailable') {
    const unavailableMessage = hubErrorCode
      ? codeLabel(t, 'reasonCode', hubErrorCode)
      : t('app-shell:incident.unavailable');
    return (
      <section className={styles.screen}>
        <p className={styles.muted} role="alert">
          {unavailableMessage}
        </p>
        <StreamHealthIndicator />
        <Link to="/">{t('app-shell:incident.backToList')}</Link>
      </section>
    );
  }
  return (
    <div className={styles.incidentFrame}>
      {mode === 'exercise' ? <ExerciseBanner /> : null}
      <Outlet />
    </div>
  );
}
