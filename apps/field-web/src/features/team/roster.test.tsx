import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLoopbackCore,
  createMemoryDevice,
  createMemoryStorage,
  systemClock,
  teamLeaderFixture,
  type FieldCore,
  type RosterMember,
} from '../../core';
import { renderApp } from '../../test/render-app';

vi.mock('../../map', () => ({ FieldMap: () => <div role="presentation" /> }));

const cores: FieldCore[] = [];
const START = Date.parse('2026-12-09T09:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers({ now: START });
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

const MEMBERS: readonly RosterMember[] = [
  {
    participationId: 'a',
    displayName: 'Noa',
    state: 'scanning',
    commStatus: 'ok',
    inDistress: true,
    batteryCritical: true,
    lowAccuracy: true,
    position: { lat: 31, lon: 35, horizontalAccuracyM: 8.4 },
    positionTime: new Date(START).toISOString(),
  },
  {
    participationId: 'b',
    displayName: 'Avi',
    state: 'joined',
    commStatus: 'lost-contact',
    inDistress: false,
    phone: '+972540000002',
  },
];

async function leaderOnTeamScreen(members: readonly RosterMember[]): Promise<FieldCore> {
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
  core.dev?.setRoster(members);
  renderApp({ core, lang: 'en', route: '/team' });
  await advance(500);
  return core;
}

describe('the roster on My team (FR-316)', () => {
  it('shows each member with state, status, distress, accuracy and age', async () => {
    await leaderOnTeamScreen(MEMBERS);
    expect(screen.getByText('Noa')).toBeTruthy();
    expect(screen.getByText('In distress')).toBeTruthy();
    // Only the first member carries the overlays (FR-307 AC 4).
    expect(screen.getAllByText('Battery critical')).toHaveLength(1);
    expect(screen.getByText(/· Low accuracy$/)).toBeTruthy();
    expect(screen.getByText(/Position ±9 m · .* ago/)).toBeTruthy();
    expect(screen.getByText('Joined · Lost contact')).toBeTruthy();
    expect(screen.getByText('No position yet')).toBeTruthy();
  });

  it('S16-02, FR-1004: the leader can phone a member whose number is known', async () => {
    await leaderOnTeamScreen(MEMBERS);
    const links = screen.getAllByRole('link', { name: /^Call / });
    expect(links).toHaveLength(1); // only the member with a number
    expect(links[0]!.getAttribute('href')).toBe('tel:+972540000002');
    expect(links[0]!.getAttribute('aria-label')).toBe('Call Avi, +972540000002');
  });

  it('says so when there are no other members', async () => {
    await leaderOnTeamScreen([]);
    expect(screen.getByText('No other members yet')).toBeTruthy();
  });

  it('keeps the last list and marks it when it cannot be read (NFR-401)', async () => {
    const core = await leaderOnTeamScreen(MEMBERS);
    core.dev?.setNetworkLost(true);
    await advance(10_500);
    expect(screen.getByText('Noa')).toBeTruthy();
    expect(screen.getByText(/may be out of date/)).toBeTruthy();
  });

  it('lets the leader take a member off the accepted team task and put them back (FR-405)', async () => {
    const core = await leaderOnTeamScreen(MEMBERS);
    const snapshot = core.stores.participation.getSnapshot();
    const assignment = snapshot.phase === 'participating' ? snapshot.view.assignment : undefined;
    expect(assignment?.state).toBe('accepted');
    fireEvent.click(screen.getByRole('button', { name: 'Add Noa to the task' }));
    await advance(1000);
    expect(screen.getByText("On the team's task")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Noa from the task' }));
    await advance(1000);
    expect(screen.queryByText("On the team's task")).toBeNull();
  });
});
