import { useTranslation } from 'react-i18next';
import type { RevokedReason } from '../model/auth-store';
import { useAuthStore } from './auth-context';
import styles from './auth-screens.module.css';

export interface SessionRevokedScreenProps {
  reason: RevokedReason | null;
}

/**
 * Shown when a session is revoked (`session.revoked` from hub or 401/403 from `/v1/me`) or
 * expires due to inactivity (NFR-603 AC 1). Never reveals block reason or details (FR-113 AC 2).
 */
export function SessionRevokedScreen({ reason }: SessionRevokedScreenProps) {
  const { t } = useTranslation();
  const authStore = useAuthStore();

  return (
    <section className={styles.screen} aria-labelledby="session-revoked-title" role="alert">
      <div className={styles.card}>
        <h1 id="session-revoked-title" className={styles.title}>
          {t('auth:revoked.title')}
        </h1>
        <p className={styles.body}>
          {reason === 'idle-timeout' ? t('auth:revoked.idleBody') : t('auth:revoked.body')}
        </p>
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
