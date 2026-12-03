import { ApiError, type OperationsApiClient, type SubjectVaultApiClient } from '@sar/api-client';
import type { IncidentTask } from '@sar/contracts';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import type { GeoJsonPolygon } from '../../../shared/lib/polygon-geometry';
import { NowProvider } from '../../../shared/lib/use-now';
import { createUiStore, UiStateProvider } from '../../../shared/ui-state/ui-state';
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
import { TasksPanel } from './tasks-panel';

const SAMPLE_POLYGON: GeoJsonPolygon = {
  type: 'Polygon',
  coordinates: [
    [
      [34.9, 31.0],
      [34.92, 31.0],
      [34.92, 31.02],
      [34.9, 31.02],
      [34.9, 31.0],
    ],
  ],
};

function makeTask(overrides: Partial<IncidentTask> = {}): IncidentTask {
  return {
    taskId: 'task-1',
    incidentId: 'inc-1',
    name: 'Sector North',
    type: 'area-scan',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [34.9, 31.0],
          [34.92, 31.0],
          [34.92, 31.02],
          [34.9, 31.02],
          [34.9, 31.0],
        ],
      ],
    },
    sweepWidthM: 25,
    instructions: 'Check gullies',
    state: 'in-progress',
    extendsBeyondSearchArea: false,
    assignments: [],
    createdAt: '2026-11-28T08:00:00Z',
    createdBy: 'op-1',
    version: 2,
    ...overrides,
  };
}

function renderTasksPanel({
  tasks = [],
  taskCoverage = [],
  capabilities = ['tasks.manage'],
  subStatus,
  lang = 'en',
  opsOverrides = {},
}: {
  tasks?: IncidentTask[];
  taskCoverage?: {
    taskId: string;
    coveredPct: number;
    lowAccuracySharePct: number;
  }[];
  capabilities?: string[];
  subStatus?: string;
  lang?: 'en' | 'he';
  opsOverrides?: Partial<OperationsApiClient>;
} = {}) {
  const idle = { status: 'idle', lastSeq: undefined } as const;
  const tasksMap: Record<string, IncidentTask> = {};
  const taskIds: string[] = [];
  for (const task of tasks) {
    tasksMap[task.taskId] = task;
    taskIds.push(task.taskId);
  }
  const baseIncident = incidentSummary('inc-1', 'real');
  const incident = subStatus ? { ...baseIncident, subStatus } : baseIncident;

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
    tasks: tasksMap,
    taskIds,
    alerts: {},
    alertIds: [],
    liveInfoAlerts: [],
    broadcasts: {},
    broadcastIds: [],
    alertsSummaryHintCount: 0,
    liveLogEntries: [],
    operationsSnapshotCount: 1,
    coverage:
      taskCoverage.length > 0
        ? {
            items: {},
            stats: {
              searchArea: { coveredPct: 45, lowAccuracySharePct: 5 },
              tasks: taskCoverage,
              isEstimate: true,
            },
          }
        : undefined,
    streams: { telemetry: idle, operations: idle, coverage: idle },
  };
  const resync = vi.fn();
  const incidentStore: IncidentStore = {
    store: createStore<IncidentState>(() => state),
    start: () => undefined,
    stop: () => undefined,
    resync,
  };
  const uiStore = createUiStore();

  const createTask = vi.fn().mockResolvedValue(
    makeTask({
      taskId: 'task-new',
      name: 'Ridge East',
      sweepWidthM: 30,
      extendsBeyondSearchArea: true,
    }),
  );
  const editTask = vi.fn().mockResolvedValue(
    makeTask({
      taskId: 'task-1',
      name: 'Sector North Revised',
      sweepWidthM: 40,
      version: 3,
    }),
  );

  const ops = {
    getCatalogs: vi.fn().mockResolvedValue({
      incidentTypes: ['adult'],
      sensitivityLevels: ['standard'],
      referencePointTypes: ['ipp'],
      referencePointConfidences: ['high'],
      subjectOutcomes: ['found-alive'],
      incidentOutcomes: ['found-alive'],
      logEntryTypes: ['task-created'],
      taskTypes: ['area-scan'],
      taskSweepWidthM: { minM: 2, maxM: 200 },
      searchArea: { defaultRadiusM: 1000, minRadiusM: 100, maxRadiusM: 50000 },
    }),
    createTask,
    editTask,
    ...opsOverrides,
  } as unknown as OperationsApiClient;

  const vault = {} as unknown as SubjectVaultApiClient;

  renderWithLocale(
    <AuthProvider authStore={createStaticAuthStore(capabilities)}>
      <CommandsProvider operations={ops} subjectVault={vault}>
        <UiStateProvider uiStore={uiStore}>
          <IncidentStoreProvider incidentStore={incidentStore}>
            <NowProvider>
              <TasksPanel />
            </NowProvider>
          </IncidentStoreProvider>
        </UiStateProvider>
      </CommandsProvider>
    </AuthProvider>,
    { lang },
  );

  return { uiStore, createTask, editTask, resync };
}

describe('TasksPanel (S6-25, FR-401, FR-402 AC 1, FR-410, FR-608)', () => {
  test('creates an area task with S6-20 polygon draw result, offers only area-scan, and displays beyond-search-area warning', async () => {
    const { uiStore, createTask } = renderTasksPanel();

    fireEvent.click(screen.getByRole('button', { name: 'New area task' }));

    // FR-402 AC 1: only Area scan is offered.
    const typeSelect = screen.getByLabelText('Task type');
    const options = within(typeSelect).getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent('Area scan');

    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: 'Ridge East' } });
    fireEvent.click(screen.getByRole('button', { name: 'Draw area on map' }));
    expect(uiStore.store.getState().polygonDraw?.purpose).toBe('create-task');
    expect(screen.getByText(/Drawing on the map/)).toBeInTheDocument();

    act(() => {
      uiStore.actions.completePolygonDraw(SAMPLE_POLYGON);
    });
    expect(screen.getByText('Area ready (4 vertices).')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Sweep width (metres, optional)'), {
      target: { value: '30' },
    });
    fireEvent.change(screen.getByLabelText('Instructions (optional)'), {
      target: { value: 'Stay along the ridge' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Create task' }));

    expect(
      await screen.findByText('Task "Ridge East" was created and extends beyond the search area.'),
    ).toBeInTheDocument();
    expect(createTask).toHaveBeenCalledWith(
      'inc-1',
      expect.objectContaining({
        name: 'Ridge East',
        type: 'area-scan',
        sweepWidthM: 30,
        instructions: 'Stay along the ridge',
        requestId: expect.any(String),
        geometry: expect.objectContaining({ type: 'Polygon' }),
      }),
    );
  });

  test('validates sweep width range and translates server task.geometry-invalid errors', async () => {
    const createTask = vi.fn().mockRejectedValue(
      new ApiError(422, {
        type: 'about:blank',
        status: 422,
        reasonCode: 'task.geometry-invalid',
        data: { detail: 'self-intersection' },
      }),
    );
    const { uiStore } = renderTasksPanel({ opsOverrides: { createTask } });

    fireEvent.click(screen.getByRole('button', { name: 'New area task' }));
    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: 'Bad Area' } });
    fireEvent.click(screen.getByRole('button', { name: 'Draw area on map' }));
    act(() => {
      uiStore.actions.completePolygonDraw(SAMPLE_POLYGON);
    });

    // Out of range client validation before request.
    fireEvent.change(screen.getByLabelText('Sweep width (metres, optional)'), {
      target: { value: '500' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Sweep width must be between 2 and 200 metres.',
    );
    expect(createTask).not.toHaveBeenCalled();

    // Valid sweep width, server rejects polygon with geometry-invalid + detail.
    fireEvent.change(screen.getByLabelText('Sweep width (metres, optional)'), {
      target: { value: '20' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The task area polygon is invalid: The area crosses itself',
    );
  });

  test('shows per-task coverage % estimate, beyond-search-area badge, and edits task with expectedVersion', async () => {
    const task = makeTask({
      taskId: 'task-1',
      name: 'Sector North',
      extendsBeyondSearchArea: true,
      version: 2,
    });
    const { uiStore, editTask } = renderTasksPanel({
      tasks: [task],
      taskCoverage: [
        {
          taskId: 'task-1',
          coveredPct: 45.2,
          lowAccuracySharePct: 4.5,
        },
      ],
    });

    const card = screen.getByRole('article', { name: 'Sector North' });
    expect(within(card).getByText('45.2% (estimate)')).toBeInTheDocument();
    expect(within(card).getByText('Extends beyond search area')).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Edit task' }));
    fireEvent.change(within(card).getByLabelText('Task name'), {
      target: { value: 'Sector North Revised' },
    });
    fireEvent.change(within(card).getByLabelText('Sweep width (metres, optional)'), {
      target: { value: '40' },
    });
    fireEvent.click(within(card).getByRole('button', { name: 'Edit area on map' }));
    expect(uiStore.store.getState().polygonDraw?.purpose).toBe('edit-task:task-1');

    act(() => {
      uiStore.actions.completePolygonDraw(SAMPLE_POLYGON);
    });
    expect(within(card).getByText('Updated area ready (4 vertices).')).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('button', { name: 'Edit task' });

    expect(editTask).toHaveBeenCalledWith(
      'task-1',
      expect.objectContaining({
        name: 'Sector North Revised',
        sweepWidthM: 40,
        expectedVersion: 2,
        geometry: expect.objectContaining({ type: 'Polygon' }),
      }),
    );
  });

  test('handles 409 version conflict on edit by showing conflict details and resyncing operations', async () => {
    const editTask = vi.fn().mockRejectedValue(
      new ApiError(409, {
        type: 'about:blank',
        status: 409,
        reasonCode: 'concurrency.version-conflict',
        data: {
          currentVersion: 5,
          changedBy: 'Operator B',
          changedAt: '2026-11-28T09:10:00Z',
        },
      }),
    );
    const { resync } = renderTasksPanel({
      tasks: [makeTask()],
      opsOverrides: { editTask },
    });

    const card = screen.getByRole('article', { name: 'Sector North' });
    fireEvent.click(within(card).getByRole('button', { name: 'Edit task' }));
    fireEvent.change(within(card).getByLabelText('Task name'), {
      target: { value: 'Stale Edit' },
    });
    fireEvent.click(within(card).getByRole('button', { name: 'Save changes' }));

    expect(await within(card).findByRole('alert')).toHaveTextContent('Operator B');
    expect(resync).toHaveBeenCalledWith('operations');
  });

  test('hides creation and editing without tasks.manage capability or during demobilizing, and renders Hebrew RTL', () => {
    renderTasksPanel({
      tasks: [makeTask({ state: 'closed' })],
      capabilities: [],
      lang: 'he',
    });
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByRole('heading', { name: 'משימות' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'משימת שטח חדשה' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'עריכת משימה' })).not.toBeInTheDocument();
  });

  test('hides New area task button when incident is demobilizing', () => {
    renderTasksPanel({
      tasks: [makeTask()],
      subStatus: 'demobilizing',
    });
    expect(screen.queryByRole('button', { name: 'New area task' })).not.toBeInTheDocument();
  });
});
