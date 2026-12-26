import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fieldCodeKey } from '../core';
import { useCore, useSession } from '../core/react';
import { Button, IconAlertTriangle, Toast } from '../ui';
import styles from './sign-out.module.css';

/**
 * Sign out (FR-103), on every signed-in screen. A participant is told to check out first (AC 2): the core refuses,
 * so nothing ends silently.
 */
export function SignOut() {
  const { t } = useTranslation();
  const core = useCore();
  const session = useSession();
  const [refused, setRefused] = useState<string>();

  if (session.status !== 'signed-in') return null;

  const signOut = async () => {
    const result = await core.signOut();
    setRefused(result.ok ? undefined : result.reasonCode);
  };

  return (
    <>
      <Button variant="quiet" onClick={() => void signOut()}>
        {t('field-ui:signIn.signOut')}
      </Button>
      {refused ? (
        <Toast tone="warn" icon={IconAlertTriangle} className={styles.notice}>
          {t(fieldCodeKey('reasonCode', refused))}
        </Toast>
      ) : null}
    </>
  );
}
