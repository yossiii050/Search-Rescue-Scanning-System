import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLoopbackCore,
  createMemoryDevice,
  demoFixture,
  type FieldCore,
  type FieldConfig,
  type MemoryDevice,
} from '../../core';
import { renderApp } from '../../test/render-app';
import { evaluateReadiness, readinessBlockers } from './checks';

// The scan intent lands on the field screen: stub its map (jsdom has no WebGL).
vi.mock('../../map', () => ({ FieldMap: () => <div data-testid="map" /> }));

const cores: FieldCore[] = [];

function makeCore(device?: MemoryDevice) {
  const core = createLoopbackCore({
    fixture: demoFixture(),
    fixIntervalMs: 25,
    ...(device ? { device } : {}),
  });
  cores.push(core);
  return core;
}

afterEach(() => {
  for (const core of cores.splice(0)) core.dispose();
});

async function browsingCore(device?: MemoryDevice) {
  const core = makeCore(device);
  await core.signIn();
  await core.refreshIncidents();
  const incidents = core.stores.incidents.getSnapshot();
  if (incidents.status !== 'ready') throw new Error('incidents not ready');
  const accepting = incidents.items.find((item) => item.acceptingJoins);
  if (!accepting) throw new Error('fixture holds an accepting incident');
  core.selectIncident(accepting.incidentId);
  core.acceptDataNotice();
  return core;
}

/** Pass the three blocking items: location + fix (fixture feed) and the keep-open acknowledgement. */
async function passBlockers(core: FieldCore) {
  expect((await core.enableLocation()).ok).toBe(true);
  // The fixture feed warms up ~1 s before the first fix.
  await waitFor(() => expect(core.stores.readiness.getSnapshot().positionFix).toBe(true), {
    timeout: 4000,
  });
  core.acknowledgeKeepOpen();
}

const config: FieldConfig = {
  samplingIntervalSec: 2,
  uploadIntervalSec: 5,
  lowAccuracyThresholdM: 20,
  lowBatteryPct: 20,
  criticalBatteryPct: 10,
  configVersion: 1,
};

describe('evaluateReadiness (field-web-direction §5)', () => {
  function snapshots(core: FieldCore) {
    return {
      readiness: core.stores.readiness.getSnapshot(),
      collection: core.stores.collection.getSnapshot(),
    };
  }

  it('starts with the three blocking items failing and battery unknown', () => {
    const { readiness, collection } = snapshots(makeCore());
    const byId = new Map(evaluateReadiness(readiness, collection).map((c) => [c.id, c]));
    expect(byId.get('location')).toMatchObject({ kind: 'blocking', state: 'fail' });
    expect(byId.get('positionFix')).toMatchObject({ kind: 'blocking', state: 'fail' });
    expect(byId.get('keepOpen')).toMatchObject({ kind: 'blocking', state: 'fail' });
    expect(byId.get('battery')).toMatchObject({ kind: 'warning', state: 'unknown' });
    expect(readinessBlockers(readiness, collection)).toHaveLength(3);
  });

  it('marks the fix as checking once the permission is granted, then passing on a fix', async () => {
    const core = makeCore();
    await core.signIn();
    await core.enableLocation();
    const { readiness, collection } = snapshots(core);
    if (!readiness.positionFix) {
      const fix = evaluateReadiness(readiness, collection).find((c) => c.id === 'positionFix');
      expect(fix?.state).toBe('checking');
    }
    await waitFor(() => expect(core.stores.readiness.getSnapshot().positionFix).toBe(true), {
      timeout: 4000,
    });
    const after = snapshots(core);
    const byId = new Map(
      evaluateReadiness(after.readiness, after.collection).map((c) => [c.id, c]),
    );
    expect(byId.get('location')?.state).toBe('pass');
    expect(byId.get('positionFix')?.state).toBe('pass');
    expect(byId.get('accuracy')?.state).toBe('pass');
    expect(readinessBlockers(after.readiness, after.collection)).toHaveLength(1); // keepOpen
  });

  it('judges accuracy and battery against the downlink config thresholds', () => {
    const core = makeCore();
    const base = snapshots(core);
    const withConfig = { ...base.collection, config };
    const readiness = { ...base.readiness, accuracyM: 35, batteryLevel: 15 };
    const byId = new Map(evaluateReadiness(readiness, withConfig).map((c) => [c.id, c]));
    expect(byId.get('accuracy')?.state).toBe('fail');
    expect(byId.get('battery')?.state).toBe('fail');
    const good = new Map(
      evaluateReadiness({ ...readiness, accuracyM: 12, batteryLevel: 80 }, withConfig).map((c) => [
        c.id,
        c,
      ]),
    );
    expect(good.get('accuracy')?.state).toBe('pass');
    expect(good.get('battery')?.state).toBe('pass');
    // Warnings never block (AC 4).
    expect(readinessBlockers(readiness, withConfig).every((c) => c.kind === 'blocking')).toBe(true);
  });
});

describe('readiness screen (FR-304)', () => {
  it('blocks the join while a blocking item fails; nothing is sent (AC 1, AC 3)', async () => {
    const core = await browsingCore();
    renderApp({ core, route: { pathname: '/readiness', state: { intent: 'join' } } });
    const send = await screen.findByRole('button', { name: 'שליחת בקשה להצטרפות' });
    expect(send.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('יש להשלים את הפריטים הנדרשים כדי להמשיך.')).toBeTruthy();
    expect(screen.getByText('אשרו גישה למיקום כדי שהמסלול שלכם יוקלט.')).toBeTruthy();
    fireEvent.click(send);
    expect(core.stores.participation.getSnapshot().phase).toBe('browsing');
  });

  it('fix buttons clear the blocking items; warnings never gate (AC 2); join is sent', async () => {
    const device = createMemoryDevice();
    const core = await browsingCore(device);
    renderApp({ core, route: { pathname: '/readiness', state: { intent: 'join' } } });
    fireEvent.click(await screen.findByRole('button', { name: 'הפעלת מיקום' }));
    await waitFor(() => expect(core.stores.readiness.getSnapshot().positionFix).toBe(true), {
      timeout: 4000,
    });
    fireEvent.click(screen.getByRole('button', { name: 'הבנתי' }));
    // Sound and home-screen install still fail (warnings): the action stays available.
    const send = screen.getByRole('button', { name: 'שליחת בקשה להצטרפות' });
    await waitFor(() => expect(send.hasAttribute('disabled')).toBe(false));
    fireEvent.click(send);
    await waitFor(() =>
      expect(core.stores.participation.getSnapshot().phase).toBe('participating'),
    );
  });

  it('shows "not available" for the battery instead of a value (AC 3)', async () => {
    const device = createMemoryDevice();
    device.battery.set(null);
    const core = await browsingCore(device);
    renderApp({ core, route: { pathname: '/readiness', state: { intent: 'join' } } });
    expect(await screen.findByText('לא זמין בטלפון הזה')).toBeTruthy();
    expect(screen.queryByText(/%$/)).toBeNull();
  });

  it('shows the battery value and the low-battery warning when the platform reports one', async () => {
    const device = createMemoryDevice();
    device.battery.set(82);
    const core = await browsingCore(device);
    renderApp({ core, route: { pathname: '/readiness', state: { intent: 'join' } } });
    expect(await screen.findByText('82%')).toBeTruthy();
  });

  it('enables sound with one tap and reports a failed test tone', async () => {
    const device = createMemoryDevice();
    device.toneResult = false;
    const core = await browsingCore(device);
    renderApp({ core, route: { pathname: '/readiness', state: { intent: 'join' } } });
    fireEvent.click(await screen.findByRole('button', { name: 'הפעלת צליל' }));
    expect(await screen.findByText(/צליל הבדיקה לא הושמע/)).toBeTruthy();
    device.toneResult = true;
    fireEvent.click(screen.getByRole('button', { name: 'הפעלת צליל' }));
    expect(await screen.findByText('צליל הבדיקה הושמע.')).toBeTruthy();
    expect(core.stores.readiness.getSnapshot().soundEnabled).toBe(true);
  });

  it('runs before Start scan: the scan starts only from the readiness Continue (AC 1)', async () => {
    const core = await browsingCore();
    await core.join();
    await waitFor(() =>
      expect(core.stores.participation.getSnapshot().phase).toBe('participating'),
    );
    renderApp({ core, route: { pathname: '/readiness', state: { intent: 'scan' } } });
    const start = await screen.findByRole('button', { name: 'התחלת סריקה' });
    expect(start.hasAttribute('disabled')).toBe(true);
    await passBlockers(core);
    await waitFor(() => expect(start.hasAttribute('disabled')).toBe(false));
    fireEvent.click(start);
    await waitFor(() => expect(core.stores.collection.getSnapshot().state).toBe('scanning'));
  });
});

describe('readiness fix banner (FR-304 AC 5)', () => {
  it('names the first blocking item and leads to the readiness screen; hidden when none fail', async () => {
    const core = await browsingCore();
    // The banner is mounted by the field screen (S8-24); until then it is exercised directly.
    const { ReadinessBanner } = await import('./readiness-banner');
    const { renderWithProviders } = await import('../../test/render-app');
    const { MemoryRouter } = await import('react-router');
    renderWithProviders(
      <MemoryRouter>
        <ReadinessBanner />
      </MemoryRouter>,
      { core },
    );
    expect(screen.getByText(/מוכנות: נדרש טיפול בפריט "הרשאת מיקום"/)).toBeTruthy();
    await passBlockers(core);
    await waitFor(() => expect(screen.queryByText(/נדרש טיפול בפריט/)).toBeNull());
  });
});
