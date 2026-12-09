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

/** A joined core with the assignment already applied (so the outcome picker shows). */
async function assignedCore(): Promise<FieldCore> {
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
  await waitFor(
    () => {
      const p = core.stores.participation.getSnapshot();
      expect(p.phase === 'participating' && p.view.assignment).toBeTruthy();
    },
    { timeout: 10_000 },
  );
  return core;
}

describe('check-out (S8-26, FR-317)', () => {
  it(
    'confirms with an optional outcome, shows pending until confirmed, then the summary',
    { timeout: 25_000 },
    async () => {
      const core = await assignedCore();
      renderApp({ route: '/field', core });

      fireEvent.click(screen.getByRole('button', { name: 'פרטי המשימה והצוות' }));
      fireEvent.click(await screen.findByRole('button', { name: 'יציאה מהאירוע' }));

      // The optional task outcome (FR-317): pick "completed".
      fireEvent.click(screen.getByRole('radio', { name: 'הושלמה' }));
      fireEvent.click(screen.getByRole('button', { name: 'אישור יציאה' }));

      // Pending until `check-out-confirmed` (FR-317 AC 4).
      expect(await screen.findByText(/הודעת היציאה נשלחה/)).toBeTruthy();
      await waitFor(
        () => {
          const p = core.stores.participation.getSnapshot();
          expect(p.phase === 'participating' && p.checkOut.status === 'pending').toBe(true);
        },
        { timeout: 5000 },
      );

      // The fixture confirms 1.5 s later; the summary screen follows.
      const main = await screen.findByRole('main', {}, { timeout: 10_000 });
      await waitFor(
        () => expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'checkedOut'),
        { timeout: 10_000 },
      );
      expect(main).toBeTruthy();
      expect(screen.getByRole('heading', { name: 'יצאת מהאירוע' })).toBeTruthy();
      expect(screen.getByText('סטטוס המשימה')).toBeTruthy();
      expect(screen.getByText('הושלמה')).toBeTruthy();
      const p = core.stores.participation.getSnapshot();
      expect(p.phase === 'checked-out' && p.summary.taskOutcome).toBe('completed');

      // Done releases the phone back to the incident list.
      fireEvent.click(screen.getByRole('button', { name: 'סיום' }));
      await waitFor(() =>
        expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'incidents'),
      );
    },
  );

  it(
    'check-out still works from the disconnected screen (FR-1008 AC 3)',
    { timeout: 25_000 },
    async () => {
      const core = await assignedCore();
      core.dev?.trigger('incident-disconnect');
      await waitFor(() => {
        const p = core.stores.participation.getSnapshot();
        expect(p.phase === 'participating' && p.disconnect).toBeTruthy();
      });

      renderApp({ route: '/disconnected', core });
      fireEvent.click(screen.getByRole('button', { name: 'יציאה מהאירוע' }));
      fireEvent.click(screen.getByRole('button', { name: 'אישור יציאה' }));
      expect(await screen.findByText(/הודעת היציאה נשלחה/)).toBeTruthy();
      await waitFor(
        () => expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'checkedOut'),
        { timeout: 10_000 },
      );
    },
  );
});
