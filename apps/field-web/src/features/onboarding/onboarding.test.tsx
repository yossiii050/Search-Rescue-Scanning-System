import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createLoopbackCore, demoFixture, type FieldCore } from '../../core';
import { renderApp } from '../../test/render-app';

const cores: FieldCore[] = [];

function makeCore(fixture = demoFixture()) {
  const core = createLoopbackCore({ fixture, track: null });
  cores.push(core);
  return core;
}

afterEach(() => {
  for (const core of cores.splice(0)) core.dispose();
});

async function signedInCore(fixture = demoFixture()) {
  const core = makeCore(fixture);
  await core.signIn();
  await core.refreshIncidents();
  return core;
}

function incidentsOf(core: FieldCore) {
  const incidents = core.stores.incidents.getSnapshot();
  if (incidents.status !== 'ready') throw new Error('incidents not ready');
  const accepting = incidents.items.find((item) => item.acceptingJoins);
  const closed = incidents.items.find((item) => !item.acceptingJoins);
  if (!accepting || !closed) throw new Error('fixture must hold both join states');
  return { accepting, closed };
}

describe('sign-in screen', () => {
  it('signs in and lands on the incident list', async () => {
    const core = makeCore();
    renderApp({ core });
    fireEvent.click(await screen.findByRole('button', { name: 'כניסה למערכת' }));
    expect(await screen.findByRole('heading', { name: 'אירועים' })).toBeTruthy();
  });
});

describe('incidents screen (FR-301)', () => {
  it('lists incidents with name and join state; a closed incident cannot be opened', async () => {
    const core = await signedInCore();
    const { accepting, closed } = incidentsOf(core);
    renderApp({ core, route: '/incidents' });
    const openRow = await screen.findByRole('button', { name: new RegExp(accepting.name) });
    const closedRow = screen.getByRole('button', { name: new RegExp(closed.name) });
    expect(openRow.hasAttribute('disabled')).toBe(false);
    expect(closedRow.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('לא קולט מצטרפים')).toBeTruthy();
  });

  it('shows the loading state while the list is fetched', async () => {
    const core = makeCore();
    await core.signIn();
    renderApp({ core, route: '/incidents' });
    expect(await screen.findByText('טוען אירועים…')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'אירועים' })).toBeTruthy();
    await waitFor(() => expect(core.stores.incidents.getSnapshot().status).toBe('ready'));
  });

  it('shows the empty state when no incident is open', async () => {
    const core = await signedInCore({ ...demoFixture(), incidents: [] });
    renderApp({ core, route: '/incidents' });
    expect(await screen.findByText('אין כרגע אירועים פתוחים')).toBeTruthy();
  });

  it('shows the error state and recovers on retry', async () => {
    const core = makeCore();
    await core.signIn();
    core.dev?.setNetworkLost(true);
    await core.refreshIncidents();
    renderApp({ core, route: '/incidents' });
    expect(await screen.findByText('טעינת האירועים נכשלה')).toBeTruthy();
    core.dev?.setNetworkLost(false);
    fireEvent.click(screen.getByRole('button', { name: 'ניסיון חוזר' }));
    const { accepting } = await waitFor(() => incidentsOf(core));
    expect(await screen.findByText(accepting.name)).toBeTruthy();
  });
});

describe('join screen (FR-303)', () => {
  it('blocks the continue until the data notice is accepted (AC 1), then opens readiness', async () => {
    const core = await signedInCore();
    const { accepting } = incidentsOf(core);
    renderApp({ core, route: `/incidents/${accepting.incidentId}/join` });
    const request = await screen.findByRole('button', { name: 'המשך לבדיקת מוכנות' });
    expect(request.hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'קראתי ואני מאשר/ת' }));
    expect(request.hasAttribute('disabled')).toBe(false);
    fireEvent.click(request);
    // The join itself is sent from the readiness screen (FR-304); here nothing was sent yet.
    expect(await screen.findByRole('heading', { name: 'בדיקת מוכנות' })).toBeTruthy();
    expect(core.stores.participation.getSnapshot().phase).toBe('browsing');
  });

  it('shows the join error on the join screen after a failed request', async () => {
    const core = await signedInCore();
    const { accepting } = incidentsOf(core);
    core.selectIncident(accepting.incidentId);
    core.acceptDataNotice();
    core.dev?.setNetworkLost(true);
    await core.join();
    renderApp({ core, route: `/incidents/${accepting.incidentId}/join` });
    expect(await screen.findByText('שליחת הבקשה נכשלה')).toBeTruthy();
    await waitFor(() => expect(core.stores.participation.getSnapshot().phase).toBe('browsing'));
    await waitFor(() => expect(core.stores.collection.getSnapshot().location).toBe('off'));
  });

  it('offers no continue for an incident that is not accepting joins (FR-301 AC 2)', async () => {
    const core = await signedInCore();
    const { closed } = incidentsOf(core);
    renderApp({ core, route: `/incidents/${closed.incidentId}/join` });
    expect(await screen.findByText('לא קולט מצטרפים')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'המשך לבדיקת מוכנות' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('marks an Exercise incident (FR-217)', async () => {
    const core = await signedInCore();
    const { accepting } = incidentsOf(core);
    expect(accepting.mode).toBe('exercise');
    renderApp({ core, route: `/incidents/${accepting.incidentId}/join` });
    await screen.findByRole('heading', { name: accepting.name });
    expect(screen.getByText('אימון')).toBeTruthy();
  });
});

describe('waiting screen (FR-305, FR-306)', () => {
  async function requestJoin(core: FieldCore) {
    const { accepting } = incidentsOf(core);
    core.selectIncident(accepting.incidentId);
    core.acceptDataNotice();
    await core.join();
  }

  it('shows the pending status and what happens next', async () => {
    const core = await signedInCore({ ...demoFixture(), joinAnswer: 'pending-approval' });
    await requestJoin(core);
    renderApp({ core, route: '/waiting' });
    expect(await screen.findByRole('heading', { name: /ממתין לאישור/ })).toBeTruthy();
    expect(screen.getByText(/הבקשה נשלחה למפקדה/)).toBeTruthy();
  });

  it('says that a rejected request was declined and returns to the list (FR-305 AC 5)', async () => {
    const core = await signedInCore({ ...demoFixture(), joinAnswer: 'pending-approval' });
    await requestJoin(core);
    core.dev?.rejectJoin();
    renderApp({ core, lang: 'en', route: '/waiting' });
    expect(await screen.findByText(/declined the request/, {}, { timeout: 15_000 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel request' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to incidents' }));
    await waitFor(() => expect(core.stores.participation.getSnapshot().phase).toBe('browsing'));
  }, 20_000);

  it('cancels the request and returns to the incident list (FR-305 AC 6)', async () => {
    const core = await signedInCore({ ...demoFixture(), joinAnswer: 'awaiting-team' });
    core.dev?.setClockSpeed(20); // the confirm + pull cycle takes ~7 s of core time
    await requestJoin(core);
    renderApp({ core, route: '/waiting' });
    fireEvent.click(await screen.findByRole('button', { name: 'ביטול הבקשה' }));
    expect(
      await screen.findByRole('heading', { name: 'אירועים' }, { timeout: 10000 }),
    ).toBeTruthy();
    expect(core.stores.participation.getSnapshot().phase).toBe('browsing');
  });
});
