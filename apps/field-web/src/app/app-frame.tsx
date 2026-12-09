import { Outlet } from 'react-router';
import { LanguageSwitch } from './language-switch';
import styles from './app-frame.module.css';

/** One column, centered on large screens (field-web-direction §3); the safe areas keep it off the notch. */
export function AppFrame() {
  return (
    <div className={styles.frame}>
      <header className={styles.header}>
        <LanguageSwitch />
      </header>
      <Outlet />
    </div>
  );
}
