import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { InvitableList } from '../../core';
import { useCore } from '../../core/react';
import { Button, Card } from '../../ui';
import styles from './team.module.css';

/** A new participant sends the leader no notification, so the open screen reads the list again. */
const REFRESH_MS = 10_000;

/** Approved participants without a team, whom the Team Leader may invite (FR-310). */
export function InviteCard() {
  const { t } = useTranslation();
  const core = useCore();
  const [list, setList] = useState<InvitableList>();
  // The person whose invitation is on its way, so that only that button shows it.
  const [sending, setSending] = useState<string>();
  const busy = sending !== undefined;
  const [unreadable, setUnreadable] = useState(false);
  const [notice, setNotice] = useState<'sent' | 'changed' | 'failed'>();

  const load = useCallback(async () => {
    const next = await core.listInvitable();
    setUnreadable(!next);
    if (next) setList(next);
  }, [core]);

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [load]);

  const invite = async (participationId: string, teamVersion: number) => {
    setSending(participationId);
    const result = await core.inviteToTeam(participationId, teamVersion);
    // A refusal of one of these means the list was out of date: it is read again and the leader decides.
    setNotice(
      result.ok
        ? 'sent'
        : [
              'concurrency.version-conflict',
              'team.invitation-pending',
              'team.member-of-other-team',
              'participation.terminal',
            ].includes(result.reasonCode)
          ? 'changed'
          : 'failed',
    );
    await load();
    setSending(undefined);
  };

  return (
    <Card>
      <div className={styles.assignmentBody}>
        <h2 className={['kLabel', styles.sectionTitle].join(' ')}>
          {t('field-ui:team.invite.title')}
        </h2>
        {unreadable ? (
          <p className={styles.unavailableNote} role="status">
            {t('field-ui:team.invite.unavailable')}
          </p>
        ) : null}
        {!list ? (
          unreadable ? null : (
            <p className={styles.emptyText}>{t('field-ui:team.invite.loading')}</p>
          )
        ) : list.items.length === 0 ? (
          <p className={styles.emptyText}>{t('field-ui:team.invite.none')}</p>
        ) : (
          <ul className={styles.joinList}>
            {list.items.map((person) => (
              <li key={person.participationId} className={styles.joinRow}>
                <p className={styles.taskName} dir="auto">
                  {person.displayName}
                </p>
                <div className={styles.joinButtons}>
                  <Button
                    variant="secondary"
                    disabled={busy}
                    aria-busy={sending === person.participationId}
                    aria-label={t('field-ui:team.invite.sendTo', { name: person.displayName })}
                    onClick={() => void invite(person.participationId, list.teamVersion)}
                  >
                    {t('field-ui:team.invite.send')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {notice === 'sent' ? (
          <p className={styles.emptyText} role="status">
            {t('field-ui:team.invite.sent')}
          </p>
        ) : notice ? (
          <p className={styles.unavailableNote} role="alert">
            {notice === 'changed'
              ? t('field-ui:team.invite.changed')
              : t('field-ui:team.invite.failed')}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
