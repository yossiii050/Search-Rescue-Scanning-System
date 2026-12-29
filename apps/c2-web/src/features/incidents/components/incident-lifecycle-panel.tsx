import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { useHasCapability } from '../../auth';
import { describeCommandError, useOperationsClient } from '../../commands';
import { selectIncident, useIncidentResync, useIncidentSelector } from '../../incident-state';
import { AccountabilityPanel } from './accountability-panel';
import { CloseIncidentDialog } from './close-incident-dialog';
import { DisconnectControl } from './disconnect-control';
import styles from './incidents.module.css';
import { EmptyState, StateBadge } from '../../../shared/ui';

export interface IncidentLifecyclePanelProps {
  /** Opens the end-search confirmation when triggered from another panel (e.g. all subjects resolved). */
  endSearchRequested?: boolean;
  onDismissEndSearchRequest?: (() => void) | undefined;
}

/**
 * Incident lifecycle controls: state/subStatus badges, closed read-only banner (FR-214),
 * End Search confirmation (FR-211), Accountability list (FR-212), and Close Incident dialog (FR-213).
 */
export function IncidentLifecyclePanel({
  endSearchRequested = false,
  onDismissEndSearchRequest,
}: IncidentLifecyclePanelProps = {}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const headingId = useId();

  const incident = useIncidentSelector(selectIncident);
  const resync = useIncidentResync();
  const operations = useOperationsClient();

  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const hasEndSearchCap = useHasCapability('incidents.endsearch', scopeMode);
  const hasCloseCap = useHasCapability('incidents.close', scopeMode);

  const [confirmEndSearch, setConfirmEndSearch] = useState(false);
  const [endingSearch, setEndingSearch] = useState(false);
  const [showCloseDialog, setShowCloseDialog] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  if (!incident) return null;

  const isClosed = incident.state === 'closed';
  const isDemobilizing = incident.subStatus === 'demobilizing';
  const canEndSearch = !isClosed && !isDemobilizing && Boolean(operations) && hasEndSearchCap;
  const canClose = !isClosed && Boolean(operations) && hasCloseCap;
  const endSearchOpen = canEndSearch && (confirmEndSearch || endSearchRequested);

  const stateLabel = codeLabel(t, 'state', incident.state);
  const subStatusLabel = incident.subStatus
    ? codeLabel(t, 'subStatus', incident.subStatus)
    : undefined;

  const closeEndSearchPrompt = () => {
    setConfirmEndSearch(false);
    onDismissEndSearchRequest?.();
  };

  const handleEndSearch = async () => {
    if (!operations) return;
    setErrorMessage(undefined);
    setEndingSearch(true);
    try {
      await operations.endSearch(incident.incidentId, { expectedVersion: incident.version });
      closeEndSearchPrompt();
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      setErrorMessage(info.message);
      if (info.isConflict) {
        closeEndSearchPrompt();
        resync('operations');
      }
    } finally {
      setEndingSearch(false);
    }
  };

  return (
    <section className={styles.panelCard} aria-labelledby={headingId}>
      <div className={styles.headerRow}>
        <h2 id={headingId} className={styles.panelHeading}>
          {t('incidents:lifecycle.title')}
        </h2>
        <div>
          <StateBadge code={incident.state} label={stateLabel} />
          {subStatusLabel ? (
            <span className={`${styles.badge} ${styles.badgeSubStatus}`}>{subStatusLabel}</span>
          ) : null}
        </div>
      </div>

      {isClosed ? (
        <p className={styles.badge} role="status">
          {t('incidents:lifecycle.closedReadOnly')}
        </p>
      ) : null}

      {errorMessage ? (
        <div role="alert" className={styles.alertError}>
          {errorMessage}
        </div>
      ) : null}

      {!isClosed && (canEndSearch || canClose) ? (
        <div className={styles.inlineActions}>
          {canEndSearch && !endSearchOpen ? (
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => {
                setShowCloseDialog(false);
                setErrorMessage(undefined);
                setConfirmEndSearch(true);
              }}
            >
              {t('incidents:lifecycle.endSearch.button')}
            </button>
          ) : null}
          {canClose && !showCloseDialog ? (
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => {
                closeEndSearchPrompt();
                setErrorMessage(undefined);
                setShowCloseDialog(true);
              }}
            >
              {t('incidents:lifecycle.close.button')}
            </button>
          ) : null}
        </div>
      ) : null}

      {endSearchOpen ? (
        <div
          className={styles.dialogPanel}
          role="group"
          aria-label={t('incidents:lifecycle.endSearch.title')}
        >
          <strong>{t('incidents:lifecycle.endSearch.title')}</strong>
          <EmptyState>{t('incidents:lifecycle.endSearch.warning')}</EmptyState>
          <div className={styles.actionsRow}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={closeEndSearchPrompt}
              disabled={endingSearch}
            >
              {t('incidents:details.cancel')}
            </button>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={handleEndSearch}
              aria-busy={endingSearch}
              disabled={endingSearch}
            >
              {endingSearch
                ? t('incidents:lifecycle.endSearch.submitting')
                : t('incidents:lifecycle.endSearch.confirm')}
            </button>
          </div>
        </div>
      ) : null}

      {showCloseDialog && canClose ? (
        <CloseIncidentDialog
          incident={incident}
          onClosed={() => setShowCloseDialog(false)}
          onCancel={() => setShowCloseDialog(false)}
        />
      ) : null}

      <DisconnectControl incident={incident} />

      {!isClosed ? <AccountabilityPanel /> : null}
    </section>
  );
}
