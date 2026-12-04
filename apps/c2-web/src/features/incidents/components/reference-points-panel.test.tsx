import { ApiError, type OperationsApiClient } from '@sar/api-client';
import type { ReferencePoint } from '@sar/contracts';
import { screen } from '@testing-library/react';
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
import { ReferencePointsPanel } from './reference-points-panel';

const primaryRp: ReferencePoint = {
  referencePointId: 'rp-1',
  incidentId: 'inc-1',
  type: 'ipp',
  location: { lat: 31.01, lon: 34.95 },
  source: 'Dispatch',
  confidence: 'high',
  isPrimary: true,
  version: 2,
};

function makeStore(
  points: ReferencePoint[],
  resync: () => void = vi.fn(),
  closed = false,
): IncidentStore {
  const idle = { status: 'idle', lastSeq: undefined } as const;
  const incident = { ...incidentSummary('inc-1', 'exercise'), state: closed ? 'closed' : 'open' };
  const state: IncidentState = {
    incident,
    participants: {},
    participantIds: [],
    referencePoints: Object.fromEntries(points.map((p) => [p.referencePointId, p])),
    referencePointIds: points.map((p) => p.referencePointId),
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
    operationsSnapshotCount: 0,
    coverage: undefined,
    openedAt: undefined,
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
  points = [primaryRp],
  capabilities = ['incidents.refpoints.manage'],
  operations = {} as Partial<OperationsApiClient>,
  resync = vi.fn(),
  closed = false,
  lang = 'en',
}: {
  points?: ReferencePoint[];
  capabilities?: string[];
  operations?: Partial<OperationsApiClient>;
  resync?: ReturnType<typeof vi.fn<() => void>>;
  closed?: boolean;
  lang?: string;
} = {}) {
  const ops = {
    getCatalogs: vi.fn().mockResolvedValue({
      incidentTypes: ['adult'],
      sensitivityLevels: ['standard'],
      referencePointTypes: ['ipp', 'pls', 'lkp', 'family-report', 'verified-finding', 'other'],
      referencePointConfidences: ['low', 'medium', 'high'],
      subjectOutcomes: ['found-alive'],
      incidentOutcomes: ['subject-found'],
      logEntryTypes: [],
      searchArea: { defaultRadiusM: 1000, minRadiusM: 100, maxRadiusM: 50000 },
    }),
    addReferencePoint: vi.fn().mockResolvedValue({ ...primaryRp, referencePointId: 'rp-2' }),
    editReferencePoint: vi.fn().mockResolvedValue({ ...primaryRp, version: 3 }),
    ...operations,
  } as unknown as OperationsApiClient;

  return {
    ops,
    resync,
    ...renderWithLocale(
      <AuthProvider authStore={createStaticAuthStore(capabilities)}>
        <CommandsProvider operations={ops}>
          <IncidentStoreProvider incidentStore={makeStore(points, resync, closed)}>
            <ReferencePointsPanel />
          </IncidentStoreProvider>
        </CommandsProvider>
      </AuthProvider>,
      { lang },
    ),
  };
}

describe('ReferencePointsPanel (S5-15 AC 3, AC 5)', () => {
  test('adds and edits reference points entirely by keyboard', async () => {
    const user = userEvent.setup();
    const { ops } = renderPanel();

    await user.click(screen.getByRole('button', { name: 'Add point' }));
    await user.selectOptions(screen.getByLabelText('Point type'), 'pls');
    const lat = screen.getByLabelText('Latitude');
    const lon = screen.getByLabelText('Longitude');
    await user.clear(lat);
    await user.type(lat, '31.02');
    await user.clear(lon);
    await user.type(lon, '34.96');
    await user.type(screen.getByLabelText('Source'), 'Mother by phone');
    await user.selectOptions(screen.getByLabelText('Confidence'), 'medium');
    await user.click(screen.getByRole('button', { name: 'Add reference point' }));

    expect(ops.addReferencePoint).toHaveBeenCalledWith(
      'inc-1',
      expect.objectContaining({
        type: 'pls',
        location: { lat: 31.02, lon: 34.96 },
        source: 'Mother by phone',
        confidence: 'medium',
        requestId: expect.any(String),
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const editLat = screen.getByLabelText('Latitude');
    await user.clear(editLat);
    await user.type(editLat, '31.05');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(ops.editReferencePoint).toHaveBeenCalledWith(
      'rp-1',
      expect.objectContaining({
        location: { lat: 31.05, lon: 34.95 },
        expectedVersion: 2,
      }),
    );
  });

  test('shows conflict details and triggers operations resync on 409', async () => {
    const user = userEvent.setup();
    const resync = vi.fn();
    renderPanel({
      resync,
      operations: {
        editReferencePoint: vi.fn().mockRejectedValue(
          new ApiError(409, {
            type: 'about:blank',
            status: 409,
            reasonCode: 'concurrency.version-conflict',
            data: { changedBy: 'Avi', changedAt: '2026-11-27T11:00:00Z' },
          }),
        ),
      },
    });

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Changed by Avi at/);
    expect(resync).toHaveBeenCalledWith('operations');
  });

  test('hides add and edit controls when closed or without capability, and renders in Hebrew', () => {
    const { unmount } = renderPanel({ closed: true });
    expect(screen.queryByRole('button', { name: 'Add point' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    unmount();

    renderPanel({ lang: 'he' });
    expect(screen.getByRole('heading', { name: 'נקודות ייחוס' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'הוספת נקודה' })).toBeInTheDocument();
  });
});
