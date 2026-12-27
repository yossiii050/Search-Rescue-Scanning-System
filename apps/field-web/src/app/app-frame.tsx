import { Outlet, useLocation } from 'react-router';
import { ExerciseMarking } from '../features/exercise';
import { TakeoverHost, ToastHost } from '../features/messages';
import { LanguageSwitch } from './language-switch';
import { SignOut } from './sign-out';
import styles from './app-frame.module.css';

/** Screens that belong to no incident, and the field screen, which places the tag in its own chrome. */
const UNMARKED_PATHS = new Set(['/sign-in', '/incidents', '/field']);

/** One column, centered on large screens (field-web-direction §3); the safe areas keep it off the notch. */
export function AppFrame() {
  const { pathname } = useLocation();
  const path = pathname.replace(/\/+$/, '');

  return (
    <div className={styles.frame}>
      {/* The field screen covers this header and shows its controls itself. */}
      {path === '/field' ? null : (
        <header className={styles.header}>
          <SignOut />
          <LanguageSwitch />
        </header>
      )}
      {UNMARKED_PATHS.has(path) ? null : <ExerciseMarking />}
      <Outlet />
      {/* Mounted once: a takeover covers every screen; toasts show on every screen (S8-26). */}
      <ToastHost />
      <TakeoverHost />
    </div>
  );
}
