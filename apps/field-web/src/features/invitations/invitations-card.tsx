import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fieldCodeKey } from '../../core';
import { useCore, useParticipation } from '../../core/react';
import { Button, Card, IconAlertTriangle, IconUsers, Icon, Toast } from '../../ui';
import styles from './invitations.module.css';

const NOTICE_MS = 8_000;

/** The team invitations of this participant, each with accept and decline (FR-310 AC 1). */
export function InvitationsCard() {
  const { t } = useTranslation();
  const core = useCore();
  const participation = useParticipation();
  const [busy, setBusy] = useState<string>();
  const [failed, setFailed] = useState<string>();

  // A refused answer often takes its invitation away with it, so the notice goes on its own.
  useEffect(() => {
    if (!failed) return;
    const timer = window.setTimeout(() => setFailed(undefined), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [failed]);

  const invitations =
    participation.phase === 'participating' ? (participation.view.invitations ?? []) : [];
  if (invitations.length === 0 && !failed) return null;

  const answer = async (invitationId: string, accept: boolean) => {
    setBusy(`${invitationId}:${accept}`);
    const result = await core.respondToInvitation(invitationId, accept);
    setFailed(result.ok ? undefined : result.reasonCode);
    setBusy(undefined);
  };

  return (
    <Card>
      <div className={styles.list}>
        {invitations.map((invitation) => (
          <div key={invitation.invitationId} className={styles.list}>
            <p>
              <Icon icon={IconUsers} size={16} />{' '}
              {t('field-ui:team.invitation.text', { team: invitation.teamName })}
            </p>
            <Button
              variant="primary"
              disabled={busy !== undefined}
              aria-busy={busy === `${invitation.invitationId}:true`}
              onClick={() => void answer(invitation.invitationId, true)}
            >
              {t('field-ui:team.invitation.accept')}
            </Button>
            <Button
              disabled={busy !== undefined}
              aria-busy={busy === `${invitation.invitationId}:false`}
              onClick={() => void answer(invitation.invitationId, false)}
            >
              {t('field-ui:team.invitation.decline')}
            </Button>
          </div>
        ))}
        {failed ? (
          <Toast tone="warn" icon={IconAlertTriangle}>
            {t(fieldCodeKey('reasonCode', failed))}
          </Toast>
        ) : null}
      </div>
    </Card>
  );
}
