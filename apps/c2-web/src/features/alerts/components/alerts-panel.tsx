import type { Alert } from '@sar/contracts';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatAgo } from '../../../shared/lib/format';
import { useNow } from '../../../shared/lib/use-now';
import { Icon } from '../../../shared/ui';
import { participantTarget, pointTarget, useUiActions } from '../../../shared/ui-state/ui-state';
import { useHasCapability } from '../../auth';
import {
  selectOpenCriticalAlerts,
  selectOpenWarnings,
  selectParticipants,
  selectTeams,
  useIncidentSelector,
} from '../../incident-state';
import { useAlertCommands } from '../hooks/use-alert-commands';
import { useContactPhones } from '../hooks/use-contact-phones';
import { getAlertTypeLabel } from '../model/alert-labels';
import { AlertResolutionActions } from './alert-resolution-actions';
import { AfterEndNote } from './after-end-note';
import { AlertTexts } from './alert-texts';
import { ReportText } from './report-text';
import { CriticalBroadcastPanel } from './critical-broadcast-panel';
import styles from './alerts-panel.module.css';

export interface AlertsPanelProps {
  /** Optional resolution controls rendered on open Critical alerts (S7-23). */
  renderCriticalActions?: (alert: Alert) => ReactNode;
  /** Optional broadcast section rendered inside the Alerts view (S7-25). */
  broadcastSection?: ReactNode;
  /** Optional override for focusing an alert position on the map. */
  onFocusAlert?: (alert: Alert) => void;
}

/**
 * Alerts side-panel view: open Critical alerts (awaiting resolution), open Warnings newest first
 * with "Mark handled" (FR-803), and the Critical broadcast section (S7-25).
 */
export function AlertsPanel({
  renderCriticalActions,
  broadcastSection,
  onFocusAlert,
}: AlertsPanelProps) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const { focus } = useUiActions();
  const canHandle = useHasCapability('alerts.acknowledge');

  const openCritical = useIncidentSelector(selectOpenCriticalAlerts);
  const openWarnings = useIncidentSelector(selectOpenWarnings);
  const participants = useIncidentSelector(selectParticipants);
  const teams = useIncidentSelector(selectTeams);
  const phones = useContactPhones(openWarnings);

  const { submitting, errorMessage, handleAlert } = useAlertCommands();
  const [handlingId, setHandlingId] = useState<string | undefined>(undefined);
  const [handledNotice, setHandledNotice] = useState<string | undefined>(undefined);

  const onMarkHandled = async (alert: Alert) => {
    setHandledNotice(undefined);
    setHandlingId(alert.alertId);
    const updated = await handleAlert(alert);
    setHandlingId(undefined);
    if (updated) {
      const actor = updated.resolution?.by;
      setHandledNotice(
        actor ? t('alerts:panel.handledBy', { actor }) : t('alerts:panel.handledNotice'),
      );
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

  const renderSubjectMeta = (alert: Alert) => {
    const participantName = alert.participationId
      ? participants[alert.participationId]?.summary?.displayName
      : undefined;
    const teamName = alert.teamId ? teams[alert.teamId]?.name : undefined;
    if (!participantName && !teamName) return null;
    return (
      <div className={styles.meta}>
        {participantName ? <bdi>{participantName}</bdi> : null}
        {teamName ? <bdi>{teamName}</bdi> : null}
      </div>
    );
  };

  const renderPhone = (alert: Alert) => {
    const phone =
      alert.type === 'lost-contact' && alert.participationId
        ? phones.get(alert.participationId)
        : undefined;
    if (!phone) return null;
    return (
      <div className={styles.meta}>
        <span>{t('alerts:panel.phone')}</span>
        <a href={`tel:${phone}`} dir="ltr">
          {phone}
        </a>
      </div>
    );
  };

  return (
    <div className={styles.panel}>
      {handledNotice ? (
        <p className={styles.notice} role="status">
          {handledNotice}
        </p>
      ) : null}

      {errorMessage ? (
        <p className={styles.error} role="alert">
          {errorMessage}
        </p>
      ) : null}

      {openCritical.length > 0 ? (
        <section className={styles.section} aria-label={t('alerts:panel.criticalHeading')}>
          <h3 className={styles.heading}>{t('alerts:panel.criticalHeading')}</h3>
          <ul className={styles.list}>
            {openCritical.map((alert) => {
              const raisedMs = Date.parse(alert.raisedAt);
              const elapsedMs = Number.isNaN(raisedMs) ? 0 : Math.max(0, now - raisedMs);
              return (
                <li key={alert.alertId} className={`${styles.card} ${styles.cardCritical}`}>
                  <div className={styles.cardHeader}>
                    <span className={styles.cardTitle}>
                      <span className={styles.iconCritical}>
                        <Icon name="alert-octagon" size={18} />
                      </span>
                      <span>{getAlertTypeLabel(t, alert.type, alert.level)}</span>
                    </span>
                    <span className={styles.time}>{formatAgo(elapsedMs, i18n.language)}</span>
                  </div>
                  {renderSubjectMeta(alert)}
                  <AfterEndNote alert={alert} />
                  <div className={styles.text}>
                    <AlertTexts alert={alert} />
                  </div>
                  <ReportText alert={alert} />
                  <div className={styles.meta}>
                    <span>
                      {alert.acknowledgement
                        ? t('alerts:takeover.acknowledgedBy', { actor: alert.acknowledgement.by })
                        : t('alerts:panel.unacknowledged')}
                    </span>
                  </div>
                  <div className={styles.cardActions}>
                    {alert.position || alert.participationId ? (
                      <button
                        type="button"
                        className={styles.actionButton}
                        onClick={() => handleFocus(alert)}
                      >
                        {t('alerts:panel.focus')}
                      </button>
                    ) : null}
                    {renderCriticalActions ? (
                      renderCriticalActions(alert)
                    ) : (
                      <AlertResolutionActions alert={alert} />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className={styles.section} aria-label={t('alerts:panel.warningsHeading')}>
        <h3 className={styles.heading}>{t('alerts:panel.warningsHeading')}</h3>
        {openWarnings.length === 0 ? (
          <p className={styles.empty}>{t('alerts:panel.warningsEmpty')}</p>
        ) : (
          <ul className={styles.list}>
            {openWarnings.map((alert) => {
              const raisedMs = Date.parse(alert.raisedAt);
              const elapsedMs = Number.isNaN(raisedMs) ? 0 : Math.max(0, now - raisedMs);
              const isHandling = submitting && handlingId === alert.alertId;
              return (
                <li key={alert.alertId} className={styles.card}>
                  <div className={styles.cardHeader}>
                    <span className={styles.cardTitle}>
                      <span className={styles.iconWarning}>
                        <Icon name="alert-triangle" size={18} />
                      </span>
                      <span>{getAlertTypeLabel(t, alert.type, alert.level)}</span>
                    </span>
                    <span className={styles.time}>{formatAgo(elapsedMs, i18n.language)}</span>
                  </div>
                  {renderSubjectMeta(alert)}
                  {renderPhone(alert)}
                  <div className={styles.cardActions}>
                    {alert.position || alert.participationId ? (
                      <button
                        type="button"
                        className={styles.actionButton}
                        onClick={() => handleFocus(alert)}
                      >
                        {t('alerts:panel.focus')}
                      </button>
                    ) : null}
                    {canHandle ? (
                      <button
                        type="button"
                        className={styles.actionButton}
                        disabled={submitting}
                        aria-busy={isHandling}
                        onClick={() => {
                          void onMarkHandled(alert);
                        }}
                      >
                        {isHandling ? t('alerts:panel.handling') : t('alerts:panel.markHandled')}
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {broadcastSection ?? <CriticalBroadcastPanel />}
    </div>
  );
}
