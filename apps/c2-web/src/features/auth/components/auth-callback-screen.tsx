import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useAuthSelector, useAuthStore } from './auth-context';
import styles from './auth-screens.module.css';

/** Completes the OIDC Authorization Code + PKCE callback and navigates back to the requested route. */
export function AuthCallbackScreen() {
  const { t } = useTranslation();
  const authStore = useAuthStore();
  const navigate = useNavigate();
  const callbackError = useAuthSelector((s) => s.callbackError);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void authStore.handleCallback().then((returnTo) => {
      if (returnTo !== null) {
        void navigate(returnTo, { replace: true });
      }
    });
  }, [authStore, navigate]);

  if (callbackError) {
    return (
      <section className={styles.screen} aria-labelledby="callback-error-title" role="alert">
        <div className={styles.card}>
          <h1 id="callback-error-title" className={styles.title}>
            {t('auth:callbackError.title')}
          </h1>
          <p className={styles.body}>{t('auth:callbackError.body')}</p>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => {
                void authStore.login('/');
              }}
            >
              {t('auth:signIn')}
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.screen} role="status">
      <p className={styles.body}>{t('auth:loading')}</p>
    </section>
  );
}
