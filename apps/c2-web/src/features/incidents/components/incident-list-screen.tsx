import type { IncidentListItem, IncidentSummary } from '@sar/contracts';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatDateTime } from '../../../shared/lib/format';
import { RequireCapability } from '../../auth';
import { describeCommandError, useCommandsClock, useOperationsClient } from '../../commands';
import { filterAndSortIncidents, type IncidentStateFilter } from '../model/incident-list';
import styles from './incidents.module.css';
import { NewIncidentDialog, type MapPickerRenderProps } from './new-incident-dialog';
import { Badge, EmptyState, StateBadge } from '../../../shared/ui';

/** Live refresh interval for the incident list (aligns with NFR-104 propagation budget). */
export const INCIDENT_LIST_POLL_MS = 5000;

export interface IncidentListScreenProps {
  renderMapPicker?: (props: MapPickerRenderProps) => ReactNode;
}

const FILTER_OPTIONS: readonly IncidentStateFilter[] = ['all', 'open', 'closed'];

/**
 * Incident list screen (FR-216): shows open and closed incidents with name, identifier, mode,
 * state, sub-status, start time, and active participant count, filterable by state, with live
 * polling and "New incident" gated by `incidents.create` (FR-201).
 * Does not render the EXERCISE banner (FR-217 AC 2).
 */
export function IncidentListScreen({ renderMapPicker }: IncidentListScreenProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const operations = useOperationsClient();
  const clock = useCommandsClock();
  const language = i18n.resolvedLanguage ?? i18n.language;

  const [stateFilter, setStateFilter] = useState<IncidentStateFilter>('all');
  const [items, setItems] = useState<IncidentListItem[]>([]);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showNewForm, setShowNewForm] = useState(false);

  useEffect(() => {
    if (!operations) return;
    let active = true;
    const controller = new AbortController();
    let cancelTimer: (() => void) | undefined;

    const fetchOnce = () => {
      const query = stateFilter === 'all' ? undefined : { state: stateFilter };
      operations
        .listIncidents(query, { signal: controller.signal })
        .then(
          (page) => {
            if (!active || controller.signal.aborted) return;
            setItems(page.items);
            setErrorMessage(null);
            setLoadedOnce(true);
          },
          (error: unknown) => {
            if (!active || controller.signal.aborted) return;
            setErrorMessage(describeCommandError(error, t, language).message);
            setLoadedOnce(true);
          },
        )
        .finally(() => {
          if (!active || controller.signal.aborted) return;
          cancelTimer = clock.setTimeout(() => {
            if (active) fetchOnce();
          }, INCIDENT_LIST_POLL_MS);
        });
    };

    fetchOnce();

    return () => {
      active = false;
      cancelTimer?.();
      controller.abort();
    };
  }, [operations, clock, stateFilter, t, language]);

  const loading = Boolean(operations) && !loadedOnce;
  const visibleItems = filterAndSortIncidents(items, stateFilter).map((item) => ({
    item,
    modeLabel: codeLabel(t, 'mode', item.incident.mode),
    stateLabel: codeLabel(t, 'state', item.incident.state),
    subStatusLabel: item.incident.subStatus
      ? codeLabel(t, 'subStatus', item.incident.subStatus)
      : undefined,
  }));

  const handleCreated = (created: IncidentSummary) => {
    setShowNewForm(false);
    void navigate(`/incidents/${encodeURIComponent(created.incidentId)}`);
  };

  return (
    <section className={styles.screen}>
      <div className={styles.headerRow}>
        <h1 className={styles.title}>{t('app-shell:home.title')}</h1>
        {operations ? (
          <RequireCapability capability="incidents.create" incidentMode="exercise">
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => {
                setShowNewForm((open) => !open);
              }}
            >
              {t('incidents:list.newButton')}
            </button>
          </RequireCapability>
        ) : null}
      </div>

      {showNewForm && operations ? (
        <NewIncidentDialog
          onCreated={handleCreated}
          onCancel={() => {
            setShowNewForm(false);
          }}
          {...(renderMapPicker ? { renderMapPicker } : {})}
        />
      ) : null}

      {!operations ? (
        <EmptyState>{t('app-shell:home.empty')}</EmptyState>
      ) : (
        <>
          <div className={styles.toolbar}>
            <div
              className={styles.filterGroup}
              role="group"
              aria-label={t('incidents:list.filterLabel')}
            >
              {FILTER_OPTIONS.map((option) => {
                const active = stateFilter === option;
                const label =
                  option === 'all'
                    ? t('incidents:list.filters.all')
                    : option === 'open'
                      ? t('incidents:list.filters.open')
                      : t('incidents:list.filters.closed');
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={active}
                    className={[styles.filterButton, active ? styles.filterButtonActive : '']
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => {
                      setStateFilter(option);
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {errorMessage ? (
            <div className={styles.alertError} role="alert">
              {errorMessage}
            </div>
          ) : null}

          {loading && visibleItems.length === 0 ? (
            <p className={styles.muted} role="status">
              {t('incidents:list.loading')}
            </p>
          ) : visibleItems.length === 0 ? (
            <EmptyState>{t('incidents:list.empty')}</EmptyState>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t('incidents:list.columns.name')}</th>
                    <th scope="col">{t('incidents:list.columns.id')}</th>
                    <th scope="col">{t('incidents:list.columns.mode')}</th>
                    <th scope="col">{t('incidents:list.columns.state')}</th>
                    <th scope="col">{t('incidents:list.columns.openedAt')}</th>
                    <th scope="col">{t('incidents:list.columns.activeParticipants')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map(({ item, modeLabel, stateLabel, subStatusLabel }) => {
                    const { incident } = item;
                    const isExercise = incident.mode === 'exercise';
                    return (
                      <tr key={incident.incidentId}>
                        <td data-label={t('incidents:list.columns.name')}>
                          <Link
                            className={styles.incidentLink}
                            to={`/incidents/${encodeURIComponent(incident.incidentId)}`}
                          >
                            <bdi>{incident.name}</bdi>
                          </Link>
                        </td>
                        <td data-label={t('incidents:list.columns.id')}>
                          <span className={styles.mono}>{incident.incidentId}</span>
                        </td>
                        <td data-label={t('incidents:list.columns.mode')}>
                          <Badge tone={isExercise ? 'warning' : 'neutral'}>{modeLabel}</Badge>
                        </td>
                        <td data-label={t('incidents:list.columns.state')}>
                          <StateBadge code={item.incident.state} label={stateLabel} />
                          {subStatusLabel ? (
                            <span className={[styles.badge, styles.badgeSubStatus].join(' ')}>
                              {subStatusLabel}
                            </span>
                          ) : null}
                        </td>
                        <td data-label={t('incidents:list.columns.openedAt')}>
                          {formatDateTime(item.openedAt, language)}
                        </td>
                        <td data-label={t('incidents:list.columns.activeParticipants')}>
                          {item.activeParticipantCount}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
