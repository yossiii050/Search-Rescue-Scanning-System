import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLoopbackCore, createMemoryDevice, demoFixture, type FieldCore } from '../../core';
import { renderApp } from '../../test/render-app';

// jsdom has no WebGL: these tests render the field screen around a stub map.
vi.mock('../../map', () => ({ FieldMap: () => <div data-testid="map" /> }));

const cores: FieldCore[] = [];

afterEach(() => {
  for (const core of cores.splice(0)) core.dispose();
});

/** A participating core past the readiness blockers (state per `joinAnswer`). */
async function participatingCore(
  joinAnswer: 'joined' | 'pending-approval' | 'awaiting-team' = 'joined',
): Promise<FieldCore> {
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
  core.dev?.setJoinAnswer(joinAnswer);
  expect((await core.join()).ok).toBe(true);
  return core;
}

const SOS_LABEL = 'SOS – להחזיק 1.5 שניות לשליחה';

function openPanel() {
  fireEvent.click(screen.getByRole('button', { name: 'דיווח ממצא' }));
  return screen.getByRole('dialog', { name: 'דיווח ממצא' });
}

describe('critical actions (S8-25)', () => {
  it(
    'opens in one interaction from the field screen; a short tap sends nothing (FR-806 AC 1, NFR-903)',
    { timeout: 15_000 },
    async () => {
      const core = await participatingCore();
      renderApp({ route: '/field', core });

      const hold = screen.getByRole('button', { name: SOS_LABEL });
      fireEvent.pointerDown(hold);
      // The hold is visible while it runs (ring, line), and a short tap says why nothing was sent.
      expect(screen.getByText('ממשיכים להחזיק…')).toBeTruthy();
      await new Promise((resolve) => setTimeout(resolve, 120));
      fireEvent.pointerUp(hold);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(screen.getByText('צריך להחזיק 1.5 שניות')).toBeTruthy();
      expect(core.stores.outbox.getSnapshot().events).toHaveLength(0);
    },
  );

  it(
    'hold sends SOS: Sending → Delivered, and the strip stays until resolved (FR-508 AC 3, FR-807)',
    { timeout: 20_000 },
    async () => {
      const core = await participatingCore();
      renderApp({ route: '/field', core });

      fireEvent.pointerDown(screen.getByRole('button', { name: SOS_LABEL }));
      await waitFor(() => expect(core.stores.outbox.getSnapshot().events).toHaveLength(1), {
        timeout: 5000,
      });
      const panel = openPanel();
      // FR-508 AC 3: delivered on the loopback 202.
      expect(await within(panel).findByText(/נמסר \d/)).toBeTruthy();

      fireEvent.click(within(panel).getByRole('button', { name: 'סגירה' }));
      // The persistent strip shows while the SOS is unresolved.
      expect(screen.getByText(/SOS נשלח · נמסר/)).toBeTruthy();

      core.dev?.trigger('sos-resolved');
      await waitFor(() => expect(screen.queryByText(/SOS נשלח/)).toBeNull(), { timeout: 10_000 });
    },
  );

  it(
    'is available from awaiting-team with a keyboard confirm alternative (FR-806 AC 2, NFR-905)',
    { timeout: 15_000 },
    async () => {
      const core = await participatingCore('awaiting-team');
      renderApp({ route: '/waiting', core });

      const panel = openPanel();
      const hold = within(panel).getByRole('button', { name: /הנעדר נמצא/ });
      // The screen-reader path: Enter opens a two-step confirm instead of the hold.
      fireEvent.keyDown(hold, { key: 'Enter' });
      fireEvent.click(within(panel).getByRole('button', { name: 'שליחה' }));
      await waitFor(() => expect(core.stores.outbox.getSnapshot().events).toHaveLength(1));
      expect(core.stores.outbox.getSnapshot().events[0]?.type).toBe('subject-found');
    },
  );

  it(
    'stays available while paused and after a disconnect (FR-806 AC 2)',
    { timeout: 20_000 },
    async () => {
      const core = await participatingCore();
      expect((await core.startScan()).ok).toBe(true);
      await waitFor(() => expect(core.stores.collection.getSnapshot().state).toBe('scanning'));
      expect((await core.pause()).ok).toBe(true);

      const { unmount } = renderApp({ route: '/field', core });
      expect(screen.getByRole('button', { name: SOS_LABEL })).toBeTruthy();
      unmount();

      core.dev?.trigger('incident-disconnect');
      await waitFor(() => {
        const participation = core.stores.participation.getSnapshot();
        expect(participation.phase === 'participating' && participation.disconnect).toBeTruthy();
      });
      // The flow lands on the disconnected screen; SOS stays one interaction away there too.
      renderApp({ route: '/disconnected', core });
      expect(screen.getByRole('button', { name: SOS_LABEL })).toBeTruthy();
      // Sending still works after the disconnect.
      expect((await core.sendPriority('sos')).ok).toBe(true);
    },
  );

  it(
    'adds details to an open event and cancels it as a false alarm (FR-806 AC 3, FR-807)',
    { timeout: 20_000 },
    async () => {
      const core = await participatingCore();
      const sent = await core.sendPriority('critical-finding');
      if (!sent.ok) throw new Error('sendPriority failed');
      renderApp({ route: '/field', core });

      const panel = openPanel();
      fireEvent.change(within(panel).getByLabelText('הוספת פרטים'), {
        target: { value: 'ציוד נטוש ליד הנחל' },
      });
      fireEvent.click(within(panel).getByRole('button', { name: 'הוספה' }));
      expect(within(panel).getByText('ציוד נטוש ליד הנחל')).toBeTruthy();
      // FR-806 AC 3: the added text is sent; no "saved on the phone" note is left.
      await waitFor(() => expect(within(panel).queryByText('נשלח…')).toBeNull());
      expect(within(panel).queryByText('נשמר בטלפון')).toBeNull();

      fireEvent.click(within(panel).getByRole('button', { name: 'ביטול – אזעקת שווא' }));
      fireEvent.click(within(panel).getByRole('button', { name: 'אישור הביטול' }));
      expect(await within(panel).findByText('הודעת הביטול נשלחה לחמ״ל.')).toBeTruthy();

      core.dev?.trigger('false-alarm-resolved');
      await waitFor(
        () => expect(within(panel).queryByText('הודעת הביטול נשלחה לחמ״ל.')).toBeNull(),
        { timeout: 10_000 },
      );
    },
  );

  it('does not render while still pending approval (FR-806 AC 2)', async () => {
    const core = await participatingCore('pending-approval');
    renderApp({ route: '/waiting', core });
    expect(screen.queryByRole('button', { name: SOS_LABEL })).toBeNull();
  });
});
