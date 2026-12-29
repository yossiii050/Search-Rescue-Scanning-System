import type { LogEntry } from '@sar/contracts';
import { useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { useHasCapability } from '../../auth';
import { describeCommandError, useCatalogs, useOperationsClient } from '../../commands';
import {
  selectIncident,
  selectLiveLogEntries,
  selectOperationsSnapshotCount,
  useIncidentSelector,
} from '../../incident-state';
import { D7_LOG_ENTRY_TYPES, V5_LOG_ENTRY_TYPES } from '../model/format-log-entry';
import { EMPTY_LOG_FILTERS, mergeLogEntries, type LogFilters } from '../model/log-merge';
import { LogEntryRow } from './log-entry-row';
import { LogManualEntryForm } from './log-manual-entry-form';
import styles from './event-log-panel.module.css';
import { EmptyState } from '../../../shared/ui';

const PAGE_LIMIT = 50;

export interface EventLogPanelProps {
  pickedLocation?: { lat: number; lon: number } | undefined;
  pickingOnMap?: boolean;
  onTogglePickOnMap?: (() => void) | undefined;
  onClearPickedLocation?: (() => void) | undefined;
}

function buildLogQuery(filters: LogFilters, beforeSeq?: number) {
  return {
    ...(filters.types.length > 0 ? { type: [...filters.types] } : {}),
    ...(filters.actor.trim() ? { actor: filters.actor.trim() } : {}),
    ...(filters.from ? { from: filters.from } : {}),
    ...(filters.to ? { to: filters.to } : {}),
    ...(beforeSeq !== undefined ? { beforeSeq } : {}),
    limit: PAGE_LIMIT,
  };
}

/**
 * Append-only incident event log panel (FR-901 to FR-905, ADR-0021, ICD-002 §5.11, ICD-004 §1.12).
 * Supports live updates without refresh, combinable type/actor/time filters, keyset paging,
 * manual entries with optional location/reference, and linked corrections.
 */
export function EventLogPanel({
  pickedLocation,
  pickingOnMap = false,
  onTogglePickOnMap,
  onClearPickedLocation,
}: EventLogPanelProps = {}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const headingId = useId();
  const actorFilterId = useId();
  const fromFilterId = useId();
  const toFilterId = useId();

  const incident = useIncidentSelector(selectIncident);
  const liveEntries = useIncidentSelector(selectLiveLogEntries);
  const snapshotCount = useIncidentSelector(selectOperationsSnapshotCount);
  const operations = useOperationsClient();
  const catalogs = useCatalogs();

  const scopeMode =
    incident?.mode === 'exercise' ? 'exercise' : incident?.mode === 'real' ? 'real' : undefined;
  const hasViewCap = useHasCapability('log.view', scopeMode);
  const hasWriteCap = useHasCapability('log.write', scopeMode);

  const [filters, setFilters] = useState<LogFilters>(EMPTY_LOG_FILTERS);
  const [loadedKey, setLoadedKey] = useState<string>('');
  const [loadedEntries, setLoadedEntries] = useState<LogEntry[]>([]);
  const [nextBeforeSeq, setNextBeforeSeq] = useState<number | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
  const [addingManual, setAddingManual] = useState(false);
  const [correctingId, setCorrectingId] = useState<string | undefined>(undefined);

  const incidentId = incident?.incidentId;
  const requestKey = `${incidentId ?? ''}:${snapshotCount}:${JSON.stringify(filters)}`;

  useEffect(() => {
    if (!incidentId || !hasViewCap || !operations || typeof operations.getLog !== 'function') {
      return;
    }
    const controller = new AbortController();
    operations
      .getLog(incidentId, buildLogQuery(filters), { signal: controller.signal })
      .then((page) => {
        if (controller.signal.aborted) return;
        setLoadedEntries(page.items);
        setNextBeforeSeq(page.nextBeforeSeq);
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
  }, [incidentId, hasViewCap, operations, filters, requestKey, t, language]);

  const entries = useMemo(
    () => mergeLogEntries(loadedEntries, liveEntries, filters),
    [loadedEntries, liveEntries, filters],
  );

  const entriesById = useMemo(
    () => new Map(entries.map((entry) => [entry.entryId, entry])),
    [entries],
  );

  const correctionsByTarget = useMemo(() => {
    const map = new Map<string, LogEntry[]>();
    for (const entry of entries) {
      if (!entry.correctsEntryId) continue;
      const existing = map.get(entry.correctsEntryId) ?? [];
      existing.push(entry);
      map.set(entry.correctsEntryId, existing);
    }
    return map;
  }, [entries]);

  if (!incident || !hasViewCap) return null;

  const isClosed = incident.state === 'closed';
  const canWrite = !isClosed && Boolean(operations) && hasWriteCap;
  const isLoading = Boolean(operations) && loadedKey !== requestKey;

  const availableTypes =
    catalogs.logEntryTypes.length > 0
      ? catalogs.logEntryTypes
      : [...D7_LOG_ENTRY_TYPES, ...V5_LOG_ENTRY_TYPES];
  const typeChipOptions = availableTypes.map((code) => ({
    code,
    label: codeLabel(t, 'logEntryTypes', code),
    active: filters.types.includes(code),
  }));

  const toggleTypeFilter = (code: string) => {
    setFilters((current) => ({
      ...current,
      types: current.types.includes(code)
        ? current.types.filter((item) => item !== code)
        : [...current.types, code],
    }));
  };

  const handleLoadOlder = async () => {
    if (!operations || nextBeforeSeq === undefined) return;
    setLoadingOlder(true);
    try {
      const page = await operations.getLog(
        incident.incidentId,
        buildLogQuery(filters, nextBeforeSeq),
      );
      setLoadedEntries((current) => [...current, ...page.items]);
      setNextBeforeSeq(page.nextBeforeSeq);
    } catch (error: unknown) {
      setErrorMessage(describeCommandError(error, t, language).message);
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleEntryCreated = (created: LogEntry) => {
    setLoadedEntries((current) =>
      current.some((e) => e.entryId === created.entryId) ? current : [created, ...current],
    );
  };

  return (
    <section className={styles.card} aria-labelledby={headingId}>
      <div className={styles.headerRow}>
        <h2 id={headingId} className={styles.heading}>
          {t('event-log:title')}
        </h2>
        {canWrite && !addingManual ? (
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => {
              setCorrectingId(undefined);
              setAddingManual(true);
            }}
          >
            {t('event-log:manual.addButton')}
          </button>
        ) : null}
      </div>

      {addingManual ? (
        <LogManualEntryForm
          incidentId={incident.incidentId}
          pickedLocation={pickedLocation}
          pickingOnMap={pickingOnMap}
          onTogglePickOnMap={onTogglePickOnMap}
          onClearPickedLocation={onClearPickedLocation}
          onCreated={(created) => {
            handleEntryCreated(created);
            setAddingManual(false);
          }}
          onCancel={() => {
            setAddingManual(false);
            onClearPickedLocation?.();
          }}
        />
      ) : null}

      <div className={styles.filtersBox} role="group" aria-label={t('event-log:filters.label')}>
        <div className={styles.typeChips}>
          {typeChipOptions.map((option) => (
            <button
              key={option.code}
              type="button"
              className={
                option.active ? `${styles.typeChip} ${styles.typeChipActive}` : styles.typeChip
              }
              aria-pressed={option.active}
              onClick={() => toggleTypeFilter(option.code)}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className={styles.filterRow}>
          <div className={styles.field}>
            <label htmlFor={actorFilterId} className={styles.label}>
              {t('event-log:filters.actor')}
            </label>
            <input
              id={actorFilterId}
              className={styles.input}
              type="text"
              value={filters.actor}
              onChange={(event) =>
                setFilters((current) => ({ ...current, actor: event.target.value }))
              }
            />
          </div>
          <div className={styles.field}>
            <label htmlFor={fromFilterId} className={styles.label}>
              {t('event-log:filters.from')}
            </label>
            <input
              id={fromFilterId}
              className={styles.input}
              type="text"
              value={filters.from}
              onChange={(event) =>
                setFilters((current) => ({ ...current, from: event.target.value }))
              }
            />
          </div>
          <div className={styles.field}>
            <label htmlFor={toFilterId} className={styles.label}>
              {t('event-log:filters.to')}
            </label>
            <input
              id={toFilterId}
              className={styles.input}
              type="text"
              value={filters.to}
              onChange={(event) =>
                setFilters((current) => ({ ...current, to: event.target.value }))
              }
            />
          </div>
        </div>

        {filters.types.length > 0 || filters.actor || filters.from || filters.to ? (
          <div>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setFilters(EMPTY_LOG_FILTERS)}
            >
              {t('event-log:filters.clear')}
            </button>
          </div>
        ) : null}
      </div>

      {errorMessage ? (
        <div role="alert" className={styles.alertError}>
          {errorMessage}
        </div>
      ) : null}

      {isLoading ? (
        <p className={styles.muted} role="status">
          {t('event-log:loading')}
        </p>
      ) : entries.length === 0 ? (
        <EmptyState>{t('event-log:empty')}</EmptyState>
      ) : (
        <ul className={styles.list}>
          {entries.map((entry) => (
            <LogEntryRow
              key={entry.entryId}
              incidentId={incident.incidentId}
              entry={entry}
              originalEntry={
                entry.correctsEntryId ? entriesById.get(entry.correctsEntryId) : undefined
              }
              corrections={correctionsByTarget.get(entry.entryId) ?? []}
              canWrite={canWrite}
              isCorrecting={correctingId === entry.entryId}
              onStartCorrect={() => {
                setAddingManual(false);
                setCorrectingId(entry.entryId);
              }}
              onCancelCorrect={() => setCorrectingId(undefined)}
              onCorrectionCreated={(created) => {
                handleEntryCreated(created);
                setCorrectingId(undefined);
              }}
            />
          ))}
        </ul>
      )}

      {nextBeforeSeq !== undefined ? (
        <div>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={handleLoadOlder}
            aria-busy={loadingOlder}
            disabled={loadingOlder}
          >
            {loadingOlder ? t('event-log:loading') : t('event-log:loadOlder')}
          </button>
        </div>
      ) : null}
    </section>
  );
}
