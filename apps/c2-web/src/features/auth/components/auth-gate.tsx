import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { hasC2Access, hasCapability } from '../model/capabilities';
import { useAuthSelector, useAuthStore } from './auth-context';
import styles from './auth-screens.module.css';
import { NoC2AccessScreen } from './no-c2-access-screen';
import { SessionRevokedScreen } from './session-revoked-screen';

export interface AuthGateProps {
  children: ReactNode;
}

/**
 * Protects every C2 route (FR-102 AC 4, FR-119 AC 2, S4-13 AC 1–2):
 * - When auth is `'disabled'` (local mock fixture / dev-token mode), renders children directly.
 * - When `'unauthenticated'`, redirects to Keycloak OIDC login preserving the requested route.
 * - When `'revoked'`, displays the general revoked/idle notice without details.
 * - When `'authenticated'` without `c2.view` and without `users.view`, renders only `NoC2AccessScreen`.
 * - Tracks user activity (pointer/keyboard) to reset the 8 h idle timer (NFR-603 AC 1).
 */
export function AuthGate({ children }: AuthGateProps) {
  const { t } = useTranslation();
  const authStore = useAuthStore();
  const location = useLocation();
  const status = useAuthSelector((s) => s.status);
  const me = useAuthSelector((s) => s.me);
  const revokedReason = useAuthSelector((s) => s.revokedReason);
  const redirectTriggered = useRef(false);

  useEffect(() => {
    if (status !== 'unauthenticated') {
      redirectTriggered.current = false;
      return;
    }
    if (redirectTriggered.current) return;
    redirectTriggered.current = true;
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    void authStore.login(returnTo || '/');
  }, [authStore, location.hash, location.pathname, location.search, status]);

  useEffect(() => {
    if (status !== 'authenticated') return;
    const onActivity = () => authStore.recordActivity();
    globalThis.addEventListener('pointerdown', onActivity, { passive: true });
    globalThis.addEventListener('keydown', onActivity, { passive: true });
    return () => {
      globalThis.removeEventListener('pointerdown', onActivity);
      globalThis.removeEventListener('keydown', onActivity);
    };
  }, [authStore, status]);

  if (status === 'disabled') {
    return <>{children}</>;
  }

  if (status === 'revoked') {
    return <SessionRevokedScreen reason={revokedReason} />;
  }

  if (status === 'unauthenticated') {
    return (
      <section className={styles.screen} role="status">
        <p className={styles.body}>{t('auth:redirecting')}</p>
      </section>
    );
  }

  if (status === 'loading' || me === null) {
    return (
      <section className={styles.screen} role="status">
        <p className={styles.body}>{t('auth:loading')}</p>
      </section>
    );
  }

  // A System Administrator holds no `c2.view` but must reach the user administration to assign roles (FR-104, FR-108); the routes
  // below keep the incident screens behind `c2.view`.
  if (!hasC2Access(me) && !hasCapability(me, 'users.view')) {
    return <NoC2AccessScreen />;
  }

  return <>{children}</>;
}
