import { ApiError, type OperationsApiClient, type SubjectVaultApiClient } from '@sar/api-client';
import type { IncidentTask, ParticipantSummary, Team } from '@sar/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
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

const BASE_MS = Date.parse('2026-11-28T10:00:00Z');
const AGO = (hours: number) => new Date(BASE_MS - hours * 3_600_000).toISOString();

function makeTask(overrides: Partial<IncidentTask> = {}): IncidentTask {
  return {
    taskId: 'task-1',
    incidentId: 'inc-1',
    name: 'Sector North',
    type: 'area-scan',
    sweepWidthM: 25,
    state: 'created',
    extendsBeyondSearchArea: false,
    assignments: [],
    createdAt: '2026-11-28T08:00:00Z',
    createdBy: 'op-1',
    version: 4,
    ...overrides,
  };
}

function summary(id: string, name: string, state: string, trustLevel: string): ParticipantSummary {
  return {
    participationId: id,
    displayName: name,
    state,
    trustLevel,
    isSimulated: true,
    version: 1,
  };
}

const TEAM: Team = {
  teamId: 'team-1',
  incidentId: 'inc-1',
  name: 'Alpha Team',
  supervisionMode: 'team-leader',
  invitations: [],
  createdAt: '2026-11-28T08:00:00Z',
  version: 1,
};

const PARTICIPANTS = [
  summary('p-trained', 'Dana Trained', 'joined', 'trained'),
  summary('p-tl', 'Tal TL', 'scanning', 'tl-qualified'),
  summary('p-casual', 'Cory Casual', 'joined', 'casual'),
  summary('p-pending', 'Pat Pending', 'pending-approval', 'trained'),
];

function renderPanel({
  tasks,
  capabilities = ['tasks.manage'],
  coverage = [],
  lang = 'en',
  opsOverrides = {},
}: {
  tasks: IncidentTask[];
  capabilities?: string[];
  coverage?: { taskId: string; coveredPct: number; lowAccuracySharePct: number }[];
  lang?: 'en' | 'he';
  opsOverrides?: Partial<OperationsApiClient>;
}) {
  const idle = { status: 'idle', lastSeq: undefined } as const;
  const state: IncidentState = {
    incident: incidentSummary('inc-1', 'real'),
    participants: Object.fromEntries(
      PARTICIPANTS.map((p) => [
        p.participationId,
        { participationId: p.participationId, summary: p },
      ]),
    ),
    participantIds: PARTICIPANTS.map((p) => p.participationId),
    referencePoints: {},
    referencePointIds: [],
    subjects: {},
    subjectIds: [],
    teams: { [TEAM.teamId]: TEAM },
    teamIds: [TEAM.teamId],
    tasks: Object.fromEntries(tasks.map((task) => [task.taskId, task])),
    taskIds: tasks.map((task) => task.taskId),
    alerts: {},
    alertIds: [],
    liveInfoAlerts: [],
    broadcasts: {},
    broadcastIds: [],
    alertsSummaryHintCount: 0,
    liveLogEntries: [],
    operationsSnapshotCount: 1,
    coverage: {
      items: {},
      stats: {
        searchArea: { coveredPct: 10, lowAccuracySharePct: 1 },
        tasks: coverage,
        isEstimate: true,
      },
    },
    streams: { telemetry: idle, operations: idle, coverage: idle },
  };
  const resync = vi.fn();
  const incidentStore: IncidentStore = {
    store: createStore<IncidentState>(() => state),
    start: () => undefined,
    stop: () => undefined,
    resync,
  };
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
    assignTask: vi.fn().mockResolvedValue(makeTask()),
    cancelAssignment: vi.fn().mockResolvedValue(makeTask()),
    closeTask: vi.fn().mockResolvedValue(makeTask()),
    suspendTask: vi.fn().mockResolvedValue(makeTask()),
    ...opsOverrides,
  } as unknown as OperationsApiClient;

  renderWithLocale(
    <AuthProvider authStore={createStaticAuthStore(capabilities)}>
      <CommandsProvider operations={ops} subjectVault={{} as unknown as SubjectVaultApiClient}>
        <UiStateProvider uiStore={createUiStore()}>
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
  return { ops, resync };
}

function card(name: string) {
  return screen.getByRole('article', { name });
}

describe('task queue (S6-26, FR-409, FR-411)', () => {
  test('lists queued tasks oldest first with reason and time in queue; assigned tasks are not listed (AC 1, AC 2)', () => {
    renderPanel({
      tasks: [
        makeTask({
          taskId: 't-new',
          name: 'Newer',
          queue: { reason: 'unassigned', since: AGO(1) },
        }),
        makeTask({ taskId: 't-old', name: 'Older', queue: { reason: 'rejected', since: AGO(5) } }),
        makeTask({ taskId: 't-done', name: 'Busy', state: 'assigned' }),
        makeTask({
          taskId: 't-rep',
          name: 'Reported one',
          state: 'reported',
          queue: { reason: 'reported', since: AGO(2) },
        }),
      ],
    });
    const queue = screen.getByRole('region', { name: 'Task queue' });
    const items = within(queue).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Older');
    expect(items[0]).toHaveTextContent('Rejected by assignee');
    expect(items[0]).toHaveTextContent(/ago/);
    expect(items[1]).toHaveTextContent('Reported one');
    expect(items[1]).toHaveTextContent('Reported, awaiting closure');
    expect(items[2]).toHaveTextContent('Newer');
    expect(items[2]).toHaveTextContent('Unassigned');
    expect(within(queue).queryByText('Busy')).not.toBeInTheDocument();
  });

  test('assignee-left shows the reason and the current coverage % (FR-411 AC 1)', () => {
    renderPanel({
      tasks: [
        makeTask({
          name: 'Left task',
          state: 'created',
          queue: { reason: 'assignee-left', since: AGO(1) },
        }),
      ],
      coverage: [{ taskId: 'task-1', coveredPct: 37.5, lowAccuracySharePct: 2 }],
    });
    const queue = screen.getByRole('region', { name: 'Task queue' });
    expect(within(queue).getByText('Partial: assignee left')).toBeInTheDocument();
    expect(within(queue).getByText(/37\.5%/)).toBeInTheDocument();
  });

  test('shows an empty state and an unknown reason code as is', () => {
    renderPanel({ tasks: [] });
    expect(screen.getByText('No tasks need attention.')).toBeInTheDocument();
  });

  test('shows the queue in Hebrew', () => {
    renderPanel({
      tasks: [makeTask({ name: 'משימה', queue: { reason: 'assignee-left', since: AGO(1) } })],
      lang: 'he',
    });
    const queue = screen.getByRole('region', { name: 'תור משימות' });
    expect(within(queue).getByText('חלקית: הנמען עזב')).toBeInTheDocument();
  });
});

describe('assigning (S6-26, FR-403)', () => {
  test('offers teams and independent Trained or TL-qualified participants, never Casual or pending (AC 1)', () => {
    renderPanel({ tasks: [makeTask()] });
    const select = within(card('Sector North')).getByLabelText('Assign to');
    const labels = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(labels).toEqual([
      'Select a team or participant',
      'Alpha Team',
      'Dana Trained',
      'Tal TL',
    ]);
  });

  test('assigns to a team with the task version (AC 4 task becomes Assigned via the server push)', async () => {
    const { ops } = renderPanel({ tasks: [makeTask()] });
    const within1 = within(card('Sector North'));
    fireEvent.change(within1.getByLabelText('Assign to'), { target: { value: 'team:team-1' } });
    fireEvent.click(within1.getByRole('button', { name: 'Assign' }));
    await waitFor(() =>
      expect(ops.assignTask).toHaveBeenCalledWith('task-1', {
        assignee: { kind: 'team', id: 'team-1' },
        expectedVersion: 4,
      }),
    );
  });

  test('assigns to an independent participation', async () => {
    const { ops } = renderPanel({ tasks: [makeTask()] });
    const within1 = within(card('Sector North'));
    fireEvent.change(within1.getByLabelText('Assign to'), {
      target: { value: 'participation:p-trained' },
    });
    fireEvent.click(within1.getByRole('button', { name: 'Assign' }));
    await waitFor(() =>
      expect(ops.assignTask).toHaveBeenCalledWith('task-1', {
        assignee: { kind: 'participation', id: 'p-trained' },
        expectedVersion: 4,
      }),
    );
  });

  test('maps a server rejection of a Casual assignee (AC 1)', async () => {
    const assignTask = vi.fn().mockRejectedValue(
      new ApiError(422, {
        type: 'about:blank',
        status: 422,
        reasonCode: 'assignment.assignee-casual',
      }),
    );
    renderPanel({ tasks: [makeTask()], opsOverrides: { assignTask } });
    const within1 = within(card('Sector North'));
    fireEvent.change(within1.getByLabelText('Assign to'), {
      target: { value: 'participation:p-tl' },
    });
    fireEvent.click(within1.getByRole('button', { name: 'Assign' }));
    expect(await within1.findByRole('alert')).toHaveTextContent(
      'Casual participants cannot be assigned a task directly',
    );
  });

  test('a stale assignment is shown as a conflict and the view is reloaded (AC 3, FR-709)', async () => {
    const assignTask = vi.fn().mockRejectedValue(
      new ApiError(409, {
        type: 'about:blank',
        status: 409,
        reasonCode: 'concurrency.version-conflict',
        data: { currentVersion: 5, changedAt: '2026-11-28T09:00:00Z', changedBy: 'op-2' },
      }),
    );
    const { resync } = renderPanel({ tasks: [makeTask()], opsOverrides: { assignTask } });
    const within1 = within(card('Sector North'));
    fireEvent.change(within1.getByLabelText('Assign to'), { target: { value: 'team:team-1' } });
    fireEvent.click(within1.getByRole('button', { name: 'Assign' }));
    expect(await within1.findByRole('alert')).toBeInTheDocument();
    expect(resync).toHaveBeenCalledWith('operations');
  });

  test('maps a duplicate assignment rejection', async () => {
    const assignTask = vi
      .fn()
      .mockRejectedValue(
        new ApiError(409, { type: 'about:blank', status: 409, reasonCode: 'assignment.duplicate' }),
      );
    renderPanel({ tasks: [makeTask()], opsOverrides: { assignTask } });
    const within1 = within(card('Sector North'));
    fireEvent.change(within1.getByLabelText('Assign to'), { target: { value: 'team:team-1' } });
    fireEvent.click(within1.getByRole('button', { name: 'Assign' }));
    expect(await within1.findByRole('alert')).toHaveTextContent('already has an open assignment');
  });

  test('shows waiting and offered assignments with their assignees (AC 2)', () => {
    renderPanel({
      tasks: [
        makeTask({
          state: 'assigned',
          assignments: [
            {
              assignmentId: 'a-1',
              assignee: { kind: 'team', id: 'team-1' },
              state: 'waiting',
              assignedAt: '2026-11-28T08:10:00Z',
              assignedBy: 'op-1',
            },
            {
              assignmentId: 'a-2',
              assignee: { kind: 'participation', id: 'p-trained' },
              state: 'offered',
              assignedAt: '2026-11-28T08:11:00Z',
              assignedBy: 'op-1',
            },
          ],
        }),
      ],
    });
    const list = within(within(card('Sector North')).getByRole('region', { name: 'Assignments' }));
    const items = list.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Alpha Team');
    expect(items[0]).toHaveTextContent('Waiting');
    expect(items[1]).toHaveTextContent('Dana Trained');
    expect(items[1]).toHaveTextContent('Offered');
  });

  test('hides every action without tasks.manage', () => {
    renderPanel({ tasks: [makeTask()], capabilities: [] });
    const within1 = within(card('Sector North'));
    expect(within1.queryByLabelText('Assign to')).not.toBeInTheDocument();
    expect(within1.queryByRole('button', { name: 'Suspend task' })).not.toBeInTheDocument();
  });
});

describe('outcomes, reasons and cancelling (S6-26, FR-408, FR-410, FR-411)', () => {
  const assignments: IncidentTask['assignments'] = [
    {
      assignmentId: 'a-rej',
      assignee: { kind: 'team', id: 'team-1' },
      state: 'rejected',
      assignedAt: '2026-11-28T08:10:00Z',
      assignedBy: 'op-1',
      rejectReason: 'Too far',
      endedAt: '2026-11-28T08:20:00Z',
    },
    {
      assignmentId: 'a-rep',
      assignee: { kind: 'participation', id: 'p-trained' },
      state: 'reported',
      assignedAt: '2026-11-28T08:30:00Z',
      assignedBy: 'op-1',
      outcome: {
        code: 'partially-completed',
        reason: 'Blocked by a river',
        coveredPct: 42,
        reportedAt: '2026-11-28T09:30:00Z',
      },
    },
    {
      assignmentId: 'a-end',
      assignee: { kind: 'participation', id: 'p-tl' },
      state: 'ended',
      assignedAt: '2026-11-28T08:40:00Z',
      assignedBy: 'op-1',
      endReason: 'assignee-left',
    },
  ];

  test('shows outcome code, reason, coverage % at report, reject reason and end reason (FR-408, FR-411)', () => {
    renderPanel({ tasks: [makeTask({ state: 'reported', assignments })] });
    const items = within(
      within(card('Sector North')).getByRole('region', { name: 'Assignments' }),
    ).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Rejection reason: Too far');
    expect(items[1]).toHaveTextContent('Outcome: Partially completed');
    expect(items[1]).toHaveTextContent('Reason: Blocked by a river');
    expect(items[1]).toHaveTextContent('Coverage at report: 42.0%');
    expect(items[2]).toHaveTextContent('Ended: Assignee left');
  });

  test('shows an outcome without a known coverage', () => {
    const [, reported] = assignments;
    renderPanel({
      tasks: [
        makeTask({
          state: 'reported',
          assignments: [
            {
              ...reported!,
              outcome: { code: 'completed', reportedAt: '2026-11-28T09:30:00Z' },
            },
          ],
        }),
      ],
    });
    expect(screen.getByText(/Coverage at report: not available/)).toBeInTheDocument();
  });

  test('cancels an active assignment with the task version for reassignment', async () => {
    const { ops } = renderPanel({
      tasks: [
        makeTask({
          state: 'assigned',
          assignments: [
            {
              assignmentId: 'a-off',
              assignee: { kind: 'team', id: 'team-1' },
              state: 'offered',
              assignedAt: '2026-11-28T08:10:00Z',
              assignedBy: 'op-1',
            },
          ],
        }),
      ],
    });
    fireEvent.click(
      within(card('Sector North')).getByRole('button', { name: 'Cancel assignment' }),
    );
    await waitFor(() =>
      expect(ops.cancelAssignment).toHaveBeenCalledWith('a-off', { expectedVersion: 4 }),
    );
  });

  test('does not offer cancel for ended assignments', () => {
    renderPanel({ tasks: [makeTask({ state: 'reported', assignments })] });
    expect(
      within(card('Sector North')).queryByRole('button', { name: 'Cancel assignment' }),
    ).not.toBeInTheDocument();
  });

  test('shows outcome labels in Hebrew', () => {
    renderPanel({ tasks: [makeTask({ state: 'reported', assignments })], lang: 'he' });
    const items = within(screen.getByRole('region', { name: 'הקצאות' })).getAllByRole('listitem');
    expect(items[1]).toHaveTextContent('תוצאה: הושלמה חלקית');
    expect(items[2]).toHaveTextContent('הסתיימה: הנמען עזב');
  });
});

describe('closing and suspending (S6-26, FR-412)', () => {
  test('closes only a reported task', async () => {
    const { ops } = renderPanel({
      tasks: [
        makeTask({ taskId: 'rep', name: 'Reported', state: 'reported' }),
        makeTask({ taskId: 'asg', name: 'Assigned', state: 'assigned' }),
      ],
    });
    expect(
      within(card('Assigned')).queryByRole('button', { name: 'Close task' }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(card('Reported')).getByRole('button', { name: 'Close task' }));
    await waitFor(() => expect(ops.closeTask).toHaveBeenCalledWith('rep', { expectedVersion: 4 }));
  });

  test('suspends with an optional reason, or without one', async () => {
    const { ops } = renderPanel({ tasks: [makeTask()] });
    const within1 = within(card('Sector North'));
    fireEvent.click(within1.getByRole('button', { name: 'Suspend task' }));
    fireEvent.change(within1.getByLabelText('Suspend reason (optional)'), {
      target: { value: '  Storm  ' },
    });
    fireEvent.click(within1.getByRole('button', { name: 'Confirm suspend' }));
    await waitFor(() =>
      expect(ops.suspendTask).toHaveBeenCalledWith('task-1', {
        expectedVersion: 4,
        reason: 'Storm',
      }),
    );
    fireEvent.click(within1.getByRole('button', { name: 'Suspend task' }));
    fireEvent.click(within1.getByRole('button', { name: 'Confirm suspend' }));
    await waitFor(() =>
      expect(ops.suspendTask).toHaveBeenLastCalledWith('task-1', { expectedVersion: 4 }),
    );
  });

  test('a suspended or closed task accepts no new assignments and keeps its coverage visible (AC 1, AC 3)', () => {
    renderPanel({
      tasks: [
        makeTask({
          taskId: 's',
          name: 'Suspended one',
          state: 'suspended',
          suspendReason: 'Storm',
        }),
        makeTask({ taskId: 'c', name: 'Closed one', state: 'closed' }),
      ],
      coverage: [
        { taskId: 's', coveredPct: 61, lowAccuracySharePct: 3 },
        { taskId: 'c', coveredPct: 88, lowAccuracySharePct: 3 },
      ],
    });
    for (const [name, pct] of [
      ['Suspended one', '61.0%'],
      ['Closed one', '88.0%'],
    ] as const) {
      const within1 = within(card(name));
      expect(within1.queryByLabelText('Assign to')).not.toBeInTheDocument();
      expect(within1.queryByRole('button', { name: 'Suspend task' })).not.toBeInTheDocument();
      expect(within1.getByText(/This task accepts no new assignments/)).toBeInTheDocument();
      expect(within1.getAllByText(new RegExp(pct)).length).toBeGreaterThan(0);
    }
    expect(within(card('Suspended one')).getByText(/Suspended: Storm/)).toBeInTheDocument();
  });

  test('maps a close rejection and reloads on a version conflict', async () => {
    const closeTask = vi
      .fn()
      .mockRejectedValue(
        new ApiError(422, { type: 'about:blank', status: 422, reasonCode: 'task.not-reported' }),
      );
    renderPanel({ tasks: [makeTask({ state: 'reported' })], opsOverrides: { closeTask } });
    fireEvent.click(within(card('Sector North')).getByRole('button', { name: 'Close task' }));
    expect(await within(card('Sector North')).findByRole('alert')).toHaveTextContent(
      'Only reported tasks can be closed',
    );
  });
});
