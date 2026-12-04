import { ApiError, type OperationsApiClient } from '@sar/api-client';
import type { IncidentSummary } from '@sar/contracts';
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
import { IncidentDetailsPanel } from './incident-details-panel';

function makeStore(incident: IncidentSummary, resync: () => void = vi.fn()): IncidentStore {
  const idle = { status: 'idle', lastSeq: undefined } as const;
  const state: IncidentState = {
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
  incident = {
    ...incidentSummary('inc-1', 'exercise'),
    type: 'adult',
    sensitivity: 'standard',
    version: 3,
  },
  capabilities = ['incidents.edit', 'incidents.searcharea.edit'],
  operations = {} as Partial<OperationsApiClient>,
  resync = vi.fn(),
  lang = 'en',
}: {
  incident?: IncidentSummary;
  capabilities?: string[];
  operations?: Partial<OperationsApiClient>;
  resync?: ReturnType<typeof vi.fn<() => void>>;
  lang?: string;
} = {}) {
  const ops = {
    getCatalogs: vi.fn().mockResolvedValue({
      incidentTypes: ['adult', 'child', 'elderly-dementia', 'other'],
      sensitivityLevels: ['standard', 'sensitive'],
      referencePointTypes: ['ipp', 'pls', 'lkp', 'family-report', 'verified-finding', 'other'],
      referencePointConfidences: ['low', 'medium', 'high'],
      subjectOutcomes: ['found-alive', 'other'],
      incidentOutcomes: ['subject-found', 'other'],
      logEntryTypes: [],
      searchArea: { defaultRadiusM: 1000, minRadiusM: 100, maxRadiusM: 50000 },
    }),
    editIncident: vi.fn().mockResolvedValue(incident),
    changeSearchArea: vi.fn().mockResolvedValue(incident),
    ...operations,
  } as unknown as OperationsApiClient;

  return {
    ops,
    resync,
    ...renderWithLocale(
      <AuthProvider authStore={createStaticAuthStore(capabilities)}>
        <CommandsProvider operations={ops}>
          <IncidentStoreProvider incidentStore={makeStore(incident, resync)}>
            <IncidentDetailsPanel />
          </IncidentStoreProvider>
        </CommandsProvider>
      </AuthProvider>,
      { lang },
    ),
  };
}

describe('IncidentDetailsPanel (S5-15 AC 3, AC 5)', () => {
  test('edits incident details and search area radius by keyboard', async () => {
    const user = userEvent.setup();
    const { ops } = renderPanel();

    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const nameInput = screen.getByLabelText('Name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Renamed Search');
    await user.selectOptions(screen.getByLabelText('Type'), 'child');
    await user.selectOptions(screen.getByLabelText('Sensitivity'), 'sensitive');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(ops.editIncident).toHaveBeenCalledWith('inc-1', {
      name: 'Renamed Search',
      type: 'child',
      sensitivity: 'sensitive',
      expectedVersion: 3,
    });

    await user.click(screen.getByRole('button', { name: 'Edit search area' }));
    const radiusInput = screen.getByLabelText('Radius (metres)');
    await user.clear(radiusInput);
    await user.type(radiusInput, '1500');
    await user.click(screen.getByRole('button', { name: 'Update radius' }));

    expect(ops.changeSearchArea).toHaveBeenCalledWith('inc-1', {
      shape: { type: 'circle', radiusM: 1500 },
      expectedVersion: 3,
    });
  });

  test('shows "Changed by X at T" and reloads on 409 version conflict (FR-709)', async () => {
    const user = userEvent.setup();
    const resync = vi.fn();
    const conflictError = new ApiError(409, {
      type: 'about:blank',
      status: 409,
      reasonCode: 'concurrency.version-conflict',
      data: {
        currentVersion: 4,
        changedBy: 'Dana',
        changedAt: '2026-11-27T10:15:00Z',
      },
    });
    renderPanel({
      resync,
      operations: { editIncident: vi.fn().mockRejectedValue(conflictError) },
    });

    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Dana');
    expect(alert.textContent).toMatch(/Changed by Dana at/);
    expect(resync).toHaveBeenCalledWith('operations');
  });

  test('hides edit buttons when lacking capabilities or when incident is closed', () => {
    const { unmount } = renderPanel({ capabilities: [] });
    expect(screen.queryByRole('button', { name: 'Edit details' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit search area' })).not.toBeInTheDocument();
    unmount();

    renderPanel({
      incident: { ...incidentSummary('inc-1', 'exercise'), state: 'closed' },
      capabilities: ['incidents.edit', 'incidents.searcharea.edit'],
    });
    expect(screen.queryByRole('button', { name: 'Edit details' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit search area' })).not.toBeInTheDocument();
  });

  test('renders in Hebrew RTL', () => {
    renderPanel({ lang: 'he' });
    expect(screen.getByRole('heading', { name: 'פרטי אירוע' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'עריכת פרטים' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'עריכת אזור חיפוש' })).toBeInTheDocument();
  });
});
