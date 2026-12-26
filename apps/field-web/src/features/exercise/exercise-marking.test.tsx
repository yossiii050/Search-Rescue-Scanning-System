import { act, screen, within } from '@testing-library/react';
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

// jsdom has no WebGL: render the field screen around a lightweight map stub.
vi.mock('../../map', () => ({ FieldMap: () => <div role="presentation" /> }));

const EXERCISE_ID = teamLeaderFixture().incidents[0]!.incident.incidentId;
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

async function signedIn(mode: string = 'exercise'): Promise<FieldCore> {
  const fixture = teamLeaderFixture();
  const core = createLoopbackCore({
    fixture: {
      ...fixture,
      incidents: fixture.incidents.map((entry) => ({
        ...entry,
        incident: { ...entry.incident, mode },
      })),
    },
    clock: systemClock,
    storage: createMemoryStorage(),
    device: createMemoryDevice(),
    fixIntervalMs: 100,
  });
  cores.push(core);
  await core.ready;
  await core.signIn();
  await core.refreshIncidents();
  return core;
}

async function join(core: FieldCore): Promise<void> {
  core.selectIncident(EXERCISE_ID);
  core.acceptDataNotice();
  await core.enableLocation();
  await advance(250);
  core.acknowledgeKeepOpen();
  await core.join();
  await advance(5000);
}

async function markedOn(core: FieldCore, route: string): Promise<number> {
  const { unmount } = renderApp({ core, route });
  await advance(100);
  const count = screen.queryAllByRole('note').length;
  unmount();
  return count;
}

describe('Exercise marking (FR-217, S10-10)', () => {
  it('is absent on sign-in and on the incident list', async () => {
    const core = await signedIn();
    core.selectIncident(EXERCISE_ID);
    expect(await markedOn(core, '/incidents')).toBe(0);
    await core.signOut();
    expect(await markedOn(core, '/sign-in')).toBe(0);
  });

  it('marks the join and readiness screens of the selected incident', async () => {
    const core = await signedIn();
    core.selectIncident(EXERCISE_ID);
    expect(await markedOn(core, `/incidents/${EXERCISE_ID}/join`)).toBe(1);
  });

  it.each(['loading', 'error'] as const)(
    'keeps the tag while the incident list is in %s state',
    async (status) => {
      const core = await signedIn();
      core.selectIncident(EXERCISE_ID);
      const snapshot = { ...core.stores.incidents.getSnapshot(), status };
      const stores = {
        ...core.stores,
        incidents: { getSnapshot: () => snapshot, subscribe: () => () => {} },
      };
      // The join screen leaves for the list after a failed load; readiness stays.
      expect(await markedOn({ ...core, stores }, '/readiness')).toBe(1);
    },
  );

  it('marks the waiting screen', async () => {
    const core = await signedIn();
    core.dev?.setJoinAnswer('pending-approval');
    await join(core);
    expect(await markedOn(core, '/waiting')).toBe(1);
  });

  it('marks every screen of the joined incident, with no way to dismiss it', async () => {
    const core = await signedIn();
    await join(core);
    for (const route of ['/field', '/team', '/team/alerts', '/readiness']) {
      const { unmount } = renderApp({ core, route });
      await advance(100);
      const tags = screen.getAllByRole('note');
      expect(tags, route).toHaveLength(1);
      expect(tags[0]).toHaveTextContent('אימון');
      expect(within(tags[0]!).queryByRole('button')).toBeNull();
      unmount();
    }
  });

  it('keeps marking the check-out summary', async () => {
    const core = await signedIn();
    await join(core);
    await core.checkOut('completed');
    for (let i = 0; i < 40; i++) await advance(500);
    expect(core.stores.participation.getSnapshot().phase).toBe('checked-out');
    expect(await markedOn(core, '/checked-out')).toBe(1);
  });

  it('marks the critical takeover and the disconnected screen', async () => {
    const core = await signedIn();
    await join(core);
    expect(core.dev?.trigger('critical-broadcast')).toBe(true);
    for (let i = 0; i < 10; i++) await advance(500);
    const view = renderApp({ core, route: '/field' });
    await advance(100);
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByRole('note')).toHaveTextContent('אימון');
    view.unmount();

    expect(core.dev?.trigger('participation-removed')).toBe(true);
    for (let i = 0; i < 10; i++) await advance(500);
    const p = core.stores.participation.getSnapshot();
    expect(p.phase === 'participating' && p.disconnect?.type).toBe('participation-removed');
    expect(await markedOn(core, '/disconnected')).toBeGreaterThan(0);
  });

  it('marks a takeover that shows after the session expired', async () => {
    const core = await signedIn();
    await join(core);
    expect(core.dev?.trigger('critical-broadcast')).toBe(true);
    for (let i = 0; i < 10; i++) await advance(500);
    const session = core.stores.session.getSnapshot();
    if (session.status !== 'signed-in') throw new Error('not signed in');
    const expired = {
      status: 'expired',
      reasonCode: 'auth.unauthenticated',
      user: session.user,
    } as const;
    const stores = {
      ...core.stores,
      session: { getSnapshot: () => expired, subscribe: () => () => {} },
    };
    const view = renderApp({ core: { ...core, stores }, route: '/field' });
    await advance(100);
    expect(within(screen.getByRole('alertdialog')).getByRole('note')).toHaveTextContent('אימון');
    view.unmount();
  });

  it('marks nothing for an operational incident', async () => {
    const core = await signedIn('operational');
    await join(core);
    const routes = ['/field', '/team', '/team/alerts', '/readiness'];
    for (const route of routes) {
      expect(await markedOn(core, route), route).toBe(0);
    }
  });
});
