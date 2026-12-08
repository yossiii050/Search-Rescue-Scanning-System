import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLoopbackCore, createMemoryDevice, demoFixture, type FieldCore } from '../../core';
import { renderApp } from '../../test/render-app';

// jsdom has no WebGL: these tests render the field screen around a stub map.
vi.mock('../../map', () => ({ FieldMap: () => <div data-testid="map" /> }));

const cores: FieldCore[] = [];

afterEach(() => {
  for (const core of cores.splice(0)) core.dispose();
});

/** A joined core past the readiness blockers. */
async function joinedCore(): Promise<FieldCore> {
  const core = createLoopbackCore({
    fixture: demoFixture(),
    device: createMemoryDevice(),
    fixIntervalMs: 25,
  });
  cores.push(core);
  await core.signIn();
  await core.refreshIncidents();
  const incidents = core.stores.incidents.getSnapshot();
  if (incidents.status !== 'ready') throw new Error('incidents not ready');
  const accepting = incidents.items.find((item) => item.acceptingJoins);
  if (!accepting) throw new Error('fixture holds an accepting incident');
  core.selectIncident(accepting.incidentId);
  core.acceptDataNotice();
  await core.enableLocation();
  await waitFor(() => expect(core.stores.readiness.getSnapshot().positionFix).toBe(true), {
    timeout: 4000,
  });
  core.acknowledgeKeepOpen();
  expect((await core.join()).ok).toBe(true);
  return core;
}

describe('critical message takeover and toasts (S8-26)', () => {
  it(
    'a requiresAck message stays until acknowledged; two queued show 1 / 2 (FR-811 AC 2)',
    { timeout: 20_000 },
    async () => {
      const core = await joinedCore();
      renderApp({ route: '/field', core });

      core.dev?.trigger('critical-broadcast');
      core.dev?.trigger('critical-broadcast');
      const dialog = await screen.findByRole(
        'alertdialog',
        { name: 'הודעה קריטית' },
        { timeout: 10_000 },
      );
      // The known template's localized text, not the raw fixture text.
      expect(screen.getByText('החיפוש הסתיים. חזור לנקודת הכינוס.')).toBeTruthy();
      expect(screen.getByText('1 / 2')).toBeTruthy();

      // Escape does not close it (FR-811 AC 2).
      fireEvent.keyDown(dialog, { key: 'Escape' });
      expect(screen.getByRole('alertdialog', { name: 'הודעה קריטית' })).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'אישור קבלה' }));
      // The second queued message follows (its own acknowledgement), then the takeover ends.
      await waitFor(() => expect(screen.queryByText('1 / 2')).toBeNull());
      expect(screen.getByRole('alertdialog', { name: 'הודעה קריטית' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'אישור קבלה' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    },
  );

  it('shows a field notification as a dismissible toast (direction §4.6)', async () => {
    const core = await joinedCore();
    renderApp({ route: '/field', core });

    core.dev?.trigger('field-notification');
    expect(
      await screen.findByText('לצוות שלך אין כרגע ראש צוות', {}, { timeout: 10_000 }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'סגירת העדכון' }));
    await waitFor(() => expect(screen.queryByText('לצוות שלך אין כרגע ראש צוות')).toBeNull());

    // An unknown downlink type shows generically (OQ-061).
    core.dev?.trigger('unknown-type');
    expect(await screen.findByText('הודעה חדשה מהחמ״ל', {}, { timeout: 10_000 })).toBeTruthy();
  });

  it(
    'after a purge-type message no incident data is visible on any screen (FR-1008 AC 3)',
    { timeout: 20_000 },
    async () => {
      const core = await joinedCore();
      // The assignment arrives 2 s after join; wait for it so there is data to purge.
      await waitFor(
        () => {
          const p = core.stores.participation.getSnapshot();
          expect(p.phase === 'participating' && p.view.assignment).toBeTruthy();
        },
        { timeout: 10_000 },
      );

      core.dev?.trigger('participation-removed');
      await waitFor(() => {
        const p = core.stores.participation.getSnapshot();
        expect(p.phase === 'participating' && p.disconnect?.type).toBe('participation-removed');
      });

      // The field route redirects to the disconnected screen.
      renderApp({ route: '/field', core });
      expect(await screen.findByRole('main')).toHaveAttribute('data-screen', 'disconnected');
      expect(screen.getByRole('heading', { name: 'הוסרת מהאירוע' })).toBeTruthy();
      expect(screen.getByText('נתוני האירוע הוסרו מהטלפון.')).toBeTruthy();
      // No incident data anywhere: no task name, no incident name, no team name.
      expect(screen.queryByText(/North grove/)).toBeNull();
      expect(screen.queryByText(/Ben Shemen/)).toBeNull();
      expect(screen.queryByText(/Team 3/)).toBeNull();
      // Check-out and the SOS button still work there (FR-1008 AC 3, FR-806 AC 2).
      expect(screen.getByRole('button', { name: 'יציאה מהאירוע' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'SOS – להחזיק 1.5 שניות לשליחה' })).toBeTruthy();
    },
  );
});
