import type { AlertsSummaryItem } from '@sar/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CancelTimer } from '../../../shared/lib/clock';
import { describeCommandError, useCommandsClock, useOperationsClient } from '../../commands';
import { selectAlertsSummaryHintCount, useIncidentSelector } from '../../incident-state';
import { selectOtherIncidentsSummary } from '../model/alerts-summary';

/** Minimum interval between `GET /v1/c2/alerts/summary` reloads (ICD-002 §5.16, S7-20 AC 3). */
export const ALERTS_SUMMARY_MIN_INTERVAL_MS = 1_000;

export interface UseAlertsSummaryOptions {
  /** Currently viewed incident id; excluded from `otherIncidents` (FR-710 AC 1). */
  currentIncidentId?: string | undefined;
  /** Live hub connection status; transitioning to `'connected'` triggers a reload (ICD-002 §5.16). */
  connectionStatus?: string | undefined;
  /** Disable loading (e.g., when no operations client or user lacks `c2.view`). */
  enabled?: boolean | undefined;
}

export interface UseAlertsSummaryResult {
  readonly items: readonly AlertsSummaryItem[];
  readonly otherIncidents: readonly AlertsSummaryItem[];
  readonly totalOtherUnacknowledgedCritical: number;
  readonly loading: boolean;
  readonly errorMessage: string | undefined;
  reload(): void;
}

/**
 * Loads `GET /v1/c2/alerts/summary` on mount, on `alerts.summary-changed.v1` control hints, and on
 * hub reconnection, throttled to at most once per second using the injected clock (ICD-002 §5.16,
 * FR-710, S7-20 AC 3).
 */
export function useAlertsSummary(options: UseAlertsSummaryOptions = {}): UseAlertsSummaryResult {
  const { currentIncidentId, connectionStatus, enabled = true } = options;
  const { t, i18n } = useTranslation();
  const operations = useOperationsClient();
  const clock = useCommandsClock();
  const hintCount = useIncidentSelector(selectAlertsSummaryHintCount);

  const [items, setItems] = useState<readonly AlertsSummaryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const lastFetchAtRef = useRef<number | undefined>(undefined);
  const pendingTimerRef = useRef<CancelTimer | undefined>(undefined);
  const abortRef = useRef<AbortController | undefined>(undefined);
  const prevConnectionRef = useRef<string | undefined>(connectionStatus);
  const mountedRef = useRef(true);

  const executeFetch = useCallback(() => {
    if (!enabled || !operations || typeof operations.getAlertsSummary !== 'function') return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    lastFetchAtRef.current = clock.now();
    setLoading(true);
    setErrorMessage(undefined);

    operations
      .getAlertsSummary({ signal: controller.signal })
      .then((result) => {
        if (!mountedRef.current || controller.signal.aborted) return;
        setItems(result.items);
      })
      .catch((error: unknown) => {
        if (!mountedRef.current || controller.signal.aborted) return;
        setErrorMessage(describeCommandError(error, t, i18n.language).message);
      })
      .finally(() => {
        if (!mountedRef.current || controller.signal.aborted) return;
        setLoading(false);
      });
  }, [clock, enabled, i18n.language, operations, t]);

  const scheduleFetch = useCallback(() => {
    if (!enabled || !operations) return;
    const now = clock.now();
    const last = lastFetchAtRef.current;
    if (last === undefined || now - last >= ALERTS_SUMMARY_MIN_INTERVAL_MS) {
      pendingTimerRef.current?.();
      pendingTimerRef.current = undefined;
      executeFetch();
      return;
    }
    if (pendingTimerRef.current) return; // already scheduled for the end of this 1 s window
    const remaining = ALERTS_SUMMARY_MIN_INTERVAL_MS - (now - last);
    pendingTimerRef.current = clock.setTimeout(() => {
      pendingTimerRef.current = undefined;
      executeFetch();
    }, remaining);
  }, [clock, enabled, executeFetch, operations]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingTimerRef.current?.();
      pendingTimerRef.current = undefined;
      abortRef.current?.abort();
    };
  }, []);

  // Load on mount and whenever an `alerts.summary-changed.v1` hint arrives.
  useEffect(() => {
    if (!enabled || !operations) return;
    scheduleFetch();
  }, [enabled, hintCount, operations, scheduleFetch]);

  // Reload on reconnect (transition into 'connected' from another state).
  useEffect(() => {
    const prev = prevConnectionRef.current;
    prevConnectionRef.current = connectionStatus;
    if (!enabled || !operations) return;
    if (connectionStatus === 'connected' && prev !== undefined && prev !== 'connected') {
      scheduleFetch();
    }
  }, [connectionStatus, enabled, operations, scheduleFetch]);

  const summary = useMemo(
    () => selectOtherIncidentsSummary(items, currentIncidentId),
    [currentIncidentId, items],
  );

  return {
    items,
    otherIncidents: summary.items,
    totalOtherUnacknowledgedCritical: summary.totalUnacknowledgedCritical,
    loading,
    errorMessage,
    reload: scheduleFetch,
  };
}
