import type { AccountabilityItem } from '@sar/contracts';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatCoordinates, formatDateTime } from '../../../shared/lib/format';
import { useHasCapability } from '../../auth';
import { describeCommandError, useOperationsClient } from '../../commands';
import {
  selectIncident,
  selectParticipants,
  selectTeams,
  useIncidentSelector,
} from '../../incident-state';
import { AccountabilityMarkForm } from './accountability-mark-form';
import styles from './incidents.module.css';
import { EmptyState, StateBadge } from '../../../shared/ui';

/** Well inside the 10 s within which a block shows (FR-113 AC 4, NFR-104). */
const POLL_MS = 5_000;

/**
 * Unaccounted participants list (FR-212, ICD-004 §1.11 & §1.14, S6-23). Joins each
 * `AccountabilityItem` with team names, last known position, and last update time from
 * `incident-state`, and allows marking `removed` participants accounted for behind
 * `participants.remove`.
 */
export function AccountabilityPanel() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const headingId = useId();

  const incident = useIncidentSelector(selectIncident);
  const participants = useIncidentSelector(selectParticipants);
  const teams = useIncidentSelector(selectTeams);
  const operations = useOperationsClient();

  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const hasViewCap = useHasCapability('accountability.view', scopeMode);
  const hasRemoveCap = useHasCapability('participants.remove', scopeMode);

  const [refreshTick, setRefreshTick] = useState(0);
  // A block changes no participation, so the list is also read again on a timer, without the loading state.
  const [pollTick, setPollTick] = useState(0);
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
  }, [incidentId, hasViewCap, operations, requestKey, pollTick, t, language]);

  useEffect(() => {
    const timer = window.setInterval(() => setPollTick((n) => n + 1), POLL_MS);
    return () => window.clearInterval(timer);
  }, []);

  if (!incident || !hasViewCap) return null;

  const isClosed = incident.state === 'closed';
  const canMarkAccountedFor = !isClosed && hasRemoveCap && Boolean(operations);
  const isLoading = Boolean(operations) && loadedKey !== requestKey;
  const dash = t('incidents:details.none');

  const rows = items.map((item) => {
    const live = participants[item.participationId];
    const coords = live?.position ? formatCoordinates(live.position.lat, live.position.lon) : dash;
    const lastSeen = live?.lastDataReceivedAt
      ? formatDateTime(live.lastDataReceivedAt, language)
      : dash;
    const resolvedTeamId = item.teamId ?? live?.summary?.teamId;
    const teamText = resolvedTeamId ? (teams[resolvedTeamId]?.name ?? resolvedTeamId) : dash;
    return {
      item,
      stateLabel: codeLabel(t, 'state', item.state),
      phoneText: item.phone ?? dash,
      teamText,
      coords,
      lastSeen,
      version: live?.summary?.version ?? 1,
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
        <EmptyState>{t('incidents:lifecycle.accountability.allAccounted')}</EmptyState>
      ) : (
        <ul className={styles.panelList}>
          {rows.map(({ item, stateLabel, phoneText, teamText, coords, lastSeen, version }) => (
            <li key={item.participationId} className={styles.panelListItem}>
              <div className={styles.headerRow}>
                <strong>
                  <bdi>{item.displayName}</bdi>
                </strong>
                <StateBadge
                  code={item.state}
                  label={
                    item.isSimulated
                      ? `${stateLabel} · ${t('incidents:lifecycle.accountability.simulated')}`
                      : stateLabel
                  }
                />
              </div>
              {item.blocked ? (
                <p className={styles.alertError}>
                  {t('incidents:lifecycle.accountability.blocked')}
                </p>
              ) : null}
              <dl className={styles.metaList}>
                <div className={styles.metaRow}>
                  <dt>{t('incidents:lifecycle.accountability.phone')}</dt>
                  <dd>
                    <bdi>{phoneText}</bdi>
                  </dd>
                </div>
                <div className={styles.metaRow}>
                  <dt>{t('incidents:lifecycle.accountability.team')}</dt>
                  <dd>
                    <bdi>{teamText}</bdi>
                  </dd>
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
              {canMarkAccountedFor && (item.state === 'removed' || item.blocked) ? (
                <AccountabilityMarkForm
                  participationId={item.participationId}
                  expectedVersion={version}
                  onMarked={() => setRefreshTick((n) => n + 1)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
