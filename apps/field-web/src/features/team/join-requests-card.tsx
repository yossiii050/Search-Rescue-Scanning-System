import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { JoinRequestItem } from '../../core';
import { useCore } from '../../core/react';
import { Button, Card, IconCheck, IconX } from '../../ui';
import styles from './team.module.css';

/** A request sends the leader no notification, so the open screen reads the list again. */
const REFRESH_MS = 10_000;

/** Pending Casual join requests with approve and reject (FR-305 AC 4, FR-316 AC 2). */
export function JoinRequestsCard() {
  const { t } = useTranslation();
  const core = useCore();
  const [items, setItems] = useState<readonly JoinRequestItem[]>([]);
  const [rejecting, setRejecting] = useState<string>();
  // The decision on its way, so that only the button that was pressed shows it.
  const [sending, setSending] = useState<string>();
  const busy = sending !== undefined;
  const [failure, setFailure] = useState<'refused' | 'failed'>();

  const load = useCallback(async () => {
    const next = await core.listJoinRequests();
    if (next) setItems(next);
  }, [core]);

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [load]);

  const decide = async (request: JoinRequestItem, approve: boolean) => {
    setSending(`${request.participationId}:${approve}`);
    const result = await core.decideJoinRequest(request, approve);
    // A conflict means the request was sent and somebody else had already decided.
    setFailure(
      result.ok
        ? undefined
        : ['participation.not-pending', 'concurrency.version-conflict'].includes(result.reasonCode)
          ? 'refused'
          : 'failed',
    );
    setRejecting(undefined);
    await load();
    setSending(undefined);
  };

  return (
    <Card>
      <div className={styles.assignmentBody}>
        <h2 className={['kLabel', styles.sectionTitle].join(' ')}>
          {t('field-ui:team.joins.title')}
        </h2>
        {items.length === 0 ? (
          <p className={styles.emptyText}>{t('field-ui:team.joins.none')}</p>
        ) : (
          <ul className={styles.joinList}>
            {items.map((request) => (
              <li key={request.participationId} className={styles.joinRow}>
                <p className={styles.taskName} dir="auto">
                  {request.displayName}
                </p>
                <div className={styles.joinButtons}>
                  {rejecting === request.participationId ? (
                    <>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => setRejecting(undefined)}
                      >
                        {t('field-ui:team.joins.keep')}
                      </Button>
                      <Button
                        variant="danger"
                        disabled={busy}
                        aria-busy={sending === `${request.participationId}:false`}
                        onClick={() => void decide(request, false)}
                      >
                        {t('field-ui:team.joins.confirmReject')}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="primary"
                        icon={IconCheck}
                        disabled={busy}
                        aria-busy={sending === `${request.participationId}:true`}
                        onClick={() => void decide(request, true)}
                      >
                        {t('field-ui:team.joins.approve')}
                      </Button>
                      <Button
                        variant="secondary"
                        icon={IconX}
                        disabled={busy}
                        onClick={() => setRejecting(request.participationId)}
                      >
                        {t('field-ui:team.joins.reject')}
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {failure ? (
          <p className={styles.unavailableNote} role="alert">
            {failure === 'refused'
              ? t('field-ui:team.joins.refused')
              : t('field-ui:team.joins.failed')}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
