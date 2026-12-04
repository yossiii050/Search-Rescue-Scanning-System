import { ApiError, type OperationsApiClient } from '@sar/api-client';
import type { Broadcast, OperationsSnapshot } from '@sar/contracts';
import { defaultLanguage, namespaces, resources } from '@sar/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { createControllableFeed, flush } from '../../../test/controllable-feed';
import { createStaticAuthStore } from '../../../test/static-auth-store';
import { AuthProvider } from '../../auth';
import { CommandsProvider } from '../../commands';
import { createIncidentStore, IncidentStoreProvider } from '../../incident-state';
import { CriticalBroadcastPanel } from './critical-broadcast-panel';

const INCIDENT_ID = '11111111-1111-4111-8111-111111111111';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T1 = 'tttt1111-1111-4111-8111-111111111111';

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

function makeSnapshot(broadcasts: Broadcast[] = []): OperationsSnapshot {
  return {
    asOfSeq: 10,
    incident: {
      incidentId: INCIDENT_ID,
      name: 'Broadcast test',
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
        teamId: T1,
        isSimulated: true,
        version: 1,
      },
    ],
    teams: [
      {
        teamId: T1,
        incidentId: INCIDENT_ID,
        name: 'Bravo',
        supervisionMode: 'team-leader',
        createdAt: '2026-12-03T09:00:00.000Z',
        invitations: [],
        version: 1,
      },
    ],
    alerts: [],
    broadcasts,
  };
}

async function renderBroadcast(options: {
  broadcasts?: Broadcast[];
  capabilities?: string[];
  operations?: Partial<OperationsApiClient>;
}) {
  const feed = createControllableFeed({
    info: { incidentId: INCIDENT_ID, streams: ['operations'] },
    respond: (stream) =>
      stream === 'operations'
        ? { stream: 'operations', snapshot: makeSnapshot(options.broadcasts ?? []) }
        : undefined,
  });
  const incidentStore = createIncidentStore(feed);
  incidentStore.start();
  await flush();

  const authStore = createStaticAuthStore(
    options.capabilities ?? ['c2.view', 'broadcast.critical.send'],
  );
  const i18n = createTestI18n('en');

  render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider authStore={authStore}>
        <IncidentStoreProvider incidentStore={incidentStore}>
          <CommandsProvider operations={(options.operations ?? {}) as OperationsApiClient}>
            <CriticalBroadcastPanel />
          </CommandsProvider>
        </IncidentStoreProvider>
      </AuthProvider>
    </I18nextProvider>,
  );

  return { feed };
}

describe('CriticalBroadcastPanel (S7-25, FR-811, FR-509 AC 3)', () => {
  it('AC 1: fills template text from i18n, confirms, and sends templateCode', async () => {
    const sendBroadcast = vi.fn().mockResolvedValue({
      broadcastId: 'b-new',
      incidentId: INCIDENT_ID,
      scope: { kind: 'team', teamId: T1 },
      templateCode: 'search-ended-return',
      text: 'Search ended. Return to the assembly point.',
      createdAt: '2026-12-03T10:00:00.000Z',
      createdBy: 'cmdr-1',
      recipients: [],
      version: 1,
    });

    await renderBroadcast({ operations: { sendBroadcast } });

    fireEvent.change(screen.getByLabelText('Recipients'), { target: { value: 'team' } });
    fireEvent.change(screen.getByLabelText('Team'), { target: { value: T1 } });
    fireEvent.change(screen.getByLabelText('Template'), {
      target: { value: 'search-ended-return' },
    });

    expect(screen.getByLabelText('Message')).toHaveValue(
      'Search ended. Return to the assembly point.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Review broadcast' }));
    expect(screen.getByText('Confirm critical broadcast')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send broadcast' }));
    await act(async () => {
      await flush();
    });

    expect(sendBroadcast).toHaveBeenCalledWith(INCIDENT_ID, {
      scope: { kind: 'team', teamId: T1 },
      templateCode: 'search-ended-return',
      text: 'Search ended. Return to the assembly point.',
      requestId: expect.any(String),
    });
  });

  it('AC 2: shows a clear notice on 422 broadcast.no-recipients', async () => {
    const sendBroadcast = vi.fn().mockRejectedValue(
      new ApiError(422, {
        type: 'about:blank',
        status: 422,
        reasonCode: 'broadcast.no-recipients',
      }),
    );

    await renderBroadcast({ operations: { sendBroadcast } });

    fireEvent.change(screen.getByLabelText('Template'), {
      target: { value: 'stop-and-hold-position' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review broadcast' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send broadcast' }));
    await act(async () => {
      await flush();
    });

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBeTruthy();
    expect(alert.textContent).not.toBe('broadcast.no-recipients');
  });

  it('AC 3: updates recipient status chips live from pending -> delivered -> acknowledged via broadcast.upserted.v1', async () => {
    const initial: Broadcast = {
      broadcastId: 'b-live',
      incidentId: INCIDENT_ID,
      scope: { kind: 'all' },
      templateCode: 'return-to-assembly-point',
      text: 'Return to the assembly point.',
      createdAt: '2026-12-03T10:00:00.000Z',
      createdBy: 'cmdr-1',
      recipients: [
        {
          participationId: P1,
          messageId: 'm-1',
          status: 'pending',
        },
      ],
      version: 1,
    };

    const { feed } = await renderBroadcast({ broadcasts: [initial] });

    expect(screen.getByText('Noam')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();

    act(() => {
      feed.emit({
        type: 'broadcast.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 11,
        time: '2026-12-03T10:00:05.000Z',
        data: {
          ...initial,
          recipients: [{ ...initial.recipients[0]!, status: 'delivered' }],
          version: 2,
        },
      });
    });
    expect(screen.getByText('Delivered')).toBeInTheDocument();

    act(() => {
      feed.emit({
        type: 'broadcast.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 12,
        time: '2026-12-03T10:00:10.000Z',
        data: {
          ...initial,
          recipients: [{ ...initial.recipients[0]!, status: 'acknowledged' }],
          version: 3,
        },
      });
    });
    expect(screen.getByText('Acknowledged')).toBeInTheDocument();
  });
});
