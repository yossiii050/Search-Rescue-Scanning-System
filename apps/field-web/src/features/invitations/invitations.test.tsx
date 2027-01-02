import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLoopbackCore, createMemoryDevice, demoFixture, type FieldCore } from '../../core';
import { renderApp } from '../../test/render-app';

// jsdom has no WebGL: the field screen renders around a stub map.
vi.mock('../../map', () => ({ FieldMap: () => <div data-testid="map" /> }));

const cores: FieldCore[] = [];
afterEach(() => {
  for (const core of cores.splice(0)) core.dispose();
});

async function invitedCore(joinAnswer: 'joined' | 'awaiting-team') {
  const core = createLoopbackCore({
    fixture: demoFixture(),
    device: createMemoryDevice(),
    fixIntervalMs: 25,
  });
  cores.push(core);
  await core.signIn();
  await core.refreshIncidents();
  const incidents = core.stores.incidents.getSnapshot();
  const open =
    incidents.status === 'ready' ? incidents.items.find((i) => i.acceptingJoins) : undefined;
  if (!open) throw new Error('fixture holds an open incident');
  core.selectIncident(open.incidentId);
  core.acceptDataNotice();
  await core.enableLocation();
  await waitFor(() => expect(core.stores.readiness.getSnapshot().positionFix).toBe(true), {
    timeout: 4000,
  });
  core.acknowledgeKeepOpen();
  core.dev?.setJoinAnswer(joinAnswer);
  expect((await core.join()).ok).toBe(true);
  return core;
}

const view = (core: FieldCore) => {
  const p = core.stores.participation.getSnapshot();
  if (p.phase !== 'participating') throw new Error('not participating');
  return p.view;
};

describe('team invitations (FR-310)', () => {
  it('shows an awaiting-team participant the invitation; accepting makes them a member', async () => {
    const core = await invitedCore('awaiting-team');
    renderApp({ core, route: '/waiting' });
    act(() => core.dev?.invite('Alpha'));
    fireEvent.click(
      await screen.findByRole('button', { name: 'הצטרפות לצוות' }, { timeout: 4000 }),
    );
    await waitFor(() => expect(view(core).participation.state).toBe('joined'));
    expect(view(core).team?.name).toBe('Alpha');
    expect(screen.queryByRole('button', { name: 'הצטרפות לצוות' })).toBeNull();
  });

  it('S16-02, FR-1004: a member sees the Team Leader and can phone them', async () => {
    const core = await invitedCore('joined');
    renderApp({ core, route: '/field' });
    act(() => core.dev?.invite('Delta', { name: 'דנה', phone: '+972540000001' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'הצטרפות לצוות' }, { timeout: 4000 }),
    );
    const link = await screen.findByRole('link', { name: /דנה/ }, { timeout: 4000 });
    expect(link.getAttribute('href')).toBe('tel:+972540000001');
    expect(screen.getByText('ראש הצוות: דנה')).toBeTruthy();
  });

  it('lets a joined participant decline, which changes no team', async () => {
    const core = await invitedCore('joined');
    renderApp({ core, route: '/field' });
    act(() => core.dev?.invite('Bravo'));
    fireEvent.click(await screen.findByRole('button', { name: 'דחייה' }, { timeout: 4000 }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'דחייה' })).toBeNull());
    expect(view(core).team).toBeUndefined();
  });

  it('says why an answer to a withdrawn invitation was refused', async () => {
    const core = await invitedCore('joined');
    vi.spyOn(core, 'respondToInvitation').mockResolvedValue({
      ok: false,
      reasonCode: 'team-invitation.not-found',
    });
    renderApp({ core, route: '/field' });
    act(() => core.dev?.invite('Charlie'));
    fireEvent.click(await screen.findByRole('button', { name: 'דחייה' }, { timeout: 4000 }));
    expect(await screen.findByText('ההזמנה הזו כבר לא פתוחה.')).toBeTruthy();
  });
});
