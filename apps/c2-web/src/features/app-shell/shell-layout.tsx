import { Link, Outlet, useLocation, useMatch } from 'react-router';
import { useTranslation } from 'react-i18next';
import { CommandFeedback, MotionProvider } from '../../shared/ui';
import { RequireCapability, UserMenu } from '../auth';
import { LanguageSwitch } from './language-switch';
import styles from './shell-layout.module.css';
import { StreamHealthIndicator } from './stream-health-indicator';

/** Header, connection/stream health indicator, user menu, language switch, and content outlet. */
export function ShellLayout() {
  const { t } = useTranslation();
  // The incident screen has no header: its rail and floating strip carry these controls (design §3).
  const onIncidentScreen = useMatch('/incidents/:incidentId') !== null;
  const location = useLocation();
  return (
    <MotionProvider>
      <a className={styles.skip} href="#content">
        {t('app-shell:skipToContent')}
      </a>
      {onIncidentScreen ? null : (
        <header className={styles.header}>
          <Link className={styles.brand} to="/">
            {t('common:appName')}
          </Link>
          <div className={styles.controls}>
            <RequireCapability capability="users.view">
              <Link className={styles.brand} to="/admin/users">
                {t('administration:navLink')}
              </Link>
            </RequireCapability>
            <RequireCapability capability="c2.view">
              <StreamHealthIndicator />
            </RequireCapability>
            <UserMenu />
            <LanguageSwitch />
          </div>
        </header>
      )}
      <main id="content" tabIndex={-1}>
        {/* Keyed by path: a route change fades in (design §3.7); reduced motion turns the fade off. */}
        <div key={location.pathname} className={styles.routeFade}>
          <Outlet />
        </div>
      </main>
      <CommandFeedback message={t('app-shell:feedback.done')} />
    </MotionProvider>
  );
}
