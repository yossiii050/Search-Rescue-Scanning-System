import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLoopbackCore, createMemoryDevice, demoFixture, type FieldCore } from '../../core';
import { renderApp } from '../../test/render-app';
import { formatDistance, formatScanTime } from '../../ui';

// jsdom has no WebGL: the field screen is tested around a stub map (the map has its own tests).
vi.mock('../../map', () => ({ FieldMap: () => <div data-testid="map" /> }));

const cores: FieldCore[] = [];

afterEach(() => {
  for (const core of cores.splice(0)) core.dispose();
});

/** A participating core in state `joined`, past the readiness blockers. */
async function joinedCore(options: { battery?: number | null } = {}) {
  const device = createMemoryDevice(
    options.battery === undefined ? {} : { battery: options.battery },
  );
  const core = createLoopbackCore({ fixture: demoFixture(), device, fixIntervalMs: 25 });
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

describe('the live figure formats', () => {
  it('formats scan time as h:mm:ss', () => {
    expect(formatScanTime(0)).toBe('0:00:00');
    expect(formatScanTime(5_076_000)).toBe('1:24:36');
  });

  it('switches from meters to kilometers at 1 km', () => {
    expect(formatDistance(982)).toEqual({ value: '982', unit: 'm' });
    expect(formatDistance(3_820)).toEqual({ value: '3.82', unit: 'km' });
  });
});

describe('the field screen (S8-24)', () => {
  it('shows the collection chip at joined and routes Start scan through readiness (FR-503 AC 1)', async () => {
    const core = await joinedCore();
    renderApp({ route: '/field', core });

    // FR-515 AC 4: the state chip is always there.
    expect(screen.getByText('המיקום לא נאסף')).toBeTruthy();
    expect(screen.getByText('נשלח')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'התחל סריקה' }));
    await waitFor(() =>
      expect(screen.getByRole('main')).toHaveAttribute('data-screen', 'readiness'),
    );
    // Nothing started: the action only navigates to the readiness check.
    expect(core.stores.collection.getSnapshot().state).toBe('not-collecting');
  });

  it('shows Pause while scanning and Resume while paused (FR-515 AC 4)', async () => {
    const core = await joinedCore();
    expect((await core.startScan()).ok).toBe(true);
    renderApp({ route: '/field', core });

    // The chip turns once the post-start downlink pull brings the mode and config (ICD-001 §5).
    expect(await screen.findByText('סורק')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'השהה' }));
    expect(await screen.findByText('מושהה')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'המשך סריקה' }));
    expect(await screen.findByText('סורק')).toBeTruthy();
  });

  it(
    'shows "Saving locally · N" on the link chip while offline (FR-505 AC 1)',
    { timeout: 15_000 },
    async () => {
      const core = await joinedCore();
      expect((await core.startScan()).ok).toBe(true);
      // Collection starts once the downlink brought mode and config; lose the network only then.
      await waitFor(() => expect(core.stores.collection.getSnapshot().state).toBe('scanning'));

      // While online the chip stays on "Sent" even between uploads (buffer briefly non-empty).
      core.dev?.setClockSpeed(20);
      const { unmount } = renderApp({ route: '/field', core });
      await waitFor(() => expect(core.stores.link.getSnapshot().bufferedCount).toBeGreaterThan(0), {
        timeout: 10_000,
      });
      expect(screen.getByText('נשלח')).toBeTruthy();
      expect(screen.queryByText(/נשמר בטלפון/)).toBeNull();
      unmount();

      core.dev?.setNetworkLost(true);
      renderApp({ route: '/field', core });

      // `online` flips only once an upload actually fails on the dead network.
      await waitFor(() => expect(core.stores.link.getSnapshot().online).toBe(false), {
        timeout: 10_000,
      });
      await waitFor(() => expect(core.stores.link.getSnapshot().bufferedCount).toBeGreaterThan(0), {
        timeout: 10_000,
      });
      // The count keeps growing at 20x clock speed; match any number.
      expect(await screen.findByText(/נשמר בטלפון · \d+/)).toBeTruthy();
    },
  );

  it('labels the own coverage an estimate, and names low accuracy only when there is some (FR-610)', async () => {
    const core = await joinedCore();
    const show = (quality: string) => {
      const ring = [
        [35, 31],
        [35.001, 31],
        [35.001, 31.001],
        [35, 31],
      ] as const;
      const snapshot = {
        ...core.stores.mapData.getSnapshot(),
        ownCoverage: [{ quality, geometry: { type: 'Polygon', coordinates: [ring] } as const }],
      };
      const mapData = { getSnapshot: () => snapshot, subscribe: () => () => {} };
      return renderApp({ route: '/field', core: { ...core, stores: { ...core.stores, mapData } } });
    };

    const view = show('normal');
    expect(screen.getByText('הכיסוי שלי (הערכה)')).toBeTruthy();
    expect(screen.queryByText(/דיוק GPS נמוך/)).toBeNull();
    view.unmount();

    show('low-accuracy');
    expect(screen.getByText(/דיוק GPS נמוך/)).toBeTruthy();
  });

  it('hides the battery chip when the platform does not tell, shows it when it does', async () => {
    const withBattery = await joinedCore({ battery: 76 });
    const { unmount } = renderApp({ route: '/field', core: withBattery });
    expect(screen.getByText('76%')).toBeTruthy();
    unmount();

    const noBattery = await joinedCore({ battery: null });
    renderApp({ route: '/field', core: noBattery });
    expect(screen.queryByText('סוללה')).toBeNull();
  });

  it(
    'shows the hidden-time notice after the page was hidden while collecting (ADR-0026 rule 7)',
    { timeout: 15_000 },
    async () => {
      const core = await joinedCore();
      expect((await core.startScan()).ok).toBe(true);
      await waitFor(() => expect(core.stores.collection.getSnapshot().state).toBe('scanning'));
      // `simulateHidden` ends on the core clock: run it fast so 2 hidden minutes pass quickly.
      core.dev?.setClockSpeed(100);
      core.dev?.simulateHidden(120_000);
      await waitFor(() => expect(core.stores.collection.getSnapshot().hiddenTime).not.toBeNull(), {
        timeout: 10_000,
      });
      core.dev?.setClockSpeed(1);
      renderApp({ route: '/field', core });

      const notice = await screen.findByText(/האיסוף הושהה \d+ דק׳/);
      expect(notice).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'הבנתי' }));
      await waitFor(() => expect(screen.queryByText(/האיסוף הושהה/)).toBeNull());
    },
  );

  it('shows task and team in the expanded sheet once assigned', async () => {
    const core = await joinedCore();
    expect(core.dev?.trigger('assign-team-and-task')).toBe(true);
    await waitFor(() => {
      const participation = core.stores.participation.getSnapshot();
      expect(participation.phase === 'participating' && !!participation.view.assignment).toBe(true);
    });
    renderApp({ route: '/field', core });

    fireEvent.click(screen.getByRole('button', { name: 'פרטי המשימה והצוות' }));
    const participation = core.stores.participation.getSnapshot();
    if (participation.phase !== 'participating') throw new Error('not participating');
    const assignment = participation.view.assignment!;
    expect(screen.getAllByText(assignment.taskName).length).toBeGreaterThan(0);
    expect(screen.getByText(participation.view.team!.name)).toBeTruthy();
  });

  it(
    'check-out entry: confirm sends the check-out and shows pending (FR-317 AC 4)',
    { timeout: 15_000 },
    async () => {
      const core = await joinedCore();
      renderApp({ route: '/field', core });

      fireEvent.click(screen.getByRole('button', { name: 'פרטי המשימה והצוות' }));
      fireEvent.click(screen.getByRole('button', { name: 'יציאה מהאירוע' }));
      fireEvent.click(screen.getByRole('button', { name: 'אישור יציאה' }));

      expect(await screen.findByText(/הודעת היציאה נשלחה/)).toBeTruthy();
      // The fixture confirms 1.5 s later; the next downlink pull flips the phase (FR-317 AC 4).
      await waitFor(
        () => expect(core.stores.participation.getSnapshot().phase).toBe('checked-out'),
        { timeout: 10_000 },
      );
    },
  );
});
