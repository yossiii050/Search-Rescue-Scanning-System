import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CancelTimer } from '../../../shared/lib/clock';
import { useNow } from '../../../shared/lib/use-now';
import { Icon } from '../../../shared/ui';
import { useCommandsClock } from '../../commands';
import {
  filterRecentLiveInfoAlerts,
  selectLiveInfoAlerts,
  selectParticipants,
  selectTakeoverQueue,
  useIncidentSelector,
} from '../../incident-state';
import { getAlertTypeLabel } from '../model/alert-labels';
import styles from './info-toasts.module.css';

export const INFO_TOAST_DURATION_MS = 6_000;
const MAX_VISIBLE_INFO_TOASTS = 3;

/**
 * Transient Info alert toasts (FR-804, ICD-002 §5.14 rule 4, ui-direction.md §3.9):
 * - Only live-received Info alerts (< 60 s old); never replayed from snapshots.
 * - At most 3 visible at once, each auto-dismissed after 6 s via the injected Clock.
 * - Never shown over a Critical takeover.
 */
export function InfoToasts() {
  const { t } = useTranslation();
  const now = useNow();
  const clock = useCommandsClock();

  const liveInfoAlerts = useIncidentSelector(selectLiveInfoAlerts);
  const takeoverQueue = useIncidentSelector(selectTakeoverQueue);
  const participants = useIncidentSelector(selectParticipants);

  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(() => new Set());
  const scheduledTimersRef = useRef<Map<string, CancelTimer>>(new Map());

  const recentLive = useMemo(
    () => filterRecentLiveInfoAlerts(liveInfoAlerts, now),
    [liveInfoAlerts, now],
  );

  // Schedule a 6 s auto-dismiss timer for each newly arrived live Info alert.
  useEffect(() => {
    const timers = scheduledTimersRef.current;
    for (const alert of recentLive) {
      if (dismissedIds.has(alert.alertId) || timers.has(alert.alertId)) continue;
      const cancel = clock.setTimeout(() => {
        timers.delete(alert.alertId);
        setDismissedIds((prev) => {
          if (prev.has(alert.alertId)) return prev;
          const next = new Set(prev);
          next.add(alert.alertId);
          return next;
        });
      }, INFO_TOAST_DURATION_MS);
      timers.set(alert.alertId, cancel);
    }
  }, [clock, dismissedIds, recentLive]);

  // Cancel all timers on unmount.
  useEffect(() => {
    const timers = scheduledTimersRef.current;
    return () => {
      for (const cancel of timers.values()) cancel();
      timers.clear();
    };
  }, []);

  // Never render over the Critical takeover (FR-804, ui-direction.md §3.9).
  if (takeoverQueue.length > 0) return null;

  const visible = recentLive
    .filter((alert) => !dismissedIds.has(alert.alertId))
    .slice(-MAX_VISIBLE_INFO_TOASTS);

  if (visible.length === 0) return null;

  const dismiss = (alertId: string) => {
    const cancel = scheduledTimersRef.current.get(alertId);
    cancel?.();
    scheduledTimersRef.current.delete(alertId);
    setDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(alertId);
      return next;
    });
  };

  return (
    <div
      className={styles.container}
      role="region"
      aria-label={t('alerts:toasts.regionLabel')}
      aria-live="polite"
    >
      {visible.map((alert) => {
        const participantName = alert.participationId
          ? participants[alert.participationId]?.summary?.displayName
          : undefined;
        return (
          <div key={alert.alertId} className={styles.toast} role="status">
            <div className={styles.body}>
              <span className={styles.icon}>
                <Icon name="info-circle" size={18} />
              </span>
              <div className={styles.text}>
                <span className={styles.title}>
                  {getAlertTypeLabel(t, alert.type, alert.level)}
                </span>
                {participantName ? (
                  <span className={styles.sub}>
                    <bdi>{participantName}</bdi>
                  </span>
                ) : null}
              </div>
            </div>
            <button
              type="button"
              className={styles.dismiss}
              aria-label={t('alerts:toasts.dismiss')}
              onClick={() => dismiss(alert.alertId)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
