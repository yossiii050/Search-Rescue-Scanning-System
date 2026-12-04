import { ApiError, type OperationsApiClient } from '@sar/api-client';
import type { Alert } from '@sar/contracts';
import { defaultLanguage, namespaces, resources } from '@sar/i18n';
import { act, renderHook } from '@testing-library/react';
import i18next from 'i18next';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { createStaticIncidentStore } from '../../../test/static-incident-store';
import { CommandsProvider } from '../../commands';
import { IncidentStoreProvider } from '../../incident-state';
import { useAlertCommands } from './use-alert-commands';

const INCIDENT_ID = '11111111-1111-4111-8111-111111111111';

const SAMPLE_ALERT: Alert = {
  alertId: 'aaaa1111-1111-4111-8111-111111111111',
  incidentId: INCIDENT_ID,
  type: 'sos',
  level: 'critical',
  state: 'open',
  raisedAt: '2026-12-03T10:00:00.000Z',
  data: {},
  version: 3,
};

function createTestI18n(lang: string) {
  const instance = i18next.createInstance();
  void instance.init({
    resources,
    lng: lang,
    fallbackLng: defaultLanguage,
    ns: [...namespaces],
    defaultNS: 'common',
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return instance;
}

function createWrapper(
  operations: Partial<OperationsApiClient>,
  onResync: (stream: string) => void,
) {
  const i18n = createTestI18n('en');
  const baseStore = createStaticIncidentStore('exercise', INCIDENT_ID);
  const store = { ...baseStore, resync: onResync };

  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <I18nextProvider i18n={i18n}>
        <IncidentStoreProvider incidentStore={store}>
          <CommandsProvider operations={operations as OperationsApiClient}>
            {children}
          </CommandsProvider>
        </IncidentStoreProvider>
      </I18nextProvider>
    );
  };
}

describe('useAlertCommands (S7-20 AC 2, FR-709)', () => {
  it('passes expectedVersion to acknowledgeAlert and returns the updated alert', async () => {
    const updated: Alert = {
      ...SAMPLE_ALERT,
      acknowledgement: { by: 'op-1', at: '2026-12-03T10:01:00.000Z' },
      version: 4,
    };
    const acknowledgeAlert = vi.fn().mockResolvedValue(updated);
    const onResync = vi.fn();

    const { result } = renderHook(() => useAlertCommands(), {
      wrapper: createWrapper({ acknowledgeAlert }, onResync),
    });

    let returned: Alert | undefined;
    await act(async () => {
      returned = await result.current.acknowledgeAlert(SAMPLE_ALERT);
    });

    expect(acknowledgeAlert).toHaveBeenCalledWith(SAMPLE_ALERT.alertId, { expectedVersion: 3 });
    expect(returned).toEqual(updated);
    expect(result.current.errorMessage).toBeUndefined();
    expect(onResync).not.toHaveBeenCalled();
  });

  it('shows the standard conflict notice and resyncs operations on 409 concurrency.version-conflict', async () => {
    const conflictError = new ApiError(409, {
      type: 'about:blank',
      status: 409,
      reasonCode: 'concurrency.version-conflict',
      data: { currentVersion: 4, changedBy: 'Dana', changedAt: '2026-12-03T10:00:30.000Z' },
    });
    const resolveSos = vi.fn().mockRejectedValue(conflictError);
    const onResync = vi.fn();

    const { result } = renderHook(() => useAlertCommands(), {
      wrapper: createWrapper({ resolveSos }, onResync),
    });

    await act(async () => {
      await result.current.resolveSos(SAMPLE_ALERT, 'Reached and safe');
    });

    expect(resolveSos).toHaveBeenCalledWith(SAMPLE_ALERT.alertId, {
      note: 'Reached and safe',
      expectedVersion: 3,
    });
    expect(result.current.errorInfo?.isConflict).toBe(true);
    expect(result.current.errorMessage).toContain('Dana');
    expect(onResync).toHaveBeenCalledWith('operations');
  });

  it('resyncs operations on 409 alert.already-acknowledged', async () => {
    const alreadyAck = new ApiError(409, {
      type: 'about:blank',
      status: 409,
      reasonCode: 'alert.already-acknowledged',
    });
    const acknowledgeAlert = vi.fn().mockRejectedValue(alreadyAck);
    const onResync = vi.fn();

    const { result } = renderHook(() => useAlertCommands(), {
      wrapper: createWrapper({ acknowledgeAlert }, onResync),
    });

    await act(async () => {
      await result.current.acknowledgeAlert(SAMPLE_ALERT);
    });

    expect(result.current.errorInfo?.reasonCode).toBe('alert.already-acknowledged');
    expect(result.current.errorMessage).toBeTruthy();
    expect(onResync).toHaveBeenCalledWith('operations');
  });
});
