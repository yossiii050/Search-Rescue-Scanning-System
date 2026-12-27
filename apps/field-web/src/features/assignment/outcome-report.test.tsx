import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLoopbackCore,
  createMemoryDevice,
  createMemoryStorage,
  mayReportOutcome,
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

/** Joins the incident whose scripted, accepted assignment belongs to the team the user leads. */
async function joinedLeader(): Promise<FieldCore> {
  const fixture = teamLeaderFixture();
  const core = createLoopbackCore({
    fixture,
    clock: systemClock,
    storage: createMemoryStorage(),
    device: createMemoryDevice(),
    fixIntervalMs: 100,
  });
  cores.push(core);
  await core.ready;
  await core.signIn();
  await core.refreshIncidents();
  core.selectIncident(fixture.incidents[0]!.incident.incidentId);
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

describe('task outcome report (FR-408)', () => {
  it('lets the leader report the team task; a partial completion needs a reason', async () => {
    const core = await joinedLeader();
    expect(assignmentOf(core)?.state).toBe('accepted');
    renderApp({ core, lang: 'en', route: '/team' });
    fireEvent.click(screen.getByRole('button', { name: 'Report task outcome' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Partially completed' }));
    const send = screen.getByRole('button', { name: 'Send report' });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason' }), {
      target: { value: 'The ravine is flooded' },
    });
    fireEvent.click(send);
    await advance(500);
    expect(assignmentOf(core)).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'Report task outcome' })).toBeNull();
  });

  it('lets the leader report a member’s own assignment from the roster', async () => {
    const core = await joinedLeader();
    core.dev?.setRoster([
      {
        participationId: 'member-1',
        displayName: 'Dana',
        state: 'joined',
        commStatus: 'ok',
        inDistress: false,
        assignment: { assignmentId: 'a-member', taskName: 'North slope', taskVersion: 3 },
      },
    ]);
    renderApp({ core, lang: 'en', route: '/team' });
    await advance(500);
    fireEvent.click(screen.getByRole('button', { name: 'Report outcome for Dana' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Completed' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await advance(500);
    expect(screen.queryByRole('button', { name: 'Report outcome for Dana' })).toBeNull();
  });

  it('is offered only for an accepted assignment of the caller or of the team they lead', () => {
    const base = {
      assignment: { state: 'accepted', assigneeKind: 'team', taskVersion: 1 },
      team: { isLeader: false },
    } as unknown as ParticipationView;
    expect(mayReportOutcome(base)).toBe(false);
    expect(mayReportOutcome({ ...base, team: { ...base.team!, isLeader: true } })).toBe(true);
    expect(
      mayReportOutcome({
        ...base,
        assignment: { ...base.assignment!, state: 'offered', assigneeKind: 'participation' },
      }),
    ).toBe(false);
  });
});
