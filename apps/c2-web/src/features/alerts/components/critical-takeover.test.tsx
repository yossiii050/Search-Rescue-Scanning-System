import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OperationsApiClient } from '@sar/api-client';
import type { Alert, OperationsSnapshot } from '@sar/contracts';
import { defaultLanguage, namespaces, resources } from '@sar/i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NowProvider } from '../../../shared/lib/use-now';
import { createUiStore, UiStateProvider } from '../../../shared/ui-state/ui-state';
import { createControllableFeed, flush } from '../../../test/controllable-feed';
import { createManualClock } from '../../../test/manual-clock';
import { createStaticAuthStore } from '../../../test/static-auth-store';
import { AuthProvider } from '../../auth';
import { CommandsProvider } from '../../commands';
import { createIncidentStore, IncidentStoreProvider } from '../../incident-state';
import { ALERT_MUTE_STORAGE_KEY, resetAlertSoundForTest } from '../model/alert-sound';
import { AlertMuteButton } from './alert-mute-button';
import { CriticalTakeover } from './critical-takeover';
import { SoundEnableChip } from './sound-enable-chip';

const INCIDENT_ID = '11111111-1111-4111-8111-111111111111';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T1 = 'tttt1111-1111-4111-8111-111111111111';

function createTestI18n(lang: string) {
  const instance = i18next.createInstance();
  void instance.init({
    resources,
    lng: lang,
    fallbackLng: defaultLanguage,
    ns: [...namespaces],
    defaultNS: 'common',
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return instance;
}

function makeAlert(overrides: Partial<Alert> & { alertId: string; type: string }): Alert {
  return {
    incidentId: INCIDENT_ID,
    level: 'critical',
    state: 'open',
    raisedAt: '2026-12-03T10:00:00.000Z',
    participationId: P1,
    teamId: T1,
    position: { lat: 31.7683, lon: 35.2137 },
    data: { batteryPct: 42 },
    version: 1,
    ...overrides,
  };
}

function makeSnapshot(alerts: Alert[] = []): OperationsSnapshot {
  return {
    asOfSeq: 10,
    incident: {
      incidentId: INCIDENT_ID,
      name: 'Carmel Search',
      mode: 'exercise',
      state: 'open',
      primaryReferencePoint: { lat: 31.7683, lon: 35.2137 },
      searchArea: { type: 'Point', coordinates: [35.2137, 31.7683] },
      searchAreaShape: { type: 'circle', radiusM: 500 },
      openedAt: '2026-12-03T09:00:00.000Z',
      version: 1,
    },
    participants: [
      {
        participationId: P1,
        displayName: 'Noam',
        state: 'scanning',
        trustLevel: 'trained',
        teamId: T1,
        isSimulated: true,
        version: 1,
      },
    ],
    teams: [
      {
        teamId: T1,
        incidentId: INCIDENT_ID,
        name: 'Alpha',
        supervisionMode: 'team-leader',
        createdAt: '2026-12-03T09:00:00.000Z',
        invitations: [],
        version: 1,
      },
    ],
    alerts,
    broadcasts: [],
  };
}

async function renderTakeover(options: {
  lang?: 'en' | 'he';
  initialAlerts?: Alert[];
  capabilities?: string[];
  operations?: Partial<OperationsApiClient>;
  includeSoundControls?: boolean;
}) {
  const clock = createManualClock(Date.parse('2026-12-03T10:00:10.000Z'));
  const feed = createControllableFeed({
    info: { incidentId: INCIDENT_ID, streams: ['operations'] },
    respond: (stream) =>
      stream === 'operations'
        ? { stream: 'operations', snapshot: makeSnapshot(options.initialAlerts ?? []) }
        : undefined,
  });
  const incidentStore = createIncidentStore(feed);
  incidentStore.start();
  await flush();

  const authStore = createStaticAuthStore(
    options.capabilities ?? ['c2.view', 'alerts.acknowledge'],
  );
  const uiStore = createUiStore();
  const i18n = createTestI18n(options.lang ?? 'en');
  const operations = (options.operations ?? {
    acknowledgeAlert: vi.fn(),
  }) as OperationsApiClient;

  const view = render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider authStore={authStore}>
        <IncidentStoreProvider incidentStore={incidentStore}>
          <UiStateProvider uiStore={uiStore}>
            <NowProvider clock={clock}>
              <CommandsProvider operations={operations} clock={clock}>
                <div role="region" aria-label="animated-root">
                  <CriticalTakeover />
                  {options.includeSoundControls ? (
                    <>
                      <AlertMuteButton />
                      <SoundEnableChip />
                    </>
                  ) : null}
                </div>
              </CommandsProvider>
            </NowProvider>
          </UiStateProvider>
        </IncidentStoreProvider>
      </AuthProvider>
    </I18nextProvider>,
  );

  return { ...view, feed, clock, incidentStore, uiStore, operations };
}

describe('CriticalTakeover (S7-21, FR-802, NFR-107)', () => {
  afterEach(() => {
    globalThis.localStorage.clear();
    resetAlertSoundForTest();
  });

  it('AC 1: shows three Critical alerts within one second strictly in raisedAt order, each needing acknowledgement', async () => {
    const a1 = makeAlert({
      alertId: 'a-1',
      type: 'sos',
      raisedAt: '2026-12-03T10:00:01.000Z',
      text: 'First SOS',
    });
    const a2 = makeAlert({
      alertId: 'a-2',
      type: 'critical-finding',
      raisedAt: '2026-12-03T10:00:01.400Z',
      text: 'Second finding',
    });
    const a3 = makeAlert({
      alertId: 'a-3',
      type: 'subject-found',
      raisedAt: '2026-12-03T10:00:01.900Z',
    });

    const acknowledgeAlert = vi.fn().mockImplementation(async (alertId: string) => ({
      ...a1,
      alertId,
      acknowledgement: { by: 'op-self', at: '2026-12-03T10:00:10.000Z' },
      version: 2,
    }));

    const { feed } = await renderTakeover({ operations: { acknowledgeAlert } });

    act(() => {
      // Emit out of order within 1 s
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 11,
        time: '2026-12-03T10:00:01.900Z',
        data: { ...a3 },
      });
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 12,
        time: '2026-12-03T10:00:01.000Z',
        data: { ...a1 },
      });
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 13,
        time: '2026-12-03T10:00:01.400Z',
        data: { ...a2 },
      });
    });

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    expect(screen.getByText('First SOS')).toBeInTheDocument();

    // Acknowledge first -> server confirms via alert.upserted.v1 -> second appears
    fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }));
    await act(async () => {
      await flush();
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 14,
        time: '2026-12-03T10:00:11.000Z',
        data: {
          ...a1,
          acknowledgement: { by: 'op-self', at: '2026-12-03T10:00:11.000Z' },
          version: 2,
        },
      });
    });

    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    expect(screen.getByText('Second finding')).toBeInTheDocument();

    // Acknowledge second -> third appears
    fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }));
    await act(async () => {
      await flush();
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 15,
        time: '2026-12-03T10:00:12.000Z',
        data: {
          ...a2,
          acknowledgement: { by: 'op-self', at: '2026-12-03T10:00:12.000Z' },
          version: 2,
        },
      });
    });

    expect(screen.queryByText('1 of 2')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Subject found' })).toBeInTheDocument();
  });

  it('shows "Acknowledged by ..." for 2 s when another operator acknowledges the active alert', async () => {
    const a1 = makeAlert({ alertId: 'a-other', type: 'sos' });
    const { feed, clock } = await renderTakeover({ initialAlerts: [a1] });

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    act(() => {
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 11,
        time: '2026-12-03T10:00:11.000Z',
        data: {
          ...a1,
          acknowledgement: { by: 'Cmdr Dana', at: '2026-12-03T10:00:11.000Z' },
          version: 2,
        },
      });
    });

    expect(screen.getByText('Acknowledged by Cmdr Dana')).toBeInTheDocument();

    act(() => {
      clock.advance(2_000);
    });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('AC 2 (NFR-107): renders in a portal outside animated containers within 1 s under a busy animation loop', async () => {
    const { feed } = await renderTakeover({});

    // Start a busy rAF loop simulating heavy map work
    let running = true;
    let rafId = 0;
    const busyFrame = () => {
      if (!running) return;
      let acc = 0;
      for (let i = 0; i < 10_000; i += 1) acc += i;
      if (acc < 0) return;
      rafId = globalThis.requestAnimationFrame(busyFrame);
    };
    rafId = globalThis.requestAnimationFrame(busyFrame);

    const startMs = performance.now();
    act(() => {
      feed.emit({
        type: 'alert.upserted.v1',
        incidentId: INCIDENT_ID,
        stream: 'operations',
        seq: 11,
        time: '2026-12-03T10:00:10.000Z',
        data: { ...makeAlert({ alertId: 'a-nfr107', type: 'sos' }) },
      });
    });
    const dialog = screen.getByRole('alertdialog');
    const elapsedMs = performance.now() - startMs;

    running = false;
    globalThis.cancelAnimationFrame(rafId);

    expect(elapsedMs).toBeLessThan(1_000);
    // Portal lives on document.body, NOT inside the animated container
    const animatedRoot = screen.getByRole('region', { name: 'animated-root' });
    expect(within(animatedRoot).queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(dialog).toBeInTheDocument();
  });

  it('AC 3: CSS pulse is 1 Hz (<= 3 Hz WCAG 2.3.1) and steady under prefers-reduced-motion', () => {
    const cssPath = resolve(
      dirname(fileURLToPath(import.meta.url)),
      './critical-takeover.module.css',
    );
    const css = readFileSync(cssPath, 'utf8');
    expect(css).toMatch(/animation:\s*critical-pulse\s+1s\b/);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    expect(css).toMatch(/animation:\s*none/);
  });

  it('AC 4: Escape does not close the panel, focus goes to Acknowledge, and role="alertdialog" is set', async () => {
    const a1 = makeAlert({ alertId: 'a-focus', type: 'sos' });
    await renderTakeover({ initialAlerts: [a1] });

    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveAttribute('aria-live', 'assertive');
    const ackButton = screen.getByRole('button', { name: 'Acknowledge' });
    expect(ackButton).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('AC 5: muting is remembered in localStorage and never hides the visual takeover panel', async () => {
    const a1 = makeAlert({ alertId: 'a-mute', type: 'sos' });
    await renderTakeover({ initialAlerts: [a1], includeSoundControls: true });

    expect(screen.getByRole('button', { name: 'Sound off: click to enable' })).toBeInTheDocument();
    const muteBtn = screen.getByRole('button', { name: 'Mute alert sound' });
    fireEvent.click(muteBtn);

    expect(globalThis.localStorage.getItem(ALERT_MUTE_STORAGE_KEY)).toBe('true');
    expect(screen.getByRole('button', { name: 'Unmute alert sound' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Takeover panel remains visible while muted
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('OQ-070: the first press does not remove the "Sound off" chip (no layout shift between pointerdown and pointerup); the click does', async () => {
    const a1 = makeAlert({ alertId: 'a-chip', type: 'sos' });
    await renderTakeover({ initialAlerts: [a1], includeSoundControls: true });
    const chip = () => screen.queryByRole('button', { name: 'Sound off: click to enable' });
    expect(chip()).toBeInTheDocument();

    fireEvent.pointerDown(document.body);
    expect(chip()).toBeInTheDocument();

    fireEvent.click(document.body);
    await flush();
    expect(chip()).not.toBeInTheDocument();
  });

  it('AC 6: renders cleanly in Hebrew (RTL) and English (LTR)', async () => {
    const a1 = makeAlert({ alertId: 'a-he', type: 'sos', text: 'זקוק לעזרה' });
    const { unmount: unmountHe } = await renderTakeover({ lang: 'he', initialAlerts: [a1] });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'אישור קבלה' })).toBeInTheDocument();
    expect(screen.getByText('זקוק לעזרה')).toBeInTheDocument();
    unmountHe();

    const { unmount: unmountEn } = await renderTakeover({ lang: 'en', initialAlerts: [a1] });
    expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeInTheDocument();
    unmountEn();
  });
});
