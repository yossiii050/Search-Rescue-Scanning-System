import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { mayAnswerAssignment } from '../../core';
import { useCore, useParticipation } from '../../core/react';
import { Button, IconCheck, IconX } from '../../ui';
import styles from './assignment-answer.module.css';

/** Accept or reject the offered assignment (FR-404); a team member only sees that the leader answers. */
export function AssignmentAnswer() {
  const { t } = useTranslation();
  const core = useCore();
  const participation = useParticipation();
  const reasonId = useId();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  // The answer on its way, so that only the button that was pressed shows it.
  const [sending, setSending] = useState<boolean>();
  const busy = sending !== undefined;
  const [failed, setFailed] = useState(false);

  if (participation.phase !== 'participating') return null;
  const { view } = participation;
  if (view.assignment?.state !== 'offered') return null;

  if (!mayAnswerAssignment(view)) {
    return view.assignment.assigneeKind === 'team' ? (
      <p className={styles.note}>{t('field-ui:assignment.leaderAnswers')}</p>
    ) : null;
  }

  const answer = async (accept: boolean) => {
    setSending(accept);
    setFailed(false);
    const result = await core.respondToAssignment(accept, accept ? undefined : reason);
    setSending(undefined);
    setFailed(!result.ok);
    if (result.ok) setRejecting(false);
  };

  return (
    <div className={styles.answer}>
      {rejecting ? (
        <>
          <label className={styles.label} htmlFor={reasonId}>
            {t('field-ui:assignment.reasonLabel')}
            <input
              id={reasonId}
              className={styles.reason}
              value={reason}
              maxLength={500}
              dir="auto"
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <div className={styles.buttons}>
            <Button variant="secondary" disabled={busy} onClick={() => setRejecting(false)}>
              {t('field-ui:assignment.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              aria-busy={sending === false}
              onClick={() => void answer(false)}
            >
              {t('field-ui:assignment.confirmReject')}
            </Button>
          </div>
        </>
      ) : (
        <div className={styles.buttons}>
          <Button
            variant="primary"
            icon={IconCheck}
            disabled={busy}
            aria-busy={sending === true}
            onClick={() => void answer(true)}
          >
            {t('field-ui:assignment.accept')}
          </Button>
          <Button
            variant="secondary"
            icon={IconX}
            disabled={busy}
            onClick={() => setRejecting(true)}
          >
            {t('field-ui:assignment.reject')}
          </Button>
        </div>
      )}
      {failed ? (
        <p className={styles.error} role="alert">
          {t('field-ui:assignment.failed')}
        </p>
      ) : null}
    </div>
  );
}
