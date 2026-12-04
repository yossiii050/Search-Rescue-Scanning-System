import type { OperationsApiClient } from '@sar/api-client';
import type { Alert, OperationsSnapshot } from '@sar/contracts';
import { defaultLanguage, namespaces, resources } from '@sar/i18n';
import { act, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { NowProvider } from '../../../shared/lib/use-now';
import { createControllableFeed, flush } from '../../../test/controllable-feed';
import { createManualClock } from '../../../test/manual-clock';
import { CommandsProvider } from '../../commands';
import { createIncidentStore, IncidentStoreProvider } from '../../incident-state';
import { INFO_TOAST_DURATION_MS, InfoToasts } from './info-toasts';

const INCIDENT_ID = '11111111-1111-4111-8111-111111111111';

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

function makeInfo(alertId: string, type: string, raisedAt = '2026-12-03T10:00:05.000Z'): Alert {
  return {
    alertId,
    incidentId: INCIDENT_ID,
    type,
    level: 'info',
    state: 'resolved',
    raisedAt,
    resolution: { cause: 'info', at: raisedAt },
    data: {},
    version: 1,
  };
}

function makeSnapshot(alerts: Alert[]): OperationsSnapshot {
  return {
    asOfSeq: 10,
    incident: {
      incidentId: INCIDENT_ID,
      name: 'Toasts test',
      mode: 'exercise',
      state: 'open',
      primaryReferencePoint: { lat: 31.7683, lon: 35.2137 },
      searchArea: { type: 'Point', coordinates: [35.2137, 31.7683] },
      searchAreaShape: { type: 'circle', radiusM: 500 },
      openedAt: '2026-12-03T09:00:00.000Z',
      version: 1,
    },
    participants: [],
    alerts,
    broadcasts: [],
  };
}

async function renderToasts(initialAlerts: Alert[] = []) {
  const clock = createManualClock(Date.parse('2026-12-03T10:00:10.000Z'));
  const feed = createControllableFeed({
    info: { incidentId: INCIDENT_ID, streams: ['operations'] },
    respond: (stream) =>
      stream === 'operations'
        ? { stream: 'operations', snapshot: makeSnapshot(initialAlerts) }
        : undefined,
  });
  const incidentStore = createIncidentStore(feed);
  incidentStore.start();
  await flush();

  const i18n = createTestI18n('en');
  render(
    <I18nextProvider i18n={i18n}>
      <IncidentStoreProvider incidentStore={incidentStore}>
        <NowProvider clock={clock}>
          <CommandsProvider operations={{} as OperationsApiClient} clock={clock}>
            <InfoToasts />
          </CommandsProvider>
        </NowProvider>
      </IncidentStoreProvider>
    </I18nextProvider>,
  );

  return { feed, clock };
}

describe('InfoToasts (S7-22, FR-804)', () => {
  it('AC 3: never replays Info alerts from the operations snapshot', async () => {
    await renderToasts([makeInfo('snap-info', 'participant-joined')]);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows at most 3 live Info toasts, auto-dismisses after 6 s, and hides while Critical takeover is active', async () => {
    const { feed, clock } = await renderToasts();

    act(() => {
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 11,
        time: '2026-12-03T10:00:10.000Z',
        data: { ...makeInfo('i-1', 'participant-joined') },
      });
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 12,
        time: '2026-12-03T10:00:10.000Z',
        data: { ...makeInfo('i-2', 'assignment-accepted') },
      });
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 13,
        time: '2026-12-03T10:00:10.000Z',
        data: { ...makeInfo('i-3', 'task-outcome-reported') },
      });
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 14,
        time: '2026-12-03T10:00:10.000Z',
        data: { ...makeInfo('i-4', 'participant-checked-out') },
      });
    });

    // Capped at 3 visible
    expect(screen.getAllByRole('status')).toHaveLength(3);

    // Raise an unacknowledged Critical alert -> toasts hidden so they never appear over takeover
    act(() => {
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 15,
        time: '2026-12-03T10:00:11.000Z',
        data: {
          alertId: 'c-1',
          incidentId: INCIDENT_ID,
          type: 'sos',
          level: 'critical',
          state: 'open',
          raisedAt: '2026-12-03T10:00:11.000Z',
          data: {},
          version: 1,
        },
      });
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    // Acknowledge Critical -> toasts return, then auto-dismiss after 6 s
    act(() => {
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 16,
        time: '2026-12-03T10:00:12.000Z',
        data: {
          alertId: 'c-1',
          incidentId: INCIDENT_ID,
          type: 'sos',
          level: 'critical',
          state: 'open',
          raisedAt: '2026-12-03T10:00:11.000Z',
          acknowledgement: { by: 'op-1', at: '2026-12-03T10:00:12.000Z' },
          data: {},
          version: 2,
        },
      });
    });
    expect(screen.getAllByRole('status')).toHaveLength(3);

    act(() => {
      clock.advance(INFO_TOAST_DURATION_MS);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
