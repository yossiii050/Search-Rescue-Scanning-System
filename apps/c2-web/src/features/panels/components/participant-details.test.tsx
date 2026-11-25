import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { P1, P2, position, summary } from '../../../test/fixture-builders';
import { createManualClock } from '../../../test/manual-clock';
import { renderPanels } from '../../../test/render-panels';
import { participantTarget } from '../../../shared/ui-state/ui-state';
import type { Participant } from '../../incident-state';
import { ParticipantDetails } from './participant-details';

const NOW = Date.parse('2026-11-25T08:16:00.000Z');
const full: Participant = {
  participationId: P1,
  summary: summary(P1, 'Searcher 01'),
  commStatus: 'ok',
  sourceFlags: ['clock-skew'],
  position: {
    ...position(P1, 31.0107, 34.9506),
    horizontalAccuracyM: 6.6,
    batteryPct: 74,
    lowAccuracy: true,
    receivedAt: '2026-11-25T08:15:55.000Z',
  },
};
const bare: Participant = {
  participationId: P2,
  summary: { ...summary(P2, 'Searcher 02'), isSimulated: false },
};

/** The value shown for a field label: the definition that goes with the term. */
const field = (label: string): HTMLElement | undefined => {
  const terms = screen.getAllByRole('term');
  return screen.getAllByRole('definition')[terms.findIndex((term) => term.textContent === label)];
};

const open = (participant: Participant, lang = 'en') => {
  const view = renderPanels(<ParticipantDetails />, {
    participants: [full, bare],
    lang,
    clock: createManualClock(NOW),
  });
  act(() => view.uiStore.actions.select(participantTarget(participant.participationId)));
  return view;
};

describe('participant details (FR-704 subset, S1-10 AC 1)', () => {
  test('is not shown while nothing is selected, and opens when a participant is selected', () => {
    const { uiStore } = renderPanels(<ParticipantDetails />, { participants: [full] });
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    act(() => uiStore.actions.select(participantTarget(P1)));
    expect(screen.getByRole('region', { name: 'Participant details' })).toBeInTheDocument();
  });

  test('shows the fields the live feed carries', () => {
    open(full);
    expect(screen.getByRole('heading', { name: 'Searcher 01' })).toBeInTheDocument();
    for (const [label, value] of [
      ['State', 'Scanning'],
      ['Trust level', 'Trained'],
      ['Communication', 'OK'],
      ['Battery', '74%'],
      ['Position accuracy', /7 m · Low accuracy/],
      ['Notes on the data', 'Clock skew'],
      ['Last update', '5 sec. ago'],
      ['Position', '31.01070, 34.95060'],
    ] as const) {
      expect(field(label)).toHaveTextContent(value);
    }
    expect(screen.getByText('Simulated participant')).toBeInTheDocument();
  });

  test('does not invent what the feed does not carry: no phone number, no qualifications', () => {
    open(full);
    expect(screen.queryByText(/phone|qualification/i)).not.toBeInTheDocument();
  });

  test('a participant with no data yet says so and shows no position fields', () => {
    open(bare);
    expect(field('Communication')).toHaveTextContent('No data yet');
    expect(field('Last update')).toHaveTextContent('No data yet');
    expect(field('Position')).toHaveTextContent('No position yet');
    expect(screen.queryByText('Battery')).not.toBeInTheDocument();
    expect(screen.queryByText('Position accuracy')).not.toBeInTheDocument();
  });

  test('the time since last update refreshes live (S1-10 AC 2)', () => {
    const { clock } = open(full);
    expect(field('Last update')).toHaveTextContent('5 sec. ago');
    act(() => clock.advance(7000));
    expect(field('Last update')).toHaveTextContent('12 sec. ago');
  });

  test('the close button clears the selection', async () => {
    const user = userEvent.setup();
    const { uiStore } = open(full);
    await user.click(screen.getByRole('button', { name: 'Close the details' }));
    expect(uiStore.store.getState().selection).toBeUndefined();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  test('selecting someone else changes the panel to that participant', () => {
    const { uiStore } = open(full);
    act(() => uiStore.actions.select(participantTarget(P2)));
    expect(screen.getByRole('heading', { name: 'Searcher 02' })).toBeInTheDocument();
    expect(screen.queryByText('Battery')).not.toBeInTheDocument();
  });
});

describe('layout in both directions (S1-10 AC 3, NFR-1001)', () => {
  test('Hebrew: the same fields in Hebrew, a name inside <bdi>, coordinates isolated left to right', () => {
    open(full, 'he');
    expect(screen.getByRole('region', { name: 'פרטי משתתף' })).toBeInTheDocument();
    expect(field('מצב')).toHaveTextContent('סורק');
    expect(field('סוללה')).toHaveTextContent('74%');
    expect(field('מיקום')).toHaveTextContent('31.01070, 34.95060');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
  });

  test('English keeps left to right', () => {
    open(full, 'en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
  });

  test('the slide-in animation and the panels use logical properties only, so both directions enter from the inline end', () => {
    for (const file of ['participant-details', 'participant-list']) {
      const css = readFileSync(
        resolve(process.cwd(), 'src/features/panels/components', `${file}.module.css`),
        'utf8',
      );
      expect(css).not.toMatch(
        /\b(left|right)\b|margin-left|margin-right|padding-left|padding-right|translateX/,
      );
    }
    const css = readFileSync(
      resolve(process.cwd(), 'src/features/panels/components/participant-details.module.css'),
      'utf8',
    );
    expect(css).toMatch(/@keyframes enter[\s\S]*margin-inline-start/);
    expect(css).toMatch(/prefers-reduced-motion/);
  });
});

describe('participant focus action (FR-711, S1-11)', () => {
  test('asks the map to frame the selected participant', async () => {
    const { uiStore } = open(full);
    await userEvent.click(screen.getByRole('button', { name: 'Focus on participant' }));
    expect(uiStore.store.getState().cameraRequest).toEqual({
      target: participantTarget(P1),
      id: 1,
    });
  });

  test('is unavailable for a participant that has no position yet', () => {
    open(bare);
    expect(screen.getByRole('button', { name: 'Focus on participant' })).toBeDisabled();
  });

  test('is labelled in Hebrew', () => {
    open(full, 'he');
    expect(screen.getByRole('button', { name: 'מקד על המשתתף' })).toBeEnabled();
  });
});
