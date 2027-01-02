import { ApiError, type OperationsApiClient } from '@sar/api-client';
import type { AccountabilityItem, IncidentSummary, Team } from '@sar/contracts';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { P1, P2, TEAM_1, summary, teamFixture } from '../../../test/fixture-builders';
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
import { AccountabilityPanel } from './accountability-panel';

const TEAM_ALPHA: Team = teamFixture(TEAM_1, 'Alpha');

const LIVE_PARTICIPANTS: Participant[] = [
  {
    participationId: P1,
    summary: { ...summary(P1, 'Removed Searcher'), state: 'removed', teamId: TEAM_1, version: 5 },
  },
  {
    participationId: P2,
    summary: { ...summary(P2, 'Active Searcher'), state: 'scanning', teamId: TEAM_1, version: 2 },
  },
];

const ACCOUNTABILITY_ITEMS: AccountabilityItem[] = [
  {
    participationId: P1,
    displayName: 'Removed Searcher',
    state: 'removed',
    isSimulated: false,
    teamId: TEAM_1,
    endReason: 'removed',
  },
  {
    participationId: P2,
    displayName: 'Active Searcher',
    state: 'scanning',
    isSimulated: true,
    teamId: TEAM_1,
  },
];

function makeStore({
  incident = incidentSummary('inc-1', 'exercise'),
  resync = vi.fn(),
}: {
  incident?: IncidentSummary;
  resync?: () => void;
} = {}): IncidentStore {
  const idle = { status: 'idle', lastSeq: undefined } as const;
  const state: IncidentState = {
    incident,
    participants: Object.fromEntries(LIVE_PARTICIPANTS.map((p) => [p.participationId, p])),
    participantIds: LIVE_PARTICIPANTS.map((p) => p.participationId),
    referencePoints: {},
    referencePointIds: [],
    subjects: {},
    subjectIds: [],
    teams: { [TEAM_1]: TEAM_ALPHA },
    teamIds: [TEAM_1],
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

function renderAccountability({
  incident = incidentSummary('inc-1', 'exercise'),
  capabilities = ['accountability.view', 'participants.remove'] as readonly CapabilityGrantInput[],
  operations = {} as Partial<OperationsApiClient>,
  resync = vi.fn(),
  lang = 'en',
}: {
  incident?: IncidentSummary;
  capabilities?: readonly CapabilityGrantInput[];
  operations?: Partial<OperationsApiClient>;
  resync?: () => void;
  lang?: string;
} = {}) {
  const ops = {
    getAccountability: vi.fn().mockResolvedValue({ items: ACCOUNTABILITY_ITEMS }),
    markParticipationAccountedFor: vi.fn().mockResolvedValue({}),
    ...operations,
  } as unknown as OperationsApiClient;
  const view = renderWithLocale(
    <AuthProvider authStore={createStaticAuthStore(capabilities)}>
      <CommandsProvider operations={ops}>
        <IncidentStoreProvider incidentStore={makeStore({ incident, resync })}>
          <AccountabilityPanel />
        </IncidentStoreProvider>
      </CommandsProvider>
    </AuthProvider>,
    { lang },
  );
  return { ...view, ops, resync };
}

describe('S6-23 AccountabilityPanel team resolution and mark-accounted-for (FR-212 AC 2-3)', () => {
  test('shows resolved team name, keeps absent phone as em-dash, validates mandatory note, and calls markParticipationAccountedFor', async () => {
    const user = userEvent.setup();
    const { ops } = renderAccountability();

    expect(await screen.findByText('Removed Searcher')).toBeInTheDocument();
    expect(screen.getAllByText('Alpha')).toHaveLength(2);
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);

    // Only the removed participant gets the "Mark accounted for" button.
    const markButtons = screen.getAllByRole('button', { name: 'Mark accounted for' });
    expect(markButtons).toHaveLength(1);

    await user.click(markButtons[0]!);
    await user.click(screen.getByRole('button', { name: 'Confirm accounted for' }));
    expect(screen.getByRole('alert')).toHaveTextContent('A note (1–1000 characters) is required.');
    expect(ops.markParticipationAccountedFor).not.toHaveBeenCalled();

    const noteInput = screen.getByRole('textbox', { name: 'Accountability note (required)' });
    await user.type(noteInput, 'Confirmed safe by phone at staging area');
    await user.click(screen.getByRole('button', { name: 'Confirm accounted for' }));

    expect(ops.markParticipationAccountedFor).toHaveBeenCalledWith(P1, {
      note: 'Confirmed safe by phone at staging area',
      expectedVersion: 5,
    });
    expect(ops.getAccountability).toHaveBeenCalledTimes(2);
  });

  test('handles 409 version conflict on mark-accounted-for and triggers operations resync (FR-709)', async () => {
    const user = userEvent.setup();
    const conflict = new ApiError(409, {
      type: 'about:blank',
      status: 409,
      reasonCode: 'concurrency.version-conflict',
      data: {
        currentVersion: 6,
        changedBy: 'Operator Avi',
        changedAt: '2026-11-28T09:12:00.000Z',
      },
    } as never);
    const { resync } = renderAccountability({
      operations: {
        markParticipationAccountedFor: vi.fn().mockRejectedValue(conflict),
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Mark accounted for' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Accountability note (required)' }),
      'Safe at base',
    );
    await user.click(screen.getByRole('button', { name: 'Confirm accounted for' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Operator Avi/);
    expect(resync).toHaveBeenCalledWith('operations');
  });

  test('hides mark-accounted-for without participants.remove capability or when incident is closed (AC 4)', async () => {
    const { unmount } = renderAccountability({ capabilities: ['accountability.view'] });
    expect(await screen.findByText('Removed Searcher')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark accounted for' })).not.toBeInTheDocument();
    unmount();

    const closed = { ...incidentSummary('inc-1', 'exercise'), state: 'closed' };
    renderAccountability({ incident: closed });
    expect(await screen.findByText('Removed Searcher')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark accounted for' })).not.toBeInTheDocument();
  });

  test('renders removed accountability actions in Hebrew RTL', async () => {
    renderAccountability({ lang: 'he' });
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(await screen.findByRole('button', { name: 'סימון כנמצא בבטחה' })).toBeInTheDocument();
  });
});

describe('S16-03 blocked participants (FR-113 AC 4)', () => {
  test('a blocked participant is marked as such and can be accounted for', async () => {
    renderAccountability({
      operations: {
        getAccountability: vi.fn().mockResolvedValue({
          items: [{ ...ACCOUNTABILITY_ITEMS[1]!, blocked: true }],
        }),
      },
    });

    expect(await screen.findByText('Blocked: not checked out')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark accounted for' })).toBeInTheDocument();
  });

  test('a block that happens while the panel is open appears without a reload', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const getAccountability = vi
        .fn()
        .mockResolvedValueOnce({ items: [ACCOUNTABILITY_ITEMS[1]!] })
        .mockResolvedValue({ items: [{ ...ACCOUNTABILITY_ITEMS[1]!, blocked: true }] });
      renderAccountability({ operations: { getAccountability } });
      expect(await screen.findByText('Active Searcher')).toBeInTheDocument();
      expect(screen.queryByText('Blocked: not checked out')).not.toBeInTheDocument();

      await act(() => vi.advanceTimersByTimeAsync(5_000));

      expect(screen.getByText('Blocked: not checked out')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
