import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router';
import { fieldCodeKey } from '../../core';
import { useCore, useParticipation, useSession } from '../../core/react';
import { Button, IconAlertTriangle, LifebuoyMark, Toast } from '../../ui';
import { flowPath } from './flow';
import styles from './sign-in-screen.module.css';

/** Sign-in: the product mark, one lime action, account creation, and the expiry notice (§3). */
export function SignInScreen() {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const participation = useParticipation();

  if (session.status === 'signed-in') {
    return <Navigate to={flowPath(session, participation)} replace />;
  }
  const busy = session.status === 'signing-in';

  return (
    <main data-screen="signIn" className={styles.screen}>
      <div className={styles.brand}>
        <LifebuoyMark size={88} className={styles.mark} />
        <h1 className={styles.name}>{t('field-ui:appName')}</h1>
        <p className="kLabel">{t('field-ui:signIn.tagline')}</p>
      </div>
      {session.status === 'expired' ? (
        <Toast tone="warn" icon={IconAlertTriangle} className={styles.notice}>
          {t('field-ui:signIn.expired')}
          <span className={styles.reason}>{t(fieldCodeKey('reasonCode', session.reasonCode))}</span>
        </Toast>
      ) : null}
      <div className={styles.actions}>
        <Button variant="primary" disabled={busy} onClick={() => void core.signIn()}>
          {t('field-ui:signIn.action')}
        </Button>
        <Button disabled={busy} onClick={() => void core.signIn({ register: true })}>
          {t('field-ui:signIn.register')}
        </Button>
      </div>
    </main>
  );
}
