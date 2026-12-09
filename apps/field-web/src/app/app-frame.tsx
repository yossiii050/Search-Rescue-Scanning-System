import { Outlet } from 'react-router';
import { TakeoverHost, ToastHost } from '../features/messages';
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
      {/* Mounted once: a takeover covers every screen; toasts show on every screen (S8-26). */}
      <ToastHost />
      <TakeoverHost />
    </div>
  );
}
