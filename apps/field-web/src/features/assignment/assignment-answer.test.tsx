import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLoopbackCore,
  createMemoryDevice,
  createMemoryStorage,
  mayAnswerAssignment,
  systemClock,
  teamLeaderFixture,
  type FieldCore,
  type ParticipationView,
} from '../../core';
import { renderApp } from '../../test/render-app';

vi.mock('../../map', () => ({ FieldMap: () => <div role="presentation" /> }));

const cores: FieldCore[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-09T09:00:00.000Z') });
});

afterEach(() => {
  for (const core of cores.splice(0)) core.dispose();
  vi.useRealTimers();
});

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Joins the incident whose scripted assignment is offered to the team the user leads. */
async function joinedWithOffer(): Promise<FieldCore> {
  const fixture = teamLeaderFixture();
  const offered = JSON.parse(
    JSON.stringify(fixture).replaceAll('"state":"accepted"', '"state":"offered"'),
  ) as typeof fixture;
  const core = createLoopbackCore({
    fixture: offered,
    clock: systemClock,
    storage: createMemoryStorage(),
    device: createMemoryDevice(),
    fixIntervalMs: 100,
  });
  cores.push(core);
  await core.ready;
  await core.signIn();
  await core.refreshIncidents();
  core.selectIncident(offered.incidents[0]!.incident.incidentId);
  core.acceptDataNotice();
  await core.enableLocation();
  await advance(250);
  core.acknowledgeKeepOpen();
  await core.join();
  await advance(6000);
  return core;
}

function assignmentOf(core: FieldCore): ParticipationView['assignment'] {
  const p = core.stores.participation.getSnapshot();
  return p.phase === 'participating' ? p.view.assignment : undefined;
}

describe('answering an assignment (FR-404)', () => {
  it('accepts the offered assignment', async () => {
    const core = await joinedWithOffer();
    renderApp({ core, lang: 'en', route: '/team' });
    fireEvent.click(screen.getByRole('button', { name: 'Accept task' }));
    await advance(500);
    expect(assignmentOf(core)?.state).toBe('accepted');
    expect(screen.queryByRole('button', { name: 'Accept task' })).toBeNull();
  });

  it('rejects it only after a second confirmation', async () => {
    const core = await joinedWithOffer();
    renderApp({ core, lang: 'en', route: '/team' });
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(assignmentOf(core)?.state).toBe('offered');
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason (optional)' }), {
      target: { value: 'Too steep' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reject task' }));
    await advance(500);
    expect(assignmentOf(core)).toBeUndefined();
  });

  it('says so and keeps the offer when there is no network', async () => {
    const core = await joinedWithOffer();
    renderApp({ core, lang: 'en', route: '/team' });
    core.dev?.setNetworkLost(true);
    fireEvent.click(screen.getByRole('button', { name: 'Accept task' }));
    await advance(500);
    expect(screen.getByRole('alert')).toHaveTextContent('The answer was not sent');
    expect(assignmentOf(core)?.state).toBe('offered');
  });

  it('lets only the assignee or the team leader answer', () => {
    const view = (assigneeKind: string, isLeader: boolean, state = 'offered') =>
      ({
        team: { isLeader },
        assignment: { state, assigneeKind, taskVersion: 1 },
      }) as unknown as ParticipationView;
    expect(mayAnswerAssignment(view('participation', false))).toBe(true);
    expect(mayAnswerAssignment(view('team', true))).toBe(true);
    expect(mayAnswerAssignment(view('team', false))).toBe(false);
    expect(mayAnswerAssignment(view('participation', false, 'accepted'))).toBe(false);
  });
});
