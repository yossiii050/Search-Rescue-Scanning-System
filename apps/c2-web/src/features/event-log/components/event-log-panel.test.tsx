import type { OperationsApiClient } from '@sar/api-client';
import type { IncidentSummary, LogEntry } from '@sar/contracts';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { renderWithLocale } from '../../../test/render-with-locale';
import { createStaticAuthStore } from '../../../test/static-auth-store';
import { incidentSummary } from '../../../test/static-incident-store';
import { AuthProvider } from '../../auth';
import { CommandsProvider } from '../../commands';
import {
  IncidentStoreProvider,
  type IncidentState,
  type IncidentStore,
} from '../../incident-state';
import { EventLogPanel } from './event-log-panel';

const ENTRY_1: LogEntry = {
  entryId: 'log-1',
  incidentId: 'inc-1',
  logSeq: 1,
  serverTime: '2026-11-27T08:00:00Z',
  actor: 'Commander Dana',
  type: 'manual-entry',
  refs: [],
  data: {},
  text: 'Initial search briefing completed',
};

const ENTRY_2_CORRECTION: LogEntry = {
  entryId: 'log-2',
  incidentId: 'inc-1',
  logSeq: 2,
  serverTime: '2026-11-27T08:05:00Z',
  actor: 'Commander Dana',
  type: 'correction',
  refs: [],
  data: {},
  text: 'Briefing completed at 08:02',
  correctsEntryId: 'log-1',
};

function makeStore(
  incident: IncidentSummary = incidentSummary('inc-1', 'exercise'),
  liveLogEntries: LogEntry[] = [],
) {
  const idle = { status: 'idle', lastSeq: undefined } as const;
  const zStore = createStore<IncidentState>(() => ({
    incident,
    participants: {},
    participantIds: [],
    referencePoints: {},
    referencePointIds: [],
    subjects: {},
    subjectIds: [],
    teams: {},
    teamIds: [],
    tasks: {},
    taskIds: [],
    alerts: {},
    alertIds: [],
    liveInfoAlerts: [],
    broadcasts: {},
    broadcastIds: [],
    alertsSummaryHintCount: 0,
    liveLogEntries,
    operationsSnapshotCount: 1,
    coverage: undefined,
    streams: { telemetry: idle, operations: idle, coverage: idle },
  }));
  const incidentStore: IncidentStore = {
    store: zStore,
    start: () => undefined,
    stop: () => undefined,
    resync: () => undefined,
  };
  return { zStore, incidentStore };
}

function renderPanel({
  entries = [ENTRY_2_CORRECTION, ENTRY_1],
  nextBeforeSeq,
  incident = incidentSummary('inc-1', 'exercise'),
  capabilities = ['log.view', 'log.write'],
  operations = {} as Partial<OperationsApiClient>,
  lang = 'en',
}: {
  entries?: LogEntry[];
  nextBeforeSeq?: number;
  incident?: IncidentSummary;
  capabilities?: string[];
  operations?: Partial<OperationsApiClient>;
  lang?: string;
} = {}) {
  const { zStore, incidentStore } = makeStore(incident);
  const ops = {
    getCatalogs: vi.fn().mockResolvedValue({
      incidentTypes: ['adult'],
      sensitivityLevels: ['standard'],
      referencePointTypes: ['ipp'],
      referencePointConfidences: ['high'],
      subjectOutcomes: ['found-alive'],
      incidentOutcomes: ['subject-found'],
      logEntryTypes: [
        'incident-opened',
        'manual-entry',
        'correction',
        'subject-sensitive-fields-changed',
      ],
      searchArea: { defaultRadiusM: 1000, minRadiusM: 100, maxRadiusM: 50000 },
    }),
    getLog: vi.fn().mockResolvedValue({
      items: entries,
      ...(nextBeforeSeq !== undefined ? { nextBeforeSeq } : {}),
    }),
    addLogEntry: vi.fn().mockResolvedValue({
      entryId: 'log-3',
      incidentId: 'inc-1',
      logSeq: 3,
      serverTime: '2026-11-27T08:10:00Z',
      actor: 'Commander Dana',
      type: 'manual-entry',
      refs: [],
      data: {},
      text: 'Radio check ok',
      location: { lat: 31.1, lon: 34.8 },
    }),
    correctLogEntry: vi.fn().mockResolvedValue({
      entryId: 'log-4',
      incidentId: 'inc-1',
      logSeq: 4,
      serverTime: '2026-11-27T08:15:00Z',
      actor: 'Commander Dana',
      type: 'correction',
      refs: [],
      data: {},
      text: 'Fixed time',
      correctsEntryId: 'log-1',
    }),
    ...operations,
  } as unknown as OperationsApiClient;

  return {
    ops,
    zStore,
    ...renderWithLocale(
      <AuthProvider authStore={createStaticAuthStore(capabilities)}>
        <CommandsProvider operations={ops}>
          <IncidentStoreProvider incidentStore={incidentStore}>
            <EventLogPanel />
          </IncidentStoreProvider>
        </CommandsProvider>
      </AuthProvider>,
      { lang },
    ),
  };
}

describe('EventLogPanel (S5-17 AC 1–4)', () => {
  test('links corrections with originals and provides no edit or delete buttons (FR-904)', async () => {
    renderPanel();
    expect(await screen.findByText('Initial search briefing completed')).toBeInTheDocument();
    expect(screen.getByText('Briefing completed at 08:02')).toBeInTheDocument();
    expect(screen.getByText('Corrects #1')).toBeInTheDocument();
    expect(screen.getByText('Corrected by #2')).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: /edit/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
  });

  test('appends manual entry with optional coordinates and shows live entries without refresh (FR-903 AC 1, FR-905 AC 1)', async () => {
    const user = userEvent.setup();
    const { ops, zStore } = renderPanel({ entries: [ENTRY_1] });
    await screen.findByText('Initial search briefing completed');

    await user.click(screen.getByRole('button', { name: 'Add entry' }));
    await user.type(screen.getByLabelText('Entry text'), 'Radio check ok');
    await user.type(screen.getByLabelText('Latitude (optional)'), '31.1');
    await user.type(screen.getByLabelText('Longitude (optional)'), '34.8');
    await user.click(screen.getByRole('button', { name: 'Add log entry' }));

    expect(ops.addLogEntry).toHaveBeenCalledWith(
      'inc-1',
      expect.objectContaining({
        text: 'Radio check ok',
        location: { lat: 31.1, lon: 34.8 },
        requestId: expect.any(String),
      }),
    );

    // Live entry pushed via incident-state appears immediately without reload.
    act(() => {
      zStore.setState({
        alerts: {},
        alertIds: [],
        liveInfoAlerts: [],
        broadcasts: {},
        broadcastIds: [],
        alertsSummaryHintCount: 0,
        liveLogEntries: [
          {
            entryId: 'log-live-9',
            incidentId: 'inc-1',
            logSeq: 9,
            serverTime: '2026-11-27T08:20:00Z',
            actor: 'Operator Avi',
            type: 'manual-entry',
            refs: [],
            data: {},
            text: 'Live drone sightline clear',
          },
        ],
      });
    });
    expect(await screen.findByText('Live drone sightline clear')).toBeInTheDocument();
  });

  test('supports combinable type + actor + time filters and keyset paging (FR-905 AC 2)', async () => {
    const user = userEvent.setup();
    const { ops } = renderPanel({ entries: [ENTRY_1], nextBeforeSeq: 1 });
    await screen.findByText('Initial search briefing completed');

    await user.click(screen.getByRole('button', { name: 'Manual entry' }));
    await user.type(screen.getByLabelText('Actor'), 'Dana');
    await waitFor(() =>
      expect(ops.getLog).toHaveBeenCalledWith(
        'inc-1',
        expect.objectContaining({ type: ['manual-entry'], actor: 'Dana', limit: 50 }),
        expect.any(Object),
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Load older entries' }));
    expect(ops.getLog).toHaveBeenCalledWith('inc-1', expect.objectContaining({ beforeSeq: 1 }));
  });

  test('hides panel without log.view, hides write actions on closed incident, and renders in Hebrew RTL', async () => {
    const { unmount } = renderPanel({ capabilities: [] });
    expect(screen.queryByRole('heading', { name: 'Event log' })).not.toBeInTheDocument();
    unmount();

    const view = renderPanel({
      incident: { ...incidentSummary('inc-1', 'exercise'), state: 'closed' },
    });
    await screen.findByText('Initial search briefing completed');
    expect(screen.queryByRole('button', { name: 'Add entry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Correct' })).not.toBeInTheDocument();
    view.unmount();

    renderPanel({ lang: 'he' });
    expect(await screen.findByRole('heading', { name: 'יומן אירועים' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'הוספת רשומה' })).toBeInTheDocument();
  });

  test('renders alert/broadcast refs and never displays subject-found sensitive report text in the log view (S7-27 AC 1, AC 2)', async () => {
    const secretText = 'PRIVATE_MEDICAL_CONDITION_REPORT';
    const entries: LogEntry[] = [
      {
        entryId: 'log-alert-1',
        incidentId: 'inc-1',
        logSeq: 10,
        serverTime: '2026-12-01T10:00:00Z',
        actor: 'Sim-03',
        type: 'priority-event-received',
        refs: [{ kind: 'alert', id: 'alert-1' }],
        data: { eventId: 'evt-1', type: 'subject-found', reportText: secretText },
        text: secretText,
      },
      {
        entryId: 'log-bcast-1',
        incidentId: 'inc-1',
        logSeq: 11,
        serverTime: '2026-12-01T10:01:00Z',
        actor: 'Commander Dana',
        type: 'broadcast-sent',
        refs: [{ kind: 'broadcast', id: 'bcast-1' }],
        data: { broadcastId: 'bcast-1', scope: 'all', recipientCount: 4 },
        text: 'Return to assembly point',
      },
    ];
    renderPanel({ entries });
    expect(await screen.findByText('Event: Subject found')).toBeInTheDocument();
    expect(screen.getByText('Alert')).toBeInTheDocument();
    expect(screen.getByText('Broadcast')).toBeInTheDocument();
    expect(screen.getByText('Return to assembly point')).toBeInTheDocument();
    expect(screen.queryByText(secretText)).not.toBeInTheDocument();
  });
});
