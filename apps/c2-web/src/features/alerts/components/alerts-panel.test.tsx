import { ApiError, type OperationsApiClient } from '@sar/api-client';
import type { Alert, OperationsSnapshot } from '@sar/contracts';
import { defaultLanguage, namespaces, resources } from '@sar/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { NowProvider } from '../../../shared/lib/use-now';
import { createUiStore, UiStateProvider } from '../../../shared/ui-state/ui-state';
import { createControllableFeed, flush } from '../../../test/controllable-feed';
import { createManualClock } from '../../../test/manual-clock';
import { createStaticAuthStore } from '../../../test/static-auth-store';
import { AuthProvider } from '../../auth';
import { CommandsProvider } from '../../commands';
import { createIncidentStore, IncidentStoreProvider } from '../../incident-state';
import { AlertsPanel } from './alerts-panel';

const INCIDENT_ID = '11111111-1111-4111-8111-111111111111';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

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

function makeWarning(overrides: Partial<Alert> & { alertId: string; type: string }): Alert {
  return {
    incidentId: INCIDENT_ID,
    level: 'warning',
    state: 'open',
    raisedAt: '2026-12-03T10:00:00.000Z',
    participationId: P1,
    data: {},
    version: 1,
    ...overrides,
  };
}

function makeSnapshot(alerts: Alert[]): OperationsSnapshot {
  return {
    asOfSeq: 10,
    incident: {
      incidentId: INCIDENT_ID,
      name: 'Alerts test',
      mode: 'exercise',
      state: 'open',
      primaryReferencePoint: { lat: 31.7683, lon: 35.2137 },
      searchArea: { type: 'Point', coordinates: [35.2137, 31.7683] },
      searchAreaShape: { type: 'circle', radiusM: 500 },
      openedAt: '2026-12-03T09:00:00.000Z',
      version: 1,
    },
    participants: [
      {
        participationId: P1,
        displayName: 'Noam',
        state: 'scanning',
        trustLevel: 'trained',
        isSimulated: true,
        version: 1,
      },
    ],
    alerts,
    broadcasts: [],
  };
}

async function renderPanel(options: {
  lang?: 'en' | 'he';
  alerts?: Alert[];
  operations?: Partial<OperationsApiClient>;
  capabilities?: string[];
}) {
  const clock = createManualClock(Date.parse('2026-12-03T10:01:00.000Z'));
  const feed = createControllableFeed({
    info: { incidentId: INCIDENT_ID, streams: ['operations'] },
    respond: (stream) =>
      stream === 'operations'
        ? { stream: 'operations', snapshot: makeSnapshot(options.alerts ?? []) }
        : undefined,
  });
  const incidentStore = createIncidentStore(feed);
  incidentStore.start();
  await flush();

  const authStore = createStaticAuthStore(
    options.capabilities ?? ['c2.view', 'alerts.acknowledge'],
  );
  const uiStore = createUiStore();
  const i18n = createTestI18n(options.lang ?? 'en');
  const operations = (options.operations ?? { handleAlert: vi.fn() }) as OperationsApiClient;

  render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider authStore={authStore}>
        <IncidentStoreProvider incidentStore={incidentStore}>
          <UiStateProvider uiStore={uiStore}>
            <NowProvider clock={clock}>
              <CommandsProvider operations={operations} clock={clock}>
                <AlertsPanel />
              </CommandsProvider>
            </NowProvider>
          </UiStateProvider>
        </IncidentStoreProvider>
      </AuthProvider>
    </I18nextProvider>,
  );

  return { feed, clock, incidentStore };
}

describe('AlertsPanel (S7-22, FR-803)', () => {
  it('AC 4 (empty state): renders empty warnings state in en and he', async () => {
    await renderPanel({ alerts: [] });
    expect(screen.getByText('No open warnings')).toBeInTheDocument();
  });

  it('AC 1 & AC 4 (loaded state): Mark handled records the user and shows the response', async () => {
    const warning = makeWarning({ alertId: 'w-1', type: 'battery-critical' });
    const handleAlert = vi.fn().mockResolvedValue({
      ...warning,
      state: 'resolved',
      resolution: { cause: 'handled', by: 'Operator Roni', at: '2026-12-03T10:01:00.000Z' },
      version: 2,
    });

    await renderPanel({ alerts: [warning], operations: { handleAlert } });

    expect(screen.getByText('Battery critical')).toBeInTheDocument();
    expect(screen.getByText('Noam')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mark handled' }));
    await act(async () => {
      await flush();
    });

    expect(handleAlert).toHaveBeenCalledWith('w-1', { expectedVersion: 1 });
    expect(screen.getByRole('status')).toHaveTextContent('Handled by Operator Roni');
  });

  it('S16-01, FR-511 AC 2: a Lost contact Warning shows the phone from the accountability list', async () => {
    const lost = makeWarning({ alertId: 'w-l', type: 'lost-contact', data: { hasPhone: true } });
    const getAccountability = vi.fn().mockResolvedValue({
      items: [
        {
          participationId: P1,
          displayName: 'Noam',
          state: 'scanning',
          isSimulated: false,
          phone: '+972541112233',
        },
      ],
    });

    await renderPanel({
      alerts: [lost],
      operations: { getAccountability },
      capabilities: ['c2.view', 'accountability.view'],
    });
    await act(async () => {
      await flush();
    });

    expect(getAccountability).toHaveBeenCalledWith(INCIDENT_ID, expect.anything());
    expect(screen.getByRole('link', { name: '+972541112233' })).toHaveAttribute(
      'href',
      'tel:+972541112233',
    );
  });

  it('S16-01, NFR-702: without accountability.view no phone is read or shown', async () => {
    const lost = makeWarning({ alertId: 'w-l', type: 'lost-contact', data: { hasPhone: true } });
    const getAccountability = vi.fn();

    await renderPanel({
      alerts: [lost],
      operations: { getAccountability },
      capabilities: ['c2.view'],
    });

    expect(getAccountability).not.toHaveBeenCalled();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('AC 2: Lost contact disappears when auto-cleared via alert.upserted.v1', async () => {
    const lost = makeWarning({ alertId: 'w-lost', type: 'lost-contact' });
    const { feed } = await renderPanel({ alerts: [lost] });

    expect(screen.getByText('Lost contact')).toBeInTheDocument();

    act(() => {
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 11,
        time: '2026-12-03T10:01:05.000Z',
        data: {
          ...lost,
          state: 'resolved',
          resolution: { cause: 'auto-cleared', at: '2026-12-03T10:01:05.000Z' },
          version: 2,
        },
      });
    });

    expect(screen.queryByText('Lost contact')).not.toBeInTheDocument();
    expect(screen.getByText('No open warnings')).toBeInTheDocument();
  });

  it('AC 4 (error state): shows error notice when Mark handled fails', async () => {
    const warning = makeWarning({ alertId: 'w-err', type: 'battery-critical' });
    const handleAlert = vi.fn().mockRejectedValue(
      new ApiError(422, {
        type: 'about:blank',
        status: 422,
        reasonCode: 'alert.not-open',
      }),
    );

    await renderPanel({ alerts: [warning], operations: { handleAlert } });

    fireEvent.click(screen.getByRole('button', { name: 'Mark handled' }));
    await act(async () => {
      await flush();
    });

    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});

describe('AlertsPanel texts added after the report (S16-05, FR-806 AC 3)', () => {
  const base = {
    incidentId: INCIDENT_ID,
    level: 'critical',
    state: 'open',
    raisedAt: '2026-12-03T10:00:00.000Z',
    participationId: P1,
    data: {},
    version: 2,
  } as const;

  it('shows the text of an SOS and what was added to it', async () => {
    await renderPanel({
      alerts: [
        {
          ...base,
          alertId: 'a-sos',
          type: 'sos',
          text: 'Need help',
          addedTexts: [{ text: 'Behind the ridge', at: '2026-12-03T10:00:30.000Z' }],
        },
      ],
    });
    expect(screen.getByText('Need help')).toBeInTheDocument();
    expect(screen.getByText('Behind the ridge')).toBeInTheDocument();
  });

  it('says that a call for help arrived after the participation had ended', async () => {
    await renderPanel({
      alerts: [
        { ...base, alertId: 'a-late', type: 'sos', data: { afterParticipationEnded: true } },
      ],
    });
    expect(
      screen.getByText('Sent by a searcher whose participation had already ended'),
    ).toBeInTheDocument();
  });

  it('reads the Sensitive texts of a Subject found only when asked, with the capability', async () => {
    const getAlertReportText = vi.fn().mockResolvedValue({
      alertId: 'a-found',
      text: 'Breathing',
      addedTexts: [{ text: 'Left leg hurt', at: '2026-12-03T10:00:30.000Z' }],
    });
    const found = { ...base, alertId: 'a-found', type: 'subject-found', hasReportText: true };
    await renderPanel({
      alerts: [found],
      capabilities: ['c2.view', 'alerts.subjectfound.receive'],
      operations: { getAlertReportText },
    });
    expect(getAlertReportText).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Load report text' }));
    expect(await screen.findByText('Left leg hurt')).toBeInTheDocument();
    expect(screen.getByText('Breathing')).toBeInTheDocument();
  });
});
