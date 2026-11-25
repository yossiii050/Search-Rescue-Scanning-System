import { Link, Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from './language-switch';
import styles from './shell-layout.module.css';
import { StreamHealthIndicator } from './stream-health-indicator';

/** Header, connection/stream health indicator, language switch, and content outlet. Shown on every screen. */
export function ShellLayout() {
  const { t } = useTranslation();
  return (
    <>
      <a className={styles.skip} href="#content">
        {t('app-shell:skipToContent')}
      </a>
      <header className={styles.header}>
        <Link className={styles.brand} to="/">
          {t('common:appName')}
        </Link>
        <div className={styles.controls}>
          <StreamHealthIndicator />
          <LanguageSwitch />
        </div>
      </header>
      <main id="content" tabIndex={-1}>
        <Outlet />
      </main>
    </>
  );
}
