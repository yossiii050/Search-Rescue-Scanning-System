import type { Alert } from '@sar/contracts';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  formatAgo,
  formatCoordinates,
  formatCount,
  formatPercent,
} from '../../../shared/lib/format';
import { useNow } from '../../../shared/lib/use-now';
import { Icon, type IconName } from '../../../shared/ui';
import { participantTarget, pointTarget, useUiActions } from '../../../shared/ui-state/ui-state';
import { useHasCapability } from '../../auth';
import { useCommandsClock } from '../../commands';
import {
  selectAlerts,
  selectParticipants,
  selectTakeoverQueue,
  selectTeams,
  useIncidentSelector,
} from '../../incident-state';
import { useAlertCommands } from '../hooks/use-alert-commands';
import { getAlertTypeLabel } from '../model/alert-labels';
import {
  ALERT_SOUND_REPEAT_MS,
  playTwoToneAlarm,
  unlockAlertAudio,
  useAlertSoundState,
} from '../model/alert-sound';
import { AlertResolutionActions } from './alert-resolution-actions';
import styles from './critical-takeover.module.css';

const ACKNOWLEDGED_BANNER_MS = 2_000;

interface AcknowledgedBanner {
  readonly alertId: string;
  readonly type: string;
  readonly level: string;
  readonly actor: string;
}

export interface CriticalTakeoverProps {
  /** Optional resolution actions rendered alongside Acknowledge (wired in S7-23). */
  renderResolutionActions?: (alert: Alert) => ReactNode;
  /** Optional override for focusing an alert position on the map. */
  onFocusAlert?: (alert: Alert) => void;
  /** Optional custom portal target (defaults to `document.body`). */
  portalContainer?: Element | undefined;
}

function iconForCriticalType(type: string): IconName {
  if (type === 'subject-found') return 'user-check';
  if (type === 'critical-finding') return 'diamond';
  return 'alert-octagon';
}

function readBatteryPct(alert: Alert, fallbackBattery?: number): number | undefined {
  const fromData = alert.data.batteryPct;
  if (typeof fromData === 'number' && !Number.isNaN(fromData)) return fromData;
  return fallbackBattery;
}

/**
 * Centered pulsing red glass Critical alert takeover (FR-802, NFR-107, ui-direction.md §3.9).
 * Mounted in a portal at the app root, outside every animated container, and never closed by Escape.
 */
export function CriticalTakeover({
  renderResolutionActions,
  onFocusAlert,
  portalContainer,
}: CriticalTakeoverProps) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const clock = useCommandsClock();
  const canAcknowledge = useHasCapability('alerts.acknowledge');
  const canReadReportText = useHasCapability('alerts.subjectfound.receive');
  const { focus } = useUiActions();

  const queue = useIncidentSelector(selectTakeoverQueue);
  const alerts = useIncidentSelector(selectAlerts);
  const participants = useIncidentSelector(selectParticipants);
  const teams = useIncidentSelector(selectTeams);
  const { muted } = useAlertSoundState();

  const { submitting, errorMessage, clearError, acknowledgeAlert, getAlertReportText } =
    useAlertCommands();

  const [banner, setBanner] = useState<AcknowledgedBanner | undefined>(undefined);
  const [reportTextByAlertId, setReportTextByAlertId] = useState<Readonly<Record<string, string>>>(
    {},
  );
  const [loadingReportForId, setLoadingReportForId] = useState<string | undefined>(undefined);

  const ackButtonRef = useRef<HTMLButtonElement | null>(null);
  const activeAlertIdRef = useRef<string | undefined>(undefined);
  const selfAckedIdsRef = useRef<Set<string>>(new Set());
  const playedAlertIdsRef = useRef<Set<string>>(new Set());

  const titleId = useId();
  const descId = useId();

  const currentAlert = queue[0];
  const currentAlertId = currentAlert?.alertId;

  // Unlock Web Audio on first user interaction anywhere in the window (ui-direction.md §3.9). The unlock listens for `click`, not `pointerdown`:
  // it removes the "Sound off" chip from the top bar, and a layout shift between pointerdown and pointerup makes the browser drop the click (the bell of
  // the top bar was ignored on the first press, OQ-070). The activation of the earlier press is sticky, so resuming the audio context on click is allowed.
  useEffect(() => {
    const handleGesture = () => {
      unlockAlertAudio();
    };
    globalThis.addEventListener('click', handleGesture, { passive: true, capture: true });
    globalThis.addEventListener('keydown', handleGesture, { passive: true });
    return () => {
      globalThis.removeEventListener('click', handleGesture, true);
      globalThis.removeEventListener('keydown', handleGesture);
    };
  }, []);

  // Detect when another user acknowledges the currently shown alert -> show "Acknowledged by …" for 2 s.
  const bannerTimerRef = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    return () => {
      bannerTimerRef.current?.();
      bannerTimerRef.current = undefined;
    };
  }, []);

  useEffect(() => {
    const prevId = activeAlertIdRef.current;
    activeAlertIdRef.current = currentAlertId;

    if (prevId && prevId !== currentAlertId) {
      const prev = alerts[prevId];
      if (prev?.acknowledgement && !selfAckedIdsRef.current.has(prevId)) {
        bannerTimerRef.current?.();
        setBanner({
          alertId: prevId,
          type: prev.type,
          level: prev.level,
          actor: prev.acknowledgement.by,
        });
        bannerTimerRef.current = clock.setTimeout(() => {
          bannerTimerRef.current = undefined;
          setBanner((current) => (current?.alertId === prevId ? undefined : current));
        }, ACKNOWLEDGED_BANNER_MS);
      }
    }
  }, [alerts, clock, currentAlertId]);

  // Move focus to the Acknowledge button whenever a new alert becomes active (AC 4).
  useEffect(() => {
    if (!currentAlertId || banner) return;
    clearError();
    ackButtonRef.current?.focus();
  }, [banner, clearError, currentAlertId]);

  // Block Escape from closing the takeover or leaking to underlying panels (AC 4).
  useEffect(() => {
    if (!currentAlert && !banner) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    globalThis.addEventListener('keydown', onKeyDown, true);
    return () => globalThis.removeEventListener('keydown', onKeyDown, true);
  }, [banner, currentAlert]);

  // Play Web Audio two-tone alarm for each new Critical alert and repeat every 10 s while queue is non-empty. The effect depends on the ids in the queue,
  // not on its identity: an unrelated alert update must not restart the repeat timer. The effect reads the ids from the joined string (alert ids are
  // UUIDs, so they hold no comma), which keeps the queue out of a ref written during render (react-hooks/refs).
  const queueIds = queue.map((alert) => alert.alertId).join(',');
  useEffect(() => {
    const alertIds = queueIds === '' ? [] : queueIds.split(',');
    if (alertIds.length === 0 || muted) return;
    let hasNew = false;
    for (const alertId of alertIds) {
      if (!playedAlertIdsRef.current.has(alertId)) {
        playedAlertIdsRef.current.add(alertId);
        hasNew = true;
      }
    }
    if (hasNew) {
      playTwoToneAlarm();
    }

    let cancelled = false;
    let cancelTimer: (() => void) | undefined;
    const scheduleRepeat = () => {
      cancelTimer = clock.setTimeout(() => {
        if (cancelled) return;
        playTwoToneAlarm();
        scheduleRepeat();
      }, ALERT_SOUND_REPEAT_MS);
    };
    scheduleRepeat();
    return () => {
      cancelled = true;
      cancelTimer?.();
    };
  }, [clock, muted, queueIds]);

  if (!currentAlert && !banner) return null;

  const container = portalContainer ?? globalThis.document?.body;
  if (!container) return null;

  const handleAcknowledge = async () => {
    if (!currentAlert) return;
    selfAckedIdsRef.current.add(currentAlert.alertId);
    const updated = await acknowledgeAlert(currentAlert);
    if (!updated) {
      selfAckedIdsRef.current.delete(currentAlert.alertId);
    }
  };

  const handleLoadReportText = async (alert: Alert) => {
    setLoadingReportForId(alert.alertId);
    const result = await getAlertReportText(alert.alertId);
    setLoadingReportForId(undefined);
    if (result) {
      setReportTextByAlertId((prev) => ({ ...prev, [alert.alertId]: result.text }));
    }
  };

  const handleFocus = (alert: Alert) => {
    if (onFocusAlert) {
      onFocusAlert(alert);
      return;
    }
    if (alert.position) {
      focus(pointTarget(alert.position.lat, alert.position.lon));
      return;
    }
    if (alert.participationId) {
      focus(participantTarget(alert.participationId));
    }
  };

  const renderContent = () => {
    if (banner) {
      const label = getAlertTypeLabel(t, banner.type, banner.level);
      return (
        <div
          className={styles.panel}
          role="alertdialog"
          aria-modal="true"
          aria-live="assertive"
          aria-labelledby={titleId}
          aria-describedby={descId}
        >
          <div className={styles.header}>
            <div className={styles.titleGroup}>
              <Icon name={iconForCriticalType(banner.type)} size={24} />
              <h2 id={titleId} className={styles.title}>
                {label}
              </h2>
            </div>
          </div>
          <div id={descId} className={styles.acknowledgedNotice}>
            <Icon name="check" size={20} />
            <span>{t('alerts:takeover.acknowledgedBy', { actor: banner.actor })}</span>
          </div>
        </div>
      );
    }

    if (!currentAlert) return null;

    const participant = currentAlert.participationId
      ? participants[currentAlert.participationId]
      : undefined;
    const team = currentAlert.teamId ? teams[currentAlert.teamId] : undefined;
    const raisedMs = Date.parse(currentAlert.raisedAt);
    const elapsedMs = Number.isNaN(raisedMs) ? 0 : Math.max(0, now - raisedMs);
    const battery = readBatteryPct(currentAlert, participant?.position?.batteryPct);
    const label = getAlertTypeLabel(t, currentAlert.type, currentAlert.level);
    const reportText = reportTextByAlertId[currentAlert.alertId];

    return (
      <div className={styles.stackWrap}>
        {queue.length > 1 ? <div className={styles.stackHint} aria-hidden="true" /> : null}
        <div
          className={styles.panel}
          role="alertdialog"
          aria-modal="true"
          aria-live="assertive"
          aria-labelledby={titleId}
          aria-describedby={descId}
        >
          <div className={styles.header}>
            <div className={styles.titleGroup}>
              <Icon name={iconForCriticalType(currentAlert.type)} size={24} />
              <h2 id={titleId} className={styles.title}>
                {label}
              </h2>
            </div>
            {queue.length > 1 ? (
              <span className={styles.queueBadge}>
                {t('alerts:takeover.queueCounter', {
                  index: formatCount(1, i18n.language),
                  total: formatCount(queue.length, i18n.language),
                })}
              </span>
            ) : null}
          </div>

          <dl id={descId} className={styles.meta}>
            {participant?.summary?.displayName ? (
              <>
                <dt>{t('alerts:takeover.sender')}</dt>
                <dd>
                  <bdi>{participant.summary.displayName}</bdi>
                </dd>
              </>
            ) : null}

            {team?.name ? (
              <>
                <dt>{t('alerts:takeover.team')}</dt>
                <dd>
                  <bdi>{team.name}</bdi>
                </dd>
              </>
            ) : null}

            <dt>{t('alerts:takeover.raisedAgo', { ago: formatAgo(elapsedMs, i18n.language) })}</dt>
            <dd>{formatAgo(elapsedMs, i18n.language)}</dd>

            {currentAlert.position ? (
              <>
                <dt>{t('alerts:takeover.position')}</dt>
                <dd className={styles.positionRow}>
                  <span className={styles.coords} dir="ltr">
                    {formatCoordinates(currentAlert.position.lat, currentAlert.position.lon)}
                  </span>
                  <button
                    type="button"
                    className={styles.focusButton}
                    onClick={() => handleFocus(currentAlert)}
                  >
                    {t('alerts:takeover.focusPosition')}
                  </button>
                </dd>
              </>
            ) : null}

            {battery !== undefined ? (
              <>
                <dt>{t('alerts:takeover.battery')}</dt>
                <dd>{formatPercent(battery, i18n.language)}</dd>
              </>
            ) : null}

            {currentAlert.text ? (
              <>
                <dt>{t('alerts:takeover.message')}</dt>
                <dd>
                  <bdi>{currentAlert.text}</bdi>
                </dd>
              </>
            ) : null}
          </dl>

          {currentAlert.type === 'subject-found' &&
          currentAlert.hasReportText &&
          canReadReportText ? (
            <div className={styles.reportTextBox}>
              <strong>{t('alerts:takeover.reportText')}</strong>
              {reportText !== undefined ? (
                <div>
                  <bdi>{reportText}</bdi>
                </div>
              ) : (
                <div>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={loadingReportForId === currentAlert.alertId}
                    aria-busy={loadingReportForId === currentAlert.alertId}
                    onClick={() => {
                      void handleLoadReportText(currentAlert);
                    }}
                  >
                    {loadingReportForId === currentAlert.alertId
                      ? t('alerts:takeover.loadingReportText')
                      : t('alerts:takeover.loadReportText')}
                  </button>
                </div>
              )}
            </div>
          ) : null}

          {errorMessage ? (
            <p className={styles.error} role="alert">
              {errorMessage}
            </p>
          ) : null}

          <div className={styles.actions}>
            {canAcknowledge ? (
              <button
                ref={ackButtonRef}
                type="button"
                className={styles.ackButton}
                disabled={submitting}
                aria-busy={submitting}
                onClick={() => {
                  void handleAcknowledge();
                }}
              >
                {submitting ? t('alerts:takeover.acknowledging') : t('alerts:takeover.acknowledge')}
              </button>
            ) : (
              <p className={styles.mutedHint}>{t('alerts:takeover.noAcknowledgePermission')}</p>
            )}
            {renderResolutionActions ? (
              renderResolutionActions(currentAlert)
            ) : (
              <AlertResolutionActions alert={currentAlert} />
            )}
          </div>
        </div>
      </div>
    );
  };

  return createPortal(<div className={styles.scrim}>{renderContent()}</div>, container);
}
