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
  core.dev?.addJoinRequest('Noa');
  renderApp({ core, lang: 'en', route: '/team' });
  await advance(500);
  return core;
}

describe('join requests on My team (FR-305 AC 4, FR-316 AC 2)', () => {
  it('approves a request and removes it from the list', async () => {
    await leaderOnTeamScreen();
    expect(screen.getByText('Noa')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await advance(500);
    expect(screen.queryByText('Noa')).toBeNull();
    expect(screen.getByText('No one is waiting to join')).toBeTruthy();
  });

  it('rejects only after a second tap', async () => {
    await leaderOnTeamScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(screen.getByText('Noa')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reject request' }));
    await advance(500);
    expect(screen.queryByText('Noa')).toBeNull();
  });

  it('shows a request that arrives while the screen is open', async () => {
    const core = await leaderOnTeamScreen();
    core.dev?.addJoinRequest('Avi');
    await advance(10_500);
    expect(screen.getByText('Avi')).toBeTruthy();
  });

  it('keeps the request and says so when there is no network', async () => {
    const core = await leaderOnTeamScreen();
    core.dev?.setNetworkLost(true);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await advance(500);
    expect(screen.getByRole('alert')).toHaveTextContent('not sent');
    expect(screen.getByText('Noa')).toBeTruthy();
  });
});
