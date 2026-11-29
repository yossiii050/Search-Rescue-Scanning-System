import { Link, Outlet, useMatch } from 'react-router';
import { useTranslation } from 'react-i18next';
import { MotionProvider } from '../../shared/ui';
import { RequireCapability, UserMenu } from '../auth';
import { LanguageSwitch } from './language-switch';
import styles from './shell-layout.module.css';
import { StreamHealthIndicator } from './stream-health-indicator';

/** Header, connection/stream health indicator, user menu, language switch, and content outlet. */
export function ShellLayout() {
  const { t } = useTranslation();
  // The incident screen has no header: its rail and floating strip carry these controls (design §3).
  const onIncidentScreen = useMatch('/incidents/:incidentId') !== null;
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
        <Outlet />
      </main>
    </MotionProvider>
  );
}
