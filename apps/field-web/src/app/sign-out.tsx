import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fieldCodeKey } from '../core';
import { useCore, useParticipation, useSession } from '../core/react';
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
  const { phase } = useParticipation();
  // The refusal is shown while the state that caused it lasts.
  const [refused, setRefused] = useState<{ reasonCode: string; phase: string }>();
  const notice = useRef<HTMLDivElement>(null);

  // In the sheet of the field screen the button is the last row: bring the refusal into view.
  useEffect(() => {
    // jsdom has no layout, hence the optional call.
    if (refused) notice.current?.scrollIntoView?.({ block: 'nearest' });
  }, [refused]);

  if (refused && refused.phase !== phase) setRefused(undefined);

  // An expired session still keeps its tokens on the phone, so it can be ended too.
  if (session.status !== 'signed-in' && session.status !== 'expired') return null;

  const signOut = async () => {
    const result = await core.signOut();
    setRefused(result.ok ? undefined : { reasonCode: result.reasonCode, phase });
  };

  return (
    <>
      <Button variant="quiet" onClick={() => void signOut()}>
        {t('field-ui:signIn.signOut')}
      </Button>
      {refused ? (
        <div ref={notice} className={styles.notice}>
          <Toast tone="warn" icon={IconAlertTriangle}>
            {t(fieldCodeKey('reasonCode', refused.reasonCode))}
          </Toast>
        </div>
      ) : null}
    </>
  );
}
