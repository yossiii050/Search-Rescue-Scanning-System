import type { AccountabilityItem } from '@sar/contracts';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatCoordinates, formatDateTime } from '../../../shared/lib/format';
import { useHasCapability } from '../../auth';
import { describeCommandError, useOperationsClient } from '../../commands';
import { selectIncident, selectParticipants, useIncidentSelector } from '../../incident-state';
import styles from './incidents.module.css';

/**
 * Unaccounted participants list (FR-212, ICD-004 §1.11, D2). Joins each `AccountabilityItem`
 * with last known position and last update time from the telemetry snapshot in `incident-state`.
 */
export function AccountabilityPanel() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const headingId = useId();

  const incident = useIncidentSelector(selectIncident);
  const participants = useIncidentSelector(selectParticipants);
  const operations = useOperationsClient();

  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const hasViewCap = useHasCapability('accountability.view', scopeMode);

  const [refreshTick, setRefreshTick] = useState(0);
  const [loadedKey, setLoadedKey] = useState('');
  const [items, setItems] = useState<readonly AccountabilityItem[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const incidentId = incident?.incidentId;
  const requestKey = `${incidentId ?? ''}:${refreshTick}`;

  useEffect(() => {
    if (
      !incidentId ||
      !hasViewCap ||
      !operations ||
      typeof operations.getAccountability !== 'function'
    ) {
      return;
    }
    const controller = new AbortController();
    operations
      .getAccountability(incidentId, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setItems(res.items);
        setErrorMessage(undefined);
        setLoadedKey(requestKey);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setErrorMessage(describeCommandError(error, t, language).message);
        setLoadedKey(requestKey);
      });
    return () => {
      controller.abort();
    };
  }, [incidentId, hasViewCap, operations, requestKey, t, language]);

  if (!incident || !hasViewCap) return null;

  const isLoading = Boolean(operations) && loadedKey !== requestKey;
  const dash = t('incidents:details.none');

  const rows = items.map((item) => {
    const live = participants[item.participationId];
    const coords = live?.position ? formatCoordinates(live.position.lat, live.position.lon) : dash;
    const lastSeen = live?.lastDataReceivedAt
      ? formatDateTime(live.lastDataReceivedAt, language)
      : dash;
    return {
      item,
      stateLabel: codeLabel(t, 'state', item.state),
      phoneText: item.phone ?? dash,
      teamText: item.teamId ?? dash,
      coords,
      lastSeen,
    };
  });

  return (
    <section className={styles.panelCard} aria-labelledby={headingId}>
      <div className={styles.headerRow}>
        <h3 id={headingId} className={styles.panelHeading}>
          {t('incidents:lifecycle.accountability.title')}
        </h3>
        <button
          type="button"
          className={styles.secondaryButton}
          onClick={() => setRefreshTick((n) => n + 1)}
          disabled={isLoading}
        >
          {t('incidents:lifecycle.accountability.refresh')}
        </button>
      </div>

      {errorMessage ? (
        <div role="alert" className={styles.alertError}>
          {errorMessage}
        </div>
      ) : null}

      {isLoading ? (
        <p className={styles.muted} role="status">
          {t('incidents:lifecycle.accountability.loading')}
        </p>
      ) : rows.length === 0 ? (
        <p className={styles.muted}>{t('incidents:lifecycle.accountability.allAccounted')}</p>
      ) : (
        <ul className={styles.panelList}>
          {rows.map(({ item, stateLabel, phoneText, teamText, coords, lastSeen }) => (
            <li key={item.participationId} className={styles.panelListItem}>
              <div className={styles.headerRow}>
                <strong>
                  <bdi>{item.displayName}</bdi>
                </strong>
                <span className={styles.badge}>
                  {stateLabel}
                  {item.isSimulated
                    ? ` · ${t('incidents:lifecycle.accountability.simulated')}`
                    : ''}
                </span>
              </div>
              <dl className={styles.metaList}>
                <div className={styles.metaRow}>
                  <dt>{t('incidents:lifecycle.accountability.phone')}</dt>
                  <dd>
                    <bdi>{phoneText}</bdi>
                  </dd>
                </div>
                <div className={styles.metaRow}>
                  <dt>{t('incidents:lifecycle.accountability.team')}</dt>
                  <dd>{teamText}</dd>
                </div>
                <div className={styles.metaRow}>
                  <dt>{t('incidents:lifecycle.accountability.lastPosition')}</dt>
                  <dd className={styles.mono}>{coords}</dd>
                </div>
                <div className={styles.metaRow}>
                  <dt>{t('incidents:lifecycle.accountability.lastUpdate')}</dt>
                  <dd>{lastSeen}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
