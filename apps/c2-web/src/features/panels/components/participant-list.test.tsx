import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import { P1, P2, P3, position, summary } from '../../../test/fixture-builders';
import { createManualClock } from '../../../test/manual-clock';
import { renderPanels } from '../../../test/render-panels';
import { participantTarget } from '../../../shared/ui-state/ui-state';
import type { Participant } from '../../incident-state';
import { ParticipantList } from './participant-list';

const NOW = Date.parse('2026-11-25T08:16:00.000Z');
const participants: Participant[] = [
  {
    participationId: P1,
    summary: summary(P1, 'Searcher 01'),
    commStatus: 'ok',
    position: { ...position(P1, 31.01), receivedAt: '2026-11-25T08:15:55.000Z' },
  },
  {
    participationId: P2,
    summary: { ...summary(P2, 'Searcher 02'), isSimulated: false },
    commStatus: 'no-comms',
    lastDataReceivedAt: '2026-11-25T08:12:00.000Z',
  },
  { participationId: P3, summary: summary(P3, 'Searcher 03') },
];

describe.each([
  {
    lang: 'en',
    title: 'Participants',
    noComms: 'No comms',
    simulated: 'Simulated',
    ago: '5 sec. ago',
    noPosition: 'No position yet',
  },
  {
    lang: 'he',
    title: 'משתתפים',
    noComms: 'אין קשר',
    simulated: 'מדומה',
    ago: /5/,
    noPosition: 'אין עדיין מיקום',
  },
])('participant list in $lang', ({ lang, title, noComms, simulated, ago, noPosition }) => {
  test('lists every participant, also those with no position yet, with name, status and a simulated marker', () => {
    renderPanels(<ParticipantList />, { participants, lang, clock: createManualClock(NOW) });
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    const rows = screen.getAllByRole('button');
    expect(rows).toHaveLength(3);
    expect(within(rows[0] as HTMLElement).getByText('Searcher 01')).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText(simulated)).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText(noComms)).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).queryByText(simulated)).not.toBeInTheDocument();
    expect(within(rows[2] as HTMLElement).getByText(new RegExp(noPosition))).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText(ago)).toBeInTheDocument();
  });
});

test('an empty incident says so', () => {
  renderPanels(<ParticipantList />);
  expect(screen.getByText('No participants yet.')).toBeInTheDocument();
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

describe('selection in the list (S1-10 AC 1)', () => {
  test('clicking a row selects that participant', async () => {
    const user = userEvent.setup();
    const { uiStore } = renderPanels(<ParticipantList />, { participants });
    await user.click(screen.getAllByRole('button')[1] as HTMLElement);
    expect(uiStore.store.getState().selection).toBe(participantTarget(P2));
  });

  test('works with the keyboard: Tab to a row, Enter selects', async () => {
    const user = userEvent.setup();
    const { uiStore } = renderPanels(<ParticipantList />, { participants });
    await user.tab();
    await user.tab();
    expect(screen.getAllByRole('button')[1]).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(uiStore.store.getState().selection).toBe(participantTarget(P2));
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
