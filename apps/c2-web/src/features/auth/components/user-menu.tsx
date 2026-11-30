import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { getGlassMode, setGlassMode, subscribeGlass } from '../../../shared/ui';
import { useAuthSelector, useAuthStore } from './auth-context';
import styles from './auth-screens.module.css';

/** Displays the signed-in user's name and a Sign Out button in the shell header (FR-103 AC 1). */
export function UserMenu() {
  const { t } = useTranslation();
  const authStore = useAuthStore();
  const status = useAuthSelector((s) => s.status);
  const displayName = useAuthSelector((s) => s.me?.user.displayName);

  const glass = useSyncExternalStore(subscribeGlass, getGlassMode, getGlassMode);

  if (status !== 'authenticated') return null;

  return (
    <div className={styles.userMenu}>
      {displayName ? (
        <span className={styles.userName}>
          <bdi>{displayName}</bdi>
        </span>
      ) : null}
      <label className={styles.glassSwitch}>
        <input
          type="checkbox"
          role="switch"
          checked={glass === 'on'}
          onChange={(event) => {
            setGlassMode(event.target.checked ? 'on' : 'off');
          }}
        />
        <span>{t('auth:glassEffects')}</span>
      </label>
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
  );
}
