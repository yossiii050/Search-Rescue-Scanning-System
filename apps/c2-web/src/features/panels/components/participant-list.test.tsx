import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import {
  baseFixture,
  P1,
  P2,
  P3,
  participantUpsertedMessage,
  position,
  summary,
} from '../../../test/fixture-builders';
import { createManualClock } from '../../../test/manual-clock';
import { renderPanels } from '../../../test/render-panels';
import { renderWithLocale } from '../../../test/render-with-locale';
import { NowProvider } from '../../../shared/lib/use-now';
import {
  createUiStore,
  participantTarget,
  UiStateProvider,
} from '../../../shared/ui-state/ui-state';
import { createIncidentStore, IncidentStoreProvider, type Participant } from '../../incident-state';
import { ParticipantList } from './participant-list';

const NOW = Date.parse('2026-11-25T08:16:00.000Z');
const TEAM_ALPHA_ID = '22222222-2222-4222-8222-222222222201';
const P4 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a04';

const participants: Participant[] = [
  {
    participationId: P1,
    summary: {
      ...summary(P1, 'Searcher 01'),
      state: 'scanning',
      trustLevel: 'tl-qualified',
      teamId: TEAM_ALPHA_ID,
    },
    commStatus: 'ok',
    position: {
      ...position(P1, 31.01),
      receivedAt: '2026-11-25T08:15:55.000Z',
      batteryPct: 85,
      lowAccuracy: true,
    },
  },
  {
    participationId: P2,
    summary: { ...summary(P2, 'Searcher 02'), isSimulated: false, state: 'paused' },
    commStatus: 'no-comms',
    lastDataReceivedAt: '2026-11-25T08:12:00.000Z',
  },
  {
    participationId: P3,
    summary: { ...summary(P3, 'Searcher 03'), state: 'pending-approval', trustLevel: 'casual' },
  },
];

describe.each([
  {
    lang: 'en',
    title: 'Participants',
    noComms: 'No comms',
    simulated: 'Simulated',
    ago: '5 sec. ago',
    noPosition: 'No position yet',
    lowAccuracy: 'Low accuracy',
    tlQualified: 'Team Leader qualified',
    awaitingHeading: 'Awaiting team (1)',
  },
  {
    lang: 'he',
    title: 'משתתפים',
    noComms: 'אין קשר',
    simulated: 'מדומה',
    ago: /לפני 5/,
    noPosition: 'אין עדיין מיקום',
    lowAccuracy: 'דיוק נמוך',
    tlQualified: 'מוסמך ראש צוות',
    awaitingHeading: 'ממתינים לצוות (1)',
  },
])(
  'participant list in $lang (S6-21)',
  ({
    lang,
    title,
    noComms,
    simulated,
    ago,
    noPosition,
    lowAccuracy,
    tlQualified,
    awaitingHeading,
  }) => {
    test('lists every participant with name, state, trust level, team placeholder, overlays, and simulated marker (AC 1, FR-308 AC 3)', () => {
      renderPanels(<ParticipantList />, { participants, lang, clock: createManualClock(NOW) });
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
      const rows = screen.getAllByRole('button');
      expect(rows).toHaveLength(3);
      const firstRow = rows[0] as HTMLElement;
      expect(within(firstRow).getByText('Searcher 01')).toBeInTheDocument();
      expect(within(firstRow).getByText(simulated)).toBeInTheDocument();
      expect(within(firstRow).getByText(lowAccuracy)).toBeInTheDocument();
      expect(within(firstRow).getByText(new RegExp(tlQualified))).toBeInTheDocument();
      expect(within(firstRow).getByText(new RegExp(TEAM_ALPHA_ID))).toBeInTheDocument();
      expect(within(firstRow).getByText(ago)).toBeInTheDocument();
      expect(within(rows[1] as HTMLElement).getByText(noComms)).toBeInTheDocument();
      expect(within(rows[1] as HTMLElement).queryByText(simulated)).not.toBeInTheDocument();
      expect(within(rows[2] as HTMLElement).getByText(new RegExp(noPosition))).toBeInTheDocument();
    });

    test('renders Awaiting-team participants in a distinct group (AC 3, FR-306 AC 3)', () => {
      const withAwaiting: Participant[] = [
        ...participants,
        {
          participationId: P4,
          summary: {
            ...summary(P4, 'Casual Waiting'),
            state: 'awaiting-team',
            trustLevel: 'casual',
          },
        },
      ];
      renderPanels(<ParticipantList />, {
        participants: withAwaiting,
        lang,
        clock: createManualClock(NOW),
      });
      const group = screen.getByRole('group', { name: awaitingHeading });
      expect(within(group).getByText('Casual Waiting')).toBeInTheDocument();
      expect(within(group).queryByText('Searcher 01')).not.toBeInTheDocument();
    });
  },
);

test('an empty incident says so', () => {
  renderPanels(<ParticipantList />);
  expect(screen.getByText('No participants yet.')).toBeInTheDocument();
});

describe('filtering by state (S6-21 AC 2, FR-308)', () => {
  test('filters rows by selected state and shows empty-filter notice when none match', async () => {
    const user = userEvent.setup();
    renderPanels(<ParticipantList />, { participants, clock: createManualClock(NOW) });

    const filter = screen.getByRole('combobox', { name: 'Filter by state' });
    await user.selectOptions(filter, 'pending-approval');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByText('Searcher 03')).toBeInTheDocument();
    expect(screen.queryByText('Searcher 01')).not.toBeInTheDocument();

    await user.selectOptions(filter, 'removed');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByText('No participants match the current filters.')).toBeInTheDocument();

    await user.selectOptions(filter, '');
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });
});

describe('live participant arrival (S6-21 AC 1, FR-308 AC 1)', () => {
  test('a new participant arriving on the operations stream appears in the list', async () => {
    const clock = createManualClock(NOW);
    const fixture = baseFixture();
    let emit: ((message: ReturnType<typeof participantUpsertedMessage>) => void) | undefined;
    const feed: Parameters<typeof createIncidentStore>[0] = {
      describe: () =>
        Promise.resolve({
          incidentId: fixture.incidentId,
          streams: ['telemetry', 'operations'],
        }),
      subscribe: (handler) => {
        emit = handler;
        return () => {
          emit = undefined;
        };
      },
      loadSnapshot: (stream) =>
        Promise.resolve(
          stream === 'operations'
            ? { stream: 'operations', snapshot: fixture.snapshots.operations }
            : { stream: 'telemetry', snapshot: fixture.snapshots.telemetry },
        ),
    };
    const incidentStore = createIncidentStore(feed);
    const uiStore = createUiStore();

    renderWithLocale(
      <IncidentStoreProvider incidentStore={incidentStore}>
        <UiStateProvider uiStore={uiStore}>
          <NowProvider clock={clock}>
            <ParticipantList />
          </NowProvider>
        </UiStateProvider>
      </IncidentStoreProvider>,
      { lang: 'en' },
    );

    await act(async () => {
      incidentStore.start();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByText('New Searcher 04')).not.toBeInTheDocument();

    act(() => {
      emit?.(
        participantUpsertedMessage(1, {
          ...summary(P4, 'New Searcher 04'),
          state: 'awaiting-team',
          trustLevel: 'casual',
        }),
      );
    });
    expect(screen.getByText('New Searcher 04')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Awaiting team (1)' })).toBeInTheDocument();
    incidentStore.stop();
  });
});

describe('time since last update refreshes live (S1-10 AC 2)', () => {
  test('counts up every second with the shared clock, without a reload', () => {
    const clock = createManualClock(NOW);
    renderPanels(<ParticipantList />, { participants, clock });
    const row = screen.getAllByRole('button')[0] as HTMLElement;
    expect(within(row).getByText('5 sec. ago')).toBeInTheDocument();
    act(() => clock.advance(1000));
    expect(within(row).getByText('6 sec. ago')).toBeInTheDocument();
    act(() => clock.advance(54_000));
    expect(within(row).getByText('1 min. ago')).toBeInTheDocument();
  });

  test('a participant without any data says so instead of showing a time', () => {
    renderPanels(<ParticipantList />, { participants, clock: createManualClock(NOW) });
    expect(
      within(screen.getAllByRole('button')[2] as HTMLElement).getByText(/No data yet/),
    ).toBeInTheDocument();
  });

  test('uses the later of the position time and the last status time', () => {
    renderPanels(<ParticipantList />, { participants, clock: createManualClock(NOW) });
    expect(
      within(screen.getAllByRole('button')[1] as HTMLElement).getByText(/4 min\. ago/),
    ).toBeInTheDocument();
  });
});

describe('selection and map focus in the list (S1-10 AC 1, S6-21)', () => {
  test('clicking a row selects and focuses that participant on the map', async () => {
    const user = userEvent.setup();
    const { uiStore } = renderPanels(<ParticipantList />, { participants });
    await user.click(screen.getAllByRole('button')[1] as HTMLElement);
    expect(uiStore.store.getState().selection).toBe(participantTarget(P2));
    expect(uiStore.store.getState().cameraRequest?.target).toBe(participantTarget(P2));
  });

  test('works with the keyboard: Tab past filter to a row, Enter selects and focuses', async () => {
    const user = userEvent.setup();
    const { uiStore } = renderPanels(<ParticipantList />, { participants });
    await user.tab(); // state filter combobox
    await user.tab(); // first row
    await user.tab(); // second row
    expect(screen.getAllByRole('button')[1]).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(uiStore.store.getState().selection).toBe(participantTarget(P2));
    expect(uiStore.store.getState().cameraRequest?.target).toBe(participantTarget(P2));
  });

  test('a participant selected elsewhere, for example on the map, is highlighted in the list', () => {
    const { uiStore } = renderPanels(<ParticipantList />, { participants });
    const rows = () => screen.getAllByRole('button');
    expect(rows().every((row) => row.getAttribute('aria-current') === null)).toBe(true);
    act(() => uiStore.actions.select(participantTarget(P3)));
    expect(rows()[2]).toHaveAttribute('aria-current', 'true');
    expect(rows()[0]).not.toHaveAttribute('aria-current');
    act(() => uiStore.actions.select(participantTarget(P1)));
    expect(rows()[0]).toHaveAttribute('aria-current', 'true');
    expect(rows()[2]).not.toHaveAttribute('aria-current');
    act(() => uiStore.actions.select(undefined));
    expect(rows().every((row) => row.getAttribute('aria-current') === null)).toBe(true);
  });

  test('a layer or other target selected does not highlight a participant', () => {
    const { uiStore } = renderPanels(<ParticipantList />, { participants });
    act(() => uiStore.actions.select('search-area'));
    expect(
      screen.getAllByRole('button').every((row) => row.getAttribute('aria-current') === null),
    ).toBe(true);
  });
});
