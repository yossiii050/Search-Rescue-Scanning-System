import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { IncidentSummary } from '@sar/contracts';
import { useHasCapability } from '../../auth';
import { describeCommandError, useOperationsClient } from '../../commands';
import { useIncidentResync } from '../../incident-state';
import styles from './incidents.module.css';

/**
 * The incident-wide disconnect (FR-1008, ICD-004 section 1.23): offered only with `incidents.killswitch`, on an open incident that is not
 * disconnected yet. It cannot be undone, so it is confirmed with the consequence spelled out.
 */
export function DisconnectControl({ incident }: { incident: IncidentSummary }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const operations = useOperationsClient();
  const resync = useIncidentResync();
  const scopeMode =
    incident.mode === 'exercise' ? 'exercise' : incident.mode === 'real' ? 'real' : undefined;
  const hasCapability = useHasCapability('incidents.killswitch', scopeMode);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  if (!operations || !hasCapability || incident.state === 'closed' || incident.disconnectedAt) {
    return null;
  }

  const disconnect = async () => {
    setErrorMessage(undefined);
    setSending(true);
    try {
      await operations.disconnectIncident(incident.incidentId, {
        expectedVersion: incident.version,
      });
      setConfirming(false);
    } catch (error: unknown) {
      const info = describeCommandError(error, t, language);
      setErrorMessage(info.message);
      if (info.isConflict) {
        setConfirming(false);
        resync('operations');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      {errorMessage ? (
        <div role="alert" className={styles.alertError}>
          {errorMessage}
        </div>
      ) : null}
      {confirming ? (
        <div
          className={styles.dialogPanel}
          role="group"
          aria-label={t('incidents:lifecycle.disconnect.title')}
        >
          <strong>{t('incidents:lifecycle.disconnect.title')}</strong>
          <p className={styles.alertError}>{t('incidents:lifecycle.disconnect.warning')}</p>
          <div className={styles.actionsRow}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => {
                setConfirming(false);
                setErrorMessage(undefined);
              }}
              disabled={sending}
            >
              {t('incidents:details.cancel')}
            </button>
            <button
              type="button"
              className={styles.dangerButton}
              onClick={disconnect}
              aria-busy={sending}
              disabled={sending}
            >
              {sending
                ? t('incidents:lifecycle.disconnect.submitting')
                : t('incidents:lifecycle.disconnect.confirm')}
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.inlineActions}>
          <button type="button" className={styles.dangerButton} onClick={() => setConfirming(true)}>
            {t('incidents:lifecycle.disconnect.button')}
          </button>
        </div>
      )}
    </>
  );
}
