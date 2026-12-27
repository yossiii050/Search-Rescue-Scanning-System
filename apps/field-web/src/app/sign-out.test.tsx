import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCore,
  createLoopbackCore,
  createMemoryDevice,
  demoFixture,
  GatewayError,
  LoopbackFieldGateway,
  systemClock,
  type FieldCore,
} from '../core';
import { renderApp } from '../test/render-app';

// jsdom has no WebGL: a participant lands on the field screen around a stub map.
vi.mock('../map', () => ({ FieldMap: () => <div data-testid="map" /> }));

const cores: FieldCore[] = [];
afterEach(() => {
  for (const core of cores.splice(0)) core.dispose();
});

async function signedInCore() {
  const core = createLoopbackCore({
    fixture: demoFixture(),
    device: createMemoryDevice(),
    fixIntervalMs: 25,
  });
  cores.push(core);
  await core.signIn();
  await core.refreshIncidents();
  return core;
}

/** Signed in and ready to join the open incident. */
async function readyToJoinCore() {
  const core = await signedInCore();
  const incidents = core.stores.incidents.getSnapshot();
  const open =
    incidents.status === 'ready' ? incidents.items.find((i) => i.acceptingJoins) : undefined;
  if (!open) throw new Error('fixture must hold an open incident');
  core.selectIncident(open.incidentId);
  core.acceptDataNotice();
  await core.enableLocation();
  await waitFor(() => expect(core.stores.readiness.getSnapshot().positionFix).toBe(true), {
    timeout: 4000,
  });
  core.acknowledgeKeepOpen();
  return core;
}

async function joinedCore() {
  const core = await readyToJoinCore();
  expect((await core.join()).ok).toBe(true);
  return core;
}

const button = { name: 'התנתקות' };

describe('sign out (FR-103)', () => {
  it('ends the session of a user who is not in an incident', async () => {
    const core = await signedInCore();
    renderApp({ core });
    fireEvent.click(await screen.findByRole('button', button));
    expect(await screen.findByRole('button', { name: 'כניסה למערכת' })).toBeTruthy();
    expect(core.stores.session.getSnapshot().status).toBe('signed-out');
    expect(screen.queryByRole('button', button)).toBeNull();
  });

  it('asks a participant to check out first and keeps the session', async () => {
    const core = await joinedCore();
    expect(core.stores.participation.getSnapshot().phase).toBe('participating');
    renderApp({ core });
    fireEvent.click(await screen.findByRole('button', button));
    expect(await screen.findByText('צא מהאירוע לפני שתתנתק.')).toBeTruthy();
    expect(core.stores.session.getSnapshot().status).toBe('signed-in');
  });

  // The field screen covers the header (#421): its sheet holds the one Sign out and the language switch.
  it('is offered in the sheet of the field screen, once', async () => {
    const core = await joinedCore();
    renderApp({ route: '/field', core });
    await screen.findByRole('button', button);
    // One of each: the covered header is not rendered, and the sheet holds both.
    expect(screen.getAllByRole('button', button)).toHaveLength(1);
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.queryByRole('banner')).toBeNull();
  });

  // A read that answers 401 expires the session; the tokens are still on the phone.
  it('ends a session that already expired', async () => {
    const fixture = demoFixture();
    const loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
    vi.spyOn(loopback, 'listIncidents').mockRejectedValue(
      new GatewayError(401, 'auth.unauthenticated'),
    );
    const core = createCore({ gateway: loopback, clock: systemClock, user: fixture.user });
    cores.push(core);
    await core.signIn();
    await core.refreshIncidents();
    expect(core.stores.session.getSnapshot().status).toBe('expired');
    renderApp({ core });
    fireEvent.click(await screen.findByRole('button', button));
    await waitFor(() => expect(core.stores.session.getSnapshot().status).toBe('signed-out'));
  });

  it('refuses while a join request is on its way', async () => {
    const core = await readyToJoinCore();
    const joining = core.join();
    const out = core.signOut();
    expect(await out).toEqual({ ok: false, reasonCode: 'session.check-out-first' });
    await joining;
    expect(core.stores.session.getSnapshot().status).toBe('signed-in');
  });
});
