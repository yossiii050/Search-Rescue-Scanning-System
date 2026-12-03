import type { Alert, AlertReportText, Broadcast, SendBroadcastRequest } from '@sar/contracts';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { describeCommandError, useOperationsClient } from '../../commands';
import { useIncidentResync } from '../../incident-state';

type AlertCommandError = ReturnType<typeof describeCommandError>;

export interface UseAlertCommandsResult {
  readonly submitting: boolean;
  readonly errorMessage: string | undefined;
  readonly errorInfo: AlertCommandError | undefined;
  clearError(): void;
  acknowledgeAlert(alert: Alert): Promise<Alert | undefined>;
  handleAlert(alert: Alert, note?: string): Promise<Alert | undefined>;
  resolveSos(alert: Alert, note: string): Promise<Alert | undefined>;
  verifySubjectFound(
    alert: Alert,
    decision: 'verified' | 'rejected',
    reason?: string,
  ): Promise<Alert | undefined>;
  getAlertReportText(alertId: string): Promise<AlertReportText | undefined>;
  sendBroadcast(incidentId: string, body: SendBroadcastRequest): Promise<Broadcast | undefined>;
}

/**
 * Wraps the generated operations alert and broadcast commands with optimistic concurrency
 * (`expectedVersion`) and standard 409 conflict handling + operations resync (ADR-0015, FR-709).
 */
export function useAlertCommands(): UseAlertCommandsResult {
  const { t, i18n } = useTranslation();
  const operations = useOperationsClient();
  const resync = useIncidentResync();
  const [submitting, setSubmitting] = useState(false);
  const [errorInfo, setErrorInfo] = useState<AlertCommandError | undefined>(undefined);

  const clearError = useCallback(() => {
    setErrorInfo(undefined);
  }, []);

  const run = useCallback(
    async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
      setErrorInfo(undefined);
      setSubmitting(true);
      try {
        return await fn();
      } catch (error: unknown) {
        const info = describeCommandError(error, t, i18n.language);
        setErrorInfo(info);
        if (info.isConflict || info.reasonCode === 'alert.already-acknowledged') {
          resync('operations');
        }
        return undefined;
      } finally {
        setSubmitting(false);
      }
    },
    [i18n.language, resync, t],
  );

  const acknowledgeAlert = useCallback(
    async (alert: Alert): Promise<Alert | undefined> => {
      if (!operations) return undefined;
      return run(() =>
        operations.acknowledgeAlert(alert.alertId, { expectedVersion: alert.version }),
      );
    },
    [operations, run],
  );

  const handleAlert = useCallback(
    async (alert: Alert, note?: string): Promise<Alert | undefined> => {
      if (!operations) return undefined;
      return run(() =>
        operations.handleAlert(alert.alertId, {
          ...(note !== undefined && note.trim().length > 0 ? { note: note.trim() } : {}),
          expectedVersion: alert.version,
        }),
      );
    },
    [operations, run],
  );

  const resolveSos = useCallback(
    async (alert: Alert, note: string): Promise<Alert | undefined> => {
      if (!operations) return undefined;
      return run(() =>
        operations.resolveSos(alert.alertId, {
          note: note.trim(),
          expectedVersion: alert.version,
        }),
      );
    },
    [operations, run],
  );

  const verifySubjectFound = useCallback(
    async (
      alert: Alert,
      decision: 'verified' | 'rejected',
      reason?: string,
    ): Promise<Alert | undefined> => {
      if (!operations) return undefined;
      return run(() =>
        operations.verifySubjectFound(alert.alertId, {
          decision,
          ...(reason !== undefined && reason.trim().length > 0 ? { reason: reason.trim() } : {}),
          expectedVersion: alert.version,
        }),
      );
    },
    [operations, run],
  );

  const getAlertReportText = useCallback(
    async (alertId: string): Promise<AlertReportText | undefined> => {
      if (!operations) return undefined;
      return run(() => operations.getAlertReportText(alertId));
    },
    [operations, run],
  );

  const sendBroadcast = useCallback(
    async (incidentId: string, body: SendBroadcastRequest): Promise<Broadcast | undefined> => {
      if (!operations) return undefined;
      return run(() => operations.sendBroadcast(incidentId, body));
    },
    [operations, run],
  );

  return {
    submitting,
    errorMessage: errorInfo?.message,
    errorInfo,
    clearError,
    acknowledgeAlert,
    handleAlert,
    resolveSos,
    verifySubjectFound,
    getAlertReportText,
    sendBroadcast,
  };
}
