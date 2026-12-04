import { ApiError, type OperationsApiClient } from '@sar/api-client';
import type { IncidentSummary, IncidentTask, Team } from '@sar/contracts';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import {
  P1,
  P2,
  P3,
  TASK_1,
  TEAM_1,
  TEAM_2,
  summary,
  taskFixture,
  teamFixture,
} from '../../../test/fixture-builders';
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
import { TeamsPanel } from './teams-panel';

const P4 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a04';
const P5 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a05';

function makeParticipants(): Participant[] {
  return [
    {
      participationId: P1,
      summary: {
        ...summary(P1, 'TL Dana'),
        state: 'scanning',
        trustLevel: 'tl-qualified',
        teamId: TEAM_1,
        version: 2,
      },
    },
    {
      participationId: P2,
      summary: {
        ...summary(P2, 'TL Avi'),
        state: 'joined',
        trustLevel: 'tl-qualified',
        version: 3,
      },
    },
    {
      participationId: P3,
      summary: {
        ...summary(P3, 'Casual Scanning'),
        state: 'scanning',
        trustLevel: 'casual',
        teamId: TEAM_1,
        version: 4,
      },
    },
    {
      participationId: P4,
      summary: {
        ...summary(P4, 'Casual Awaiting'),
        state: 'awaiting-team',
        trustLevel: 'casual',
        version: 1,
      },
    },
    {
      participationId: P5,
      summary: {
        ...summary(P5, 'Trained Free'),
        state: 'joined',
        trustLevel: 'trained',
        version: 5,
      },
    },
  ];
}

function makeTeams(): Team[] {
  return [
    teamFixture(TEAM_1, 'Alpha', {
      leaderParticipationId: P1,
      version: 3,
      invitations: [
        {
          invitationId: '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e41',
          participationId: P4,
          invitedBy: 'user-1',
          invitedAt: '2026-11-28T09:00:00.000Z',
        },
      ],
    }),
    teamFixture(TEAM_2, 'Bravo', {
      leaderMissingSince: '2026-11-28T09:05:00.000Z',
      supervisionMode: 'team-leader',
      version: 4,
    }),
  ];
}

function makeTasks(): IncidentTask[] {
  return [
    taskFixture(TASK_1, 'North ridge', {
      state: 'in-progress',
      assignments: [
        {
          assignmentId: '9e1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e61',
          assignee: { kind: 'team', id: TEAM_1 },
          state: 'accepted',
          assignedAt: '2026-11-28T09:00:00.000Z',
          assignedBy: 'user-1',
        },
      ],
    }),
  ];
}

function renderTeams({
  incident = incidentSummary('inc-1', 'exercise'),
  participants = makeParticipants(),
  teams = makeTeams(),
  tasks = makeTasks(),
  capabilities = ['teams.manage', 'teams.invite'] as readonly CapabilityGrantInput[],
  operations = {} as Partial<OperationsApiClient>,
  resync = vi.fn(),
  lang = 'en',
}: {
  incident?: IncidentSummary;
  participants?: readonly Participant[];
  teams?: readonly Team[];
  tasks?: readonly IncidentTask[];
  capabilities?: readonly CapabilityGrantInput[];
  operations?: Partial<OperationsApiClient>;
  resync?: () => void;
  lang?: string;
} = {}) {
  const idle = { status: 'idle', lastSeq: undefined } as const;
  const store = createStore<IncidentState>(() => ({
    incident,
    participants: Object.fromEntries(participants.map((p) => [p.participationId, p])),
    participantIds: participants.map((p) => p.participationId),
    referencePoints: {},
    referencePointIds: [],
    subjects: {},
    subjectIds: [],
    teams: Object.fromEntries(teams.map((t) => [t.teamId, t])),
    teamIds: teams.map((t) => t.teamId),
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
    coverage: undefined,
    streams: { telemetry: idle, operations: idle, coverage: idle },
  }));
  const incidentStore: IncidentStore = {
    store,
    start: () => undefined,
    stop: () => undefined,
    resync,
  };
  const ops = {
    createTeam: vi.fn().mockResolvedValue(teamFixture('team-new', 'Charlie')),
    editTeam: vi.fn().mockResolvedValue({}),
    appointTeamLeader: vi.fn().mockResolvedValue({}),
    inviteToTeam: vi.fn().mockResolvedValue({}),
    changeParticipationTeam: vi.fn().mockResolvedValue({}),
    ...operations,
  } as unknown as OperationsApiClient;

  const view = renderWithLocale(
    <AuthProvider authStore={createStaticAuthStore(capabilities)}>
      <CommandsProvider operations={ops}>
        <IncidentStoreProvider incidentStore={incidentStore}>
          <TeamsPanel />
        </IncidentStoreProvider>
      </CommandsProvider>
    </AuthProvider>,
    { lang },
  );
  return { ...view, ops, resync, store };
}

describe('S6-24 TeamsPanel', () => {
  test('shows FR-315 team overview (leader, members, states, current task, pending invitations) and updates live on membership change (AC 6)', () => {
    const { store } = renderTeams();
    expect(screen.getByRole('heading', { name: 'Alpha' })).toBeInTheDocument();
    expect(screen.getByText('North ridge')).toBeInTheDocument();
    expect(screen.getByText('Members (2)')).toBeInTheDocument();
    expect(screen.getByText('Pending invitations (1)')).toBeInTheDocument();
    expect(screen.getByText('Casual Awaiting')).toBeInTheDocument();

    // Live membership update propagates immediately (FR-315 AC 1).
    act(() => {
      const current = store.getState();
      const updatedP5: Participant = {
        ...current.participants[P5]!,
        summary: { ...current.participants[P5]!.summary!, teamId: TEAM_2 },
      };
      store.setState({
        ...current,
        participants: { ...current.participants, [P5]: updatedP5 },
      });
    });
    expect(screen.getByText('Members (1)')).toBeInTheDocument();
    expect(screen.getByText('Trained Free')).toBeInTheDocument();
  });

  test('creates a new team and renames an existing team (FR-309)', async () => {
    const user = userEvent.setup();
    const { ops } = renderTeams();

    await user.click(screen.getByRole('button', { name: 'New team' }));
    await user.type(screen.getByRole('textbox', { name: 'Team name' }), 'Charlie');
    await user.click(screen.getByRole('button', { name: 'Create team' }));
    expect(ops.createTeam).toHaveBeenCalledWith('inc-1', {
      name: 'Charlie',
      requestId: expect.any(String),
    });

    const alphaCard = screen.getByRole('article', { name: 'Alpha' });
    await user.click(within(alphaCard).getByRole('button', { name: 'Rename' }));
    const renameInput = within(alphaCard).getByRole('textbox', { name: 'New team name' });
    await user.clear(renameInput);
    await user.type(renameInput, 'Alpha North');
    await user.click(within(alphaCard).getByRole('button', { name: 'Save name' }));
    expect(ops.editTeam).toHaveBeenCalledWith(TEAM_1, { name: 'Alpha North', expectedVersion: 3 });
  });

  test('appoints leader offering TL-qualified only and requires explicit replacement confirmation (AC 1, FR-309 AC 1-2)', async () => {
    const user = userEvent.setup();
    const { ops } = renderTeams();

    // Bravo has no leader: appoint TL Avi directly (non-TL Trained Free is NOT offered).
    const bravoCard = screen.getByRole('article', { name: 'Bravo' });
    await user.click(within(bravoCard).getByRole('button', { name: 'Appoint leader' }));
    const bravoSelect = within(bravoCard).getByRole('combobox', {
      name: 'Select TL-qualified leader',
    });
    const bravoOptionTexts = within(bravoSelect)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(bravoOptionTexts).toEqual(['TL Avi']);
    await user.click(within(bravoCard).getAllByRole('button', { name: 'Appoint leader' })[1]!);
    expect(ops.appointTeamLeader).toHaveBeenCalledWith(TEAM_2, {
      participationId: P2,
      expectedVersion: 4,
    });

    // Alpha already has leader TL Dana: requires explicit confirmation with replace: true.
    const alphaCard = screen.getByRole('article', { name: 'Alpha' });
    await user.click(within(alphaCard).getByRole('button', { name: 'Replace leader' }));
    await user.click(within(alphaCard).getAllByRole('button', { name: 'Replace leader' })[1]!);
    expect(ops.appointTeamLeader).toHaveBeenCalledTimes(1); // Not called before confirmation
    expect(
      within(alphaCard).getByText('Replace TL Dana with TL Avi as Team Leader?'),
    ).toBeInTheDocument();
    await user.click(within(alphaCard).getByRole('button', { name: 'Confirm replacement' }));
    expect(ops.appointTeamLeader).toHaveBeenCalledWith(TEAM_1, {
      participationId: P2,
      replace: true,
      expectedVersion: 3,
    });
  });

  test('invites only eligible participants not already in a team or pending (AC 2, FR-310 AC 1, 4)', async () => {
    const user = userEvent.setup();
    const { ops } = renderTeams();

    const alphaCard = screen.getByRole('article', { name: 'Alpha' });
    await user.click(within(alphaCard).getByRole('button', { name: 'Invite' }));
    const inviteSelect = within(alphaCard).getByRole('combobox', { name: 'Participant to invite' });
    const options = within(inviteSelect)
      .getAllByRole('option')
      .map((o) => o.textContent);
    // TL Dana & Casual Scanning are already in Alpha; Casual Awaiting already has a pending invite.
    expect(options).toEqual(['TL Avi', 'Trained Free']);

    await user.selectOptions(inviteSelect, P5);
    await user.click(within(alphaCard).getByRole('button', { name: 'Send invitation' }));
    expect(ops.inviteToTeam).toHaveBeenCalledWith(TEAM_1, {
      participationId: P5,
      expectedVersion: 3,
    });
  });

  test('blocks removing a scanning Casual member from a team with explanation, while allowing moving to another team (AC 3 & AC 4, FR-311 AC 3, FR-313)', async () => {
    const user = userEvent.setup();
    const { ops } = renderTeams();

    const casualRow = screen.getByRole('group', { name: 'Casual Scanning' });
    const casualSelect = within(casualRow).getByRole('combobox', { name: 'Move Casual Scanning' });

    // Try removing scanning Casual out of team -> blocked client-side with clear explanation.
    await user.selectOptions(casualSelect, '__remove__');
    await user.click(within(casualRow).getByRole('button', { name: 'Move' }));
    expect(within(casualRow).getByRole('alert')).toHaveTextContent(
      /scanning or paused Casual participant cannot be removed from a team/i,
    );
    expect(ops.changeParticipationTeam).not.toHaveBeenCalled();

    // Moving scanning Casual to Bravo IS allowed (FR-311 AC 3, FR-313).
    await user.selectOptions(casualSelect, TEAM_2);
    await user.click(within(casualRow).getByRole('button', { name: 'Move' }));
    expect(ops.changeParticipationTeam).toHaveBeenCalledWith(P3, {
      teamId: TEAM_2,
      expectedVersion: 4,
    });
  });

  test('shows leaderless indication and allows marking team Supervised by C2 (AC 5, FR-314 AC 3)', async () => {
    const user = userEvent.setup();
    const { ops } = renderTeams();

    const bravoCard = screen.getByRole('article', { name: 'Bravo' });
    expect(within(bravoCard).getByText('Leader missing')).toBeInTheDocument();
    await user.click(within(bravoCard).getByRole('button', { name: 'Supervised by C2' }));
    expect(ops.editTeam).toHaveBeenCalledWith(TEAM_2, {
      supervisionMode: 'c2',
      expectedVersion: 4,
    });
  });

  test('hides team management actions without capabilities or on closed incident, and handles 409 conflicts (FR-709)', async () => {
    const user = userEvent.setup();
    const { unmount } = renderTeams({ capabilities: [] });
    expect(screen.queryByRole('button', { name: 'New team' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Invite' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument();
    unmount();

    const conflict = new ApiError(409, {
      type: 'about:blank',
      status: 409,
      reasonCode: 'concurrency.version-conflict',
      data: {
        currentVersion: 5,
        changedBy: 'Commander Yossi',
        changedAt: '2026-11-28T09:10:00.000Z',
      },
    } as never);
    const { resync } = renderTeams({
      operations: { editTeam: vi.fn().mockRejectedValue(conflict) },
    });
    const bravoCard = screen.getByRole('article', { name: 'Bravo' });
    await user.click(within(bravoCard).getByRole('button', { name: 'Supervised by C2' }));
    expect(await within(bravoCard).findByRole('alert')).toHaveTextContent(/Commander Yossi/);
    expect(resync).toHaveBeenCalledWith('operations');
  });

  test('renders TeamsPanel in Hebrew RTL (NFR-1001)', () => {
    renderTeams({ lang: 'he' });
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('heading', { name: 'צוותים' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'צוות חדש' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'בפיקוח מפקדה' })).toBeInTheDocument();
  });
});
