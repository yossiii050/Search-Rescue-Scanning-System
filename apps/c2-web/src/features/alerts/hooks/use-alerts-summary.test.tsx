import type { OperationsApiClient } from '@sar/api-client';
import { defaultLanguage, namespaces, resources } from '@sar/i18n';
import { act, renderHook } from '@testing-library/react';
import i18next from 'i18next';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { createControllableFeed, flush } from '../../../test/controllable-feed';
import { createManualClock } from '../../../test/manual-clock';
import { CommandsProvider } from '../../commands';
import { createIncidentStore, IncidentStoreProvider } from '../../incident-state';
import { ALERTS_SUMMARY_MIN_INTERVAL_MS, useAlertsSummary } from './use-alerts-summary';

const INCIDENT_A = '11111111-1111-4111-8111-111111111111';
const INCIDENT_B = '22222222-2222-4222-8222-222222222222';
const INCIDENT_C = '33333333-3333-4333-8333-333333333333';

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

describe('useAlertsSummary (ICD-002 §5.16, FR-710, S7-20 AC 3)', () => {
  it('loads on mount, throttles hint bursts to at most once per second, and excludes the current incident', async () => {
    const clock = createManualClock(10_000);
    const feed = createControllableFeed({
      info: { incidentId: INCIDENT_A, streams: ['operations'] },
    });
    const store = createIncidentStore(feed);
    store.start();
    await flush();

    const getAlertsSummary = vi.fn().mockResolvedValue({
      items: [
        { incidentId: INCIDENT_A, unacknowledgedCritical: 2 },
        { incidentId: INCIDENT_B, unacknowledgedCritical: 1 },
        { incidentId: INCIDENT_C, unacknowledgedCritical: 3 },
      ],
    });

    const i18n = createTestI18n('en');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <I18nextProvider i18n={i18n}>
        <IncidentStoreProvider incidentStore={store}>
          <CommandsProvider
            operations={{ getAlertsSummary } as unknown as OperationsApiClient}
            clock={clock}
          >
            {children}
          </CommandsProvider>
        </IncidentStoreProvider>
      </I18nextProvider>
    );

    const { result, unmount } = renderHook(
      () => useAlertsSummary({ currentIncidentId: INCIDENT_A, connectionStatus: 'connected' }),
      { wrapper },
    );

    await act(async () => {
      await flush();
    });

    // Initial mount fetch
    expect(getAlertsSummary).toHaveBeenCalledTimes(1);
    expect(result.current.otherIncidents.map((i) => i.incidentId)).toEqual([
      INCIDENT_B,
      INCIDENT_C,
    ]);
    expect(result.current.totalOtherUnacknowledgedCritical).toBe(4);

    // Emit 5 hints within 500 ms -> must NOT trigger immediate second fetch
    for (let i = 0; i < 5; i += 1) {
      act(() => {
        clock.advance(100);
        feed.emit({
          type: 'alerts.summary-changed.v1',
          incidentId: INCIDENT_B,
          stream: 'control',
          time: '2026-12-03T10:00:01.000Z',
          data: { incidentId: INCIDENT_B },
        });
      });
    }
    expect(getAlertsSummary).toHaveBeenCalledTimes(1);

    // Advance past the 1 s window -> exactly one trailing fetch runs
    await act(async () => {
      clock.advance(ALERTS_SUMMARY_MIN_INTERVAL_MS);
      await flush();
    });
    expect(getAlertsSummary).toHaveBeenCalledTimes(2);

    unmount();
    store.stop();
  });

  it('reloads when the hub connection transitions back to connected', async () => {
    const clock = createManualClock(20_000);
    const feed = createControllableFeed({
      info: { incidentId: INCIDENT_A, streams: ['operations'] },
    });
    const store = createIncidentStore(feed);
    store.start();
    await flush();

    const getAlertsSummary = vi.fn().mockResolvedValue({ items: [] });
    const operations = { getAlertsSummary } as unknown as OperationsApiClient;
    const i18n = createTestI18n('en');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <I18nextProvider i18n={i18n}>
        <IncidentStoreProvider incidentStore={store}>
          <CommandsProvider operations={operations} clock={clock}>
            {children}
          </CommandsProvider>
        </IncidentStoreProvider>
      </I18nextProvider>
    );

    const { rerender, unmount } = renderHook(
      ({ status }: { status: string }) =>
        useAlertsSummary({ currentIncidentId: INCIDENT_A, connectionStatus: status }),
      { initialProps: { status: 'connected' }, wrapper },
    );

    await act(async () => {
      await flush();
    });
    expect(getAlertsSummary).toHaveBeenCalledTimes(1);

    // Disconnect, then reconnect after 2 s
    clock.advance(2_000);
    rerender({ status: 'reconnecting' });
    expect(getAlertsSummary).toHaveBeenCalledTimes(1);

    rerender({ status: 'connected' });
    await act(async () => {
      await flush();
    });
    expect(getAlertsSummary).toHaveBeenCalledTimes(2);

    unmount();
    store.stop();
  });
});
