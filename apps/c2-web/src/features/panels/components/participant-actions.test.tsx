import { ApiError, type OperationsApiClient } from '@sar/api-client';
import type { IncidentSummary, Team } from '@sar/contracts';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { P1, P2, TEAM_1, summary, teamFixture } from '../../../test/fixture-builders';
import { createManualClock } from '../../../test/manual-clock';
import { renderWithLocale } from '../../../test/render-with-locale';
import { createStaticAuthStore, type CapabilityGrantInput } from '../../../test/static-auth-store';
import { incidentSummary } from '../../../test/static-incident-store';
import { NowProvider } from '../../../shared/lib/use-now';
import {
  createUiStore,
  participantTarget,
  UiStateProvider,
} from '../../../shared/ui-state/ui-state';
import { AuthProvider } from '../../auth';
import { CommandsProvider } from '../../commands';
import {
  IncidentStoreProvider,
  type IncidentState,
  type IncidentStore,
  type Participant,
} from '../../incident-state';
import { ParticipantDetails } from './participant-details';
import { ParticipantList } from './participant-list';

const NOW = Date.parse('2026-11-28T09:15:00.000Z');
const ALPHA_TEAM: Team = teamFixture(TEAM_1, 'Alpha', { leaderParticipationId: P1 });

const PENDING_CASUAL: Participant = {
  participationId: P2,
  summary: {
    ...summary(P2, 'Casual Dana'),
    state: 'pending-approval',
    trustLevel: 'casual',
    qualifications: ['medical'],
    version: 3,
  },
};

const ACTIVE_TRAINED: Participant = {
  participationId: P1,
  summary: {
    ...summary(P1, 'Trained Avi'),
    state: 'scanning',
    trustLevel: 'tl-qualified',
    teamId: TEAM_1,
    qualifications: ['mountain-rescue'],
    version: 7,
  },
};

function makeStore({
  incident = incidentSummary('inc-1', 'exercise'),
  participants = [ACTIVE_TRAINED, PENDING_CASUAL],
  teams = [ALPHA_TEAM],
  resync = vi.fn(),
}: {
  incident?: IncidentSummary;
  participants?: readonly Participant[];
  teams?: readonly Team[];
  resync?: () => void;
} = {}): IncidentStore {
  const idle = { status: 'idle', lastSeq: undefined } as const;
  const state: IncidentState = {
    incident,
    participants: Object.fromEntries(participants.map((p) => [p.participationId, p])),
    participantIds: participants.map((p) => p.participationId),
    referencePoints: {},
    referencePointIds: [],
    subjects: {},
    subjectIds: [],
    teams: Object.fromEntries(teams.map((team) => [team.teamId, team])),
    teamIds: teams.map((team) => team.teamId),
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

function renderWithActions({
  incident = incidentSummary('inc-1', 'exercise'),
  participants = [ACTIVE_TRAINED, PENDING_CASUAL],
  capabilities = [
    'participants.approve',
    'participants.release',
    'participants.remove',
  ] as readonly CapabilityGrantInput[],
  operations = {} as Partial<OperationsApiClient>,
  resync = vi.fn(),
  lang = 'en',
  selectedId,
}: {
  incident?: IncidentSummary;
  participants?: readonly Participant[];
  capabilities?: readonly CapabilityGrantInput[];
  operations?: Partial<OperationsApiClient>;
  resync?: () => void;
  lang?: string;
  selectedId?: string;
} = {}) {
  const ops = {
    approveParticipation: vi.fn().mockResolvedValue({}),
    rejectParticipation: vi.fn().mockResolvedValue({}),
    releaseParticipation: vi.fn().mockResolvedValue({}),
    removeParticipation: vi.fn().mockResolvedValue({}),
    ...operations,
  } as unknown as OperationsApiClient;
  const uiStore = createUiStore();
  if (selectedId) uiStore.actions.select(participantTarget(selectedId));
  const incidentStore = makeStore({ incident, participants, resync });
  const view = renderWithLocale(
    <AuthProvider authStore={createStaticAuthStore(capabilities)}>
      <CommandsProvider operations={ops}>
        <IncidentStoreProvider incidentStore={incidentStore}>
          <UiStateProvider uiStore={uiStore}>
            <NowProvider clock={createManualClock(NOW)}>
              <ParticipantList />
              <ParticipantDetails />
            </NowProvider>
          </UiStateProvider>
        </IncidentStoreProvider>
      </CommandsProvider>
    </AuthProvider>,
    { lang },
  );
  return { ...view, ops, resync, uiStore };
}

describe('S6-23 participant qualification filter, team names, and actions', () => {
  test('filters by qualification tag and resolves team name from incident-state (AC 1, FR-308 AC 2)', async () => {
    const user = userEvent.setup();
    renderWithActions();

    expect(screen.getByText(/Team: Alpha/)).toBeInTheDocument();

    const qualSelect = screen.getByRole('combobox', { name: 'Filter by qualification' });
    await user.selectOptions(qualSelect, 'medical');
    expect(screen.getByText('Casual Dana')).toBeInTheDocument();
    expect(screen.queryByText('Trained Avi')).not.toBeInTheDocument();

    await user.selectOptions(qualSelect, 'mountain-rescue');
    expect(screen.getByText('Trained Avi')).toBeInTheDocument();
    expect(screen.queryByText('Casual Dana')).not.toBeInTheDocument();
  });

  test('approves and rejects pending participant with expectedVersion and optional reason (AC 2, FR-305 AC 2-3, AC 5)', async () => {
    const user = userEvent.setup();
    const { ops } = renderWithActions({ selectedId: P2 });

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(ops.approveParticipation).toHaveBeenCalledWith(P2, { expectedVersion: 3 });

    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const reasonInput = screen.getByRole('textbox', { name: 'Rejection reason (optional)' });
    await user.type(reasonInput, 'Underage volunteer');
    await user.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(ops.rejectParticipation).toHaveBeenCalledWith(P2, {
      reason: 'Underage volunteer',
      expectedVersion: 3,
    });
  });

  test('releases and removes active participant with confirmation prompt and optional reason (AC 2, FR-318, FR-319)', async () => {
    const user = userEvent.setup();
    const { ops } = renderWithActions({ selectedId: P1 });

    await user.click(screen.getByRole('button', { name: 'Release' }));
    expect(ops.releaseParticipation).toHaveBeenCalledWith(P1, { expectedVersion: 7 });

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByText('Remove Trained Avi from this incident?')).toBeInTheDocument();
    const reasonInput = screen.getByRole('textbox', { name: 'Removal reason (optional)' });
    await user.type(reasonInput, 'Left safety perimeter');
    await user.click(screen.getByRole('button', { name: 'Confirm removal' }));
    expect(ops.removeParticipation).toHaveBeenCalledWith(P1, {
      reason: 'Left safety perimeter',
      expectedVersion: 7,
    });
  });

  test('surfaces 409 concurrency conflict details and triggers operations resync (AC 2, FR-709)', async () => {
    const user = userEvent.setup();
    const conflict = new ApiError(409, {
      type: 'about:blank',
      status: 409,
      reasonCode: 'concurrency.version-conflict',
      data: {
        currentVersion: 4,
        changedBy: 'Commander Dana',
        changedAt: '2026-11-28T09:10:00.000Z',
      },
    } as never);
    const { resync } = renderWithActions({
      selectedId: P2,
      operations: {
        approveParticipation: vi.fn().mockRejectedValue(conflict),
      },
    });

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Commander Dana/);
    expect(resync).toHaveBeenCalledWith('operations');
  });

  test('hides actions when capabilities are missing or incident is closed (AC 4, FR-214)', () => {
    const { unmount } = renderWithActions({ selectedId: P2, capabilities: [] });
    const details = screen.getByRole('region', { name: 'Participant details' });
    expect(within(details).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(within(details).queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    expect(within(details).queryByRole('button', { name: 'Release' })).not.toBeInTheDocument();
    expect(within(details).queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    unmount();

    const closed = { ...incidentSummary('inc-1', 'exercise'), state: 'closed' };
    renderWithActions({ incident: closed, selectedId: P2 });
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
  });

  test('renders qualification filter and participant actions in Hebrew RTL (NFR-1001)', async () => {
    const user = userEvent.setup();
    const { uiStore } = renderWithActions({ lang: 'he' });
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('combobox', { name: 'סינון לפי הכשרה' })).toBeInTheDocument();

    act(() => uiStore.actions.select(participantTarget(P2)));
    expect(screen.getByRole('button', { name: 'אישור' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'הסרה' }));
    expect(screen.getByText('להסיר את Casual Dana מהאירוע?')).toBeInTheDocument();
  });
});
