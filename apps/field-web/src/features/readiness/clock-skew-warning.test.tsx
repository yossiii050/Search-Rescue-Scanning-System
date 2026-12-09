import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createClockSkewMonitor,
  createLoopbackCore,
  demoFixture,
  type ClockSkewMonitor,
  type FieldCore,
} from '../../core';
import { renderApp } from '../../test/render-app';

// S9-07 (Sprint 9 D4, OQ-158): the clock warning in the readiness check and the status bar.
// AC: a skewed fake clock shows the warning; a fixed (correct) clock hides it.

// The field screen is rendered around a stub map (jsdom has no WebGL).
vi.mock('../../map', () => ({ FieldMap: () => <div data-testid="map" /> }));

const SERVER = Date.parse('2026-12-09T08:00:00.000Z');
const DATE_HEADER = 'Wed, 09 Dec 2026 08:00:00 GMT';

const cores: FieldCore[] = [];

afterEach(() => {
  for (const core of cores.splice(0)) core.dispose();
});

/** A fake device clock, and a monitor on it fed like the app does: through the `fetch` of an API answer. */
function skewSetup(deviceOffsetMs: number) {
  const clock = { at: SERVER + deviceOffsetMs, now: () => clock.at };
  const clockSkew = createClockSkewMonitor(clock);
  const answer = async () => {
    const fetch = clockSkew.wrapFetch(() =>
      Promise.resolve(new Response('{}', { status: 200, headers: { date: DATE_HEADER } })),
    );
    await act(async () => {
      await fetch('/v1/me');
    });
  };
  return { clock, clockSkew, answer };
}

async function browsingCore(clockSkew: ClockSkewMonitor) {
  const core = createLoopbackCore({ fixture: demoFixture(), fixIntervalMs: 25, clockSkew });
  cores.push(core);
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

const readinessRoute = { pathname: '/readiness', state: { intent: 'join' } };

describe('clock skew warning in the readiness check (S9-07)', () => {
  it('shows a warning item when the phone clock is 94 s behind (Hebrew)', async () => {
    const { clockSkew, answer } = skewSetup(-94_000);
    const core = await browsingCore(clockSkew);
    await answer();
    renderApp({ core, route: readinessRoute });

    expect(await screen.findByText('שעון הטלפון')).toBeTruthy();
    expect(screen.getByText('מאחר ב־94 שנ׳')).toBeTruthy();
    expect(
      screen.getByText(
        'שעון הטלפון לא תואם לשעון השרת, ולכן ייתכן שהמסלול לא יגיע למפקדה. הגדירו תאריך ושעה אוטומטיים בהגדרות הטלפון.',
      ),
    ).toBeTruthy();
  });

  it('shows a warning item when the phone clock is 94 s ahead (English)', async () => {
    const { clockSkew, answer } = skewSetup(94_000);
    const core = await browsingCore(clockSkew);
    await answer();
    renderApp({ core, lang: 'en', route: readinessRoute });

    expect(await screen.findByText('Phone clock')).toBeTruthy();
    expect(screen.getByText('94 s ahead')).toBeTruthy();
    expect(core.stores.readiness.getSnapshot().clockSkewSec).toBe(94);
  });

  it('has no clock item when the clock is right, and hides it when the skew is fixed', async () => {
    const { clock, clockSkew, answer } = skewSetup(0);
    const core = await browsingCore(clockSkew);
    await answer();
    renderApp({ core, lang: 'en', route: readinessRoute });

    await screen.findByText('Battery');
    expect(screen.queryByText('Phone clock')).toBeNull();

    clock.at = SERVER - 94_000;
    await answer();
    expect(await screen.findByText('Phone clock')).toBeTruthy();

    clock.at = SERVER + 5_000;
    await answer();
    await waitFor(() => expect(screen.queryByText('Phone clock')).toBeNull());
  });

  it('does not warn at exactly 30 s', async () => {
    const { clockSkew, answer } = skewSetup(30_000);
    const core = await browsingCore(clockSkew);
    await answer();
    renderApp({ core, lang: 'en', route: readinessRoute });

    await screen.findByText('Battery');
    expect(screen.queryByText('Phone clock')).toBeNull();
  });
});

describe('clock skew indicator in the status bar (S9-07)', () => {
  async function fieldCore(clockSkew: ClockSkewMonitor) {
    const core = await browsingCore(clockSkew);
    await core.enableLocation();
    await waitFor(() => expect(core.stores.readiness.getSnapshot().positionFix).toBe(true), {
      timeout: 4000,
    });
    core.acknowledgeKeepOpen();
    expect((await core.join()).ok).toBe(true);
    return core;
  }

  it('shows the clock chip while skewed and hides it when the clock is right', async () => {
    const { clock, clockSkew, answer } = skewSetup(-94_000);
    const core = await fieldCore(clockSkew);
    await answer();
    renderApp({ core, route: '/field' });

    expect(await screen.findByText('שעון')).toBeTruthy();
    expect(screen.getByText('מאחר ב־94 שנ׳')).toBeTruthy();

    clock.at = SERVER;
    await answer();
    await waitFor(() => expect(screen.queryByText('שעון')).toBeNull());
  });

  it('shows no clock chip with a correct clock (English)', async () => {
    const { clockSkew, answer } = skewSetup(1_000);
    const core = await fieldCore(clockSkew);
    await answer();
    renderApp({ core, lang: 'en', route: '/field' });

    await screen.findByText('Sent');
    expect(screen.queryByText('Clock')).toBeNull();
  });
});
