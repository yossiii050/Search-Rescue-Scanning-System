import { useTranslation } from 'react-i18next';
import { useAuthSelector, useAuthStore } from './auth-context';
import styles from './auth-screens.module.css';

/**
 * Shown to authenticated users who lack `c2.view` (e.g. newly registered Casual users, FR-119 AC 2).
 * Hides all C2 map and incident routes while allowing the user to sign out.
 */
export function NoC2AccessScreen() {
  const { t } = useTranslation();
  const authStore = useAuthStore();
  const displayName = useAuthSelector((s) => s.me?.user.displayName);

  return (
    <section className={styles.screen} aria-labelledby="no-c2-access-title">
      <div className={styles.card}>
        <h1 id="no-c2-access-title" className={styles.title}>
          {t('auth:noAccess.title')}
        </h1>
        <p className={styles.body}>{t('auth:noAccess.body')}</p>
        {displayName ? (
          <p className={styles.identity}>
            {t('auth:noAccess.signedInAs')} <bdi>{displayName}</bdi>
          </p>
        ) : null}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => {
              void authStore.logout();
            }}
          >
            {t('auth:signOut')}
          </button>
        </div>
      </div>
    </section>
  );
}
