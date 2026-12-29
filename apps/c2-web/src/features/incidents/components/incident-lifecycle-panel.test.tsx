import { ApiError, type OperationsApiClient } from '@sar/api-client';
import type { AccountabilityItem, IncidentSummary } from '@sar/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { renderWithLocale } from '../../../test/render-with-locale';
import { createStaticAuthStore, type CapabilityGrantInput } from '../../../test/static-auth-store';
import { incidentSummary } from '../../../test/static-incident-store';
import { AuthProvider } from '../../auth';
import { CommandsProvider } from '../../commands';
import {
  IncidentStoreProvider,
  type IncidentState,
  type IncidentStore,
  type Participant,
} from '../../incident-state';
import { IncidentLifecyclePanel } from './incident-lifecycle-panel';

const PARTICIPANT_1: Participant = {
  participationId: 'p-1',
  commStatus: 'ok',
  lastDataReceivedAt: '2026-11-27T09:15:00.000Z',
  position: {
    participationId: 'p-1',
    lat: 31.12345,
    lon: 34.54321,
    horizontalAccuracyM: 6,
    deviceTime: '2026-11-27T09:15:00.000Z',
    receivedAt: '2026-11-27T09:15:01.000Z',
    lowAccuracy: false,
    sourceType: 'phone',
  },
};

const ACCOUNTABILITY_ITEMS: AccountabilityItem[] = [
  {
    participationId: 'p-1',
    displayName: 'Searcher Ori',
    state: 'active',
    isSimulated: false,
    phone: '+972509998877',
  },
  {
    participationId: 'p-sim',
    displayName: 'Sim Unit 1',
    state: 'active',
    isSimulated: true,
  },
];

function makeStore(
  incident: IncidentSummary,
  participants: readonly Participant[] = [PARTICIPANT_1],
  resync: () => void = vi.fn(),
): IncidentStore {
  const idle = { status: 'idle', lastSeq: undefined } as const;
  const state: IncidentState = {
    incident,
    participants: Object.fromEntries(participants.map((p) => [p.participationId, p])),
    participantIds: participants.map((p) => p.participationId),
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
    liveLogEntries: [],
    operationsSnapshotCount: 1,
    coverage: undefined,
    streams: { telemetry: idle, operations: idle, coverage: idle },
  };
  return {
    store: createStore<IncidentState>(() => state),
    start: () => undefined,
    stop: () => undefined,
    resync,
  };
}

function renderPanel({
  incident = { ...incidentSummary('inc-1', 'exercise'), version: 4 },
  capabilities = [
    'incidents.endsearch',
    'accountability.view',
    'incidents.close',
    'incidents.close.override',
  ] as readonly CapabilityGrantInput[],
  operations = {} as Partial<OperationsApiClient>,
  lang = 'en',
}: {
  incident?: IncidentSummary;
  capabilities?: readonly CapabilityGrantInput[];
  operations?: Partial<OperationsApiClient>;
  lang?: string;
} = {}) {
  const ops = {
    getCatalogs: vi.fn().mockResolvedValue({
      incidentTypes: ['adult'],
      sensitivityLevels: ['standard'],
      referencePointTypes: ['ipp'],
      referencePointConfidences: ['high'],
      subjectOutcomes: ['found-alive'],
      incidentOutcomes: ['subject-found', 'suspended', 'exercise', 'other'],
      logEntryTypes: [],
      searchArea: { defaultRadiusM: 1000, minRadiusM: 100, maxRadiusM: 50000 },
    }),
    endSearch: vi.fn().mockResolvedValue({ ...incident, subStatus: 'demobilizing', version: 5 }),
    getAccountability: vi.fn().mockResolvedValue({ items: ACCOUNTABILITY_ITEMS }),
    closeIncident: vi.fn().mockResolvedValue({ ...incident, state: 'closed', version: 6 }),
    ...operations,
  } as unknown as OperationsApiClient;

  return {
    ops,
    ...renderWithLocale(
      <AuthProvider authStore={createStaticAuthStore(capabilities)}>
        <CommandsProvider operations={ops}>
          <IncidentStoreProvider incidentStore={makeStore(incident)}>
            <IncidentLifecyclePanel />
          </IncidentStoreProvider>
        </CommandsProvider>
      </AuthProvider>,
      { lang },
    ),
  };
}

describe('IncidentLifecyclePanel (S5-18 AC 1–4)', () => {
  test('confirms end search and displays accountability joined with telemetry position and "—" for absent fields', async () => {
    const user = userEvent.setup();
    const { ops } = renderPanel();

    expect(await screen.findByText('Searcher Ori')).toBeInTheDocument();
    expect(screen.getByText('+972509998877')).toBeInTheDocument();
    expect(screen.getByText('31.12345, 34.54321')).toBeInTheDocument();
    expect(screen.getByText('Sim Unit 1')).toBeInTheDocument();
    // Absent phone/teamId render as "—".
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);

    await user.click(screen.getByRole('button', { name: 'End search' }));
    await user.click(screen.getByRole('button', { name: 'Confirm end search' }));
    expect(ops.endSearch).toHaveBeenCalledWith('inc-1', { expectedVersion: 4 });
  });

  test('close dialog shows 409 unaccounted list and enforces non-empty override reason (FR-213 AC 1, AC 2)', async () => {
    const user = userEvent.setup();
    const blockError = new ApiError(409, {
      type: 'about:blank',
      status: 409,
      reasonCode: 'incident.accountability-not-empty',
      data: {
        unaccounted: [
          { participationId: 'p-1', displayName: 'Searcher Ori' },
          { participationId: 'p-2', displayName: 'Searcher Yael' },
        ],
      },
    });
    const closeIncident = vi
      .fn()
      .mockRejectedValueOnce(blockError)
      .mockResolvedValueOnce({ ...incidentSummary('inc-1', 'exercise'), state: 'closed' });

    renderPanel({ operations: { closeIncident } });

    await user.click(screen.getByRole('button', { name: 'Close incident' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Close incident' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Searcher Ori');
    expect(alert).toHaveTextContent('Searcher Yael');

    // Enabling override without reason is rejected client-side.
    await user.click(within(dialog).getByLabelText(/Override accountability check/));
    await user.click(within(dialog).getByRole('button', { name: 'Close incident' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/override reason/i);
    expect(closeIncident).toHaveBeenCalledTimes(1);

    // Providing reason submits override.
    await user.type(
      within(dialog).getByLabelText(/Override reason/),
      'Confirmed safe by team leader via radio',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Close incident' }));
    expect(closeIncident).toHaveBeenLastCalledWith('inc-1', {
      outcome: 'subject-found',
      override: { reason: 'Confirmed safe by team leader via radio' },
      expectedVersion: 4,
    });
  });

  test('enforces Appendix A capability gating including exercise-only scope on real incidents (S5-18 AC 3)', async () => {
    const user = userEvent.setup();
    const { unmount } = renderPanel({
      incident: { ...incidentSummary('inc-real', 'real'), version: 2 },
      capabilities: [
        { capability: 'incidents.endsearch', scope: 'exercise-only' },
        { capability: 'accountability.view', scope: 'exercise-only' },
        { capability: 'incidents.close', scope: 'exercise-only' },
        { capability: 'incidents.close.override', scope: 'exercise-only' },
      ],
    });
    expect(screen.queryByRole('button', { name: 'End search' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close incident' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Accountability/)).not.toBeInTheDocument();
    unmount();

    // Without incidents.close.override, override checkbox is hidden in Close dialog.
    renderPanel({ capabilities: ['incidents.close'] });
    await user.click(screen.getByRole('button', { name: 'Close incident' }));
    expect(screen.queryByLabelText(/Override accountability check/)).not.toBeInTheDocument();
  });

  test('shows read-only banner and hides all lifecycle actions when closed, and renders in Hebrew RTL (S5-18 AC 2, AC 4)', () => {
    const { unmount } = renderPanel({
      incident: { ...incidentSummary('inc-1', 'exercise'), state: 'closed' },
    });
    expect(screen.getByText('This incident is closed and read-only.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'End search' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close incident' })).not.toBeInTheDocument();
    unmount();

    renderPanel({ lang: 'he' });
    expect(screen.getByRole('heading', { name: 'מצב האירוע' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'סיום חיפוש' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'סגירת אירוע' })).toBeInTheDocument();
  });
});

describe('Disconnect control (S13-05, FR-1008)', () => {
  const button = () => screen.queryByRole('button', { name: 'Disconnect field devices' });

  test('is offered only with incidents.killswitch and disconnects after a confirmation that names the consequence', async () => {
    const user = userEvent.setup();
    const disconnectIncident = vi.fn().mockResolvedValue({});
    const { ops } = renderPanel({
      capabilities: ['incidents.killswitch'],
      operations: { disconnectIncident },
    });

    await user.click(button()!);
    expect(ops.disconnectIncident).not.toHaveBeenCalled();
    expect(screen.getByText(/This cannot be undone/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Disconnect now' }));

    expect(ops.disconnectIncident).toHaveBeenCalledWith('inc-1', { expectedVersion: 4 });
  });

  test('is hidden without the capability and on an incident that is already disconnected', () => {
    const { unmount } = renderPanel();
    expect(button()).not.toBeInTheDocument();
    unmount();

    renderPanel({
      capabilities: ['incidents.killswitch'],
      incident: {
        ...incidentSummary('inc-1', 'exercise'),
        disconnectedAt: '2026-12-29T10:00:00.000Z',
      },
    });
    expect(button()).not.toBeInTheDocument();
  });
});
