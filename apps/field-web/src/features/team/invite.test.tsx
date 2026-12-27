import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLoopbackCore,
  createMemoryDevice,
  createMemoryStorage,
  systemClock,
  teamLeaderFixture,
  type FieldCore,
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

async function leaderOnTeamScreen(): Promise<FieldCore> {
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
  core.dev?.setInvitable([
    {
      participationId: '01926f3e-0000-7000-8000-000000000001',
      displayName: 'Noa',
      state: 'joined',
    },
  ]);
  renderApp({ core, lang: 'en', route: '/team' });
  await advance(500);
  return core;
}

describe('invitations on My team (FR-310)', () => {
  it('invites a participant without a team and takes them off the list', async () => {
    await leaderOnTeamScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Invite Noa' }));
    await advance(500);
    expect(screen.getByText('The invitation was sent.')).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('button', { name: 'Invite Noa' })).not.toBeInTheDocument();
    expect(screen.getByText('Nobody without a team.')).toBeInTheDocument();
  });

  it('says when the list was out of date', async () => {
    const core = await leaderOnTeamScreen();
    core.dev?.setInvitable([]);
    fireEvent.click(screen.getByRole('button', { name: 'Invite Noa' }));
    await advance(500);
    expect(screen.getByRole('alert')).toHaveTextContent('The list changed meanwhile.');
  });

  it('does not claim that nobody is free when the list cannot be read', async () => {
    const core = await leaderOnTeamScreen();
    core.dev?.setNetworkLost(true);
    await advance(11_000);
    expect(
      screen.getByText('The list of people without a team cannot be read now.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Nobody without a team.')).not.toBeInTheDocument();
  });

  it('says when the invitation could not be sent', async () => {
    const core = await leaderOnTeamScreen();
    core.dev?.setNetworkLost(true);
    fireEvent.click(screen.getByRole('button', { name: 'Invite Noa' }));
    await advance(500);
    expect(screen.getByRole('alert')).toHaveTextContent('The invitation was not sent.');
  });
});
