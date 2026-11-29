import { act, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, test } from 'vitest';
import { createIncidentStore, IncidentStoreProvider } from '../incident-state';
import type { FeedHealth } from '../live-feed';
import { createControllableFeed } from '../../test/controllable-feed';
import { INCIDENT_ID } from '../../test/fixture-builders';
import { renderWithLocale } from '../../test/render-with-locale';
import {
  createStaticIncidentStore,
  incidentSummary,
  type StaticIncident,
} from '../../test/static-incident-store';
import { FeedHealthProvider, type FeedHealthSource } from './feed-health-context';
import { IncidentLayout } from './incident-layout';
import { ShellLayout } from './shell-layout';
import { StreamHealthIndicator } from './stream-health-indicator';

function createHealthSource(
  initial: FeedHealth,
): FeedHealthSource & { set(next: FeedHealth): void } {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    getHealth: () => current,
    subscribeHealth: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      current = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

function renderShellWithHealth(
  health: FeedHealth,
  options: { lang?: 'en' | 'he'; incident?: StaticIncident } = {},
) {
  const source = createHealthSource(health);
  const view = renderWithLocale(
    <FeedHealthProvider feed={source}>
      <IncidentStoreProvider
        incidentStore={createStaticIncidentStore(options.incident ?? 'exercise', 'abc')}
      >
        <MemoryRouter initialEntries={['/incidents/abc']}>
          <Routes>
            <Route element={<ShellLayout />}>
              <Route path="incidents/:incidentId" element={<IncidentLayout />}>
                <Route
                  index
                  element={
                    <>
                      <p>content</p>
                      <StreamHealthIndicator />
                    </>
                  }
                />
              </Route>
            </Route>
          </Routes>
        </MemoryRouter>
      </IncidentStoreProvider>
    </FeedHealthProvider>,
    { lang: options.lang ?? 'en' },
  );
  return { ...view, source };
}

describe('StreamHealthIndicator in the incident screen (ICD-002 §1.1 rule 6, D4)', () => {
  test.each([
    {
      lang: 'en' as const,
      dir: 'ltr',
      groupName: 'Connection status',
      labels: {
        live: 'Live',
        connecting: 'Connecting…',
        reconnecting: 'Reconnecting…',
        disconnected: 'Disconnected',
        resyncing: 'Resyncing…',
        failed: 'Feed degraded',
      },
    },
    {
      lang: 'he' as const,
      dir: 'rtl',
      groupName: 'מצב חיבור',
      labels: {
        live: 'חי',
        connecting: 'מתחבר…',
        reconnecting: 'מתחבר מחדש…',
        disconnected: 'מנותק',
        resyncing: 'מסנכרן מחדש…',
        failed: 'תקלה בהזנה',
      },
    },
  ])(
    'shows every connection and stream health state in $lang ($dir)',
    ({ lang, dir, groupName, labels }) => {
      const { source } = renderShellWithHealth(
        {
          connection: 'connected',
          streams: { telemetry: 'live', operations: 'live', coverage: 'unavailable' },
          serverClockOffsetMs: 0,
        },
        { lang },
      );

      expect(document.documentElement).toHaveAttribute('dir', dir);
      const indicator = screen.getByRole('group', { name: groupName });
      expect(indicator).toHaveTextContent(labels.live);

      act(() =>
        source.set({
          connection: 'connecting',
          streams: { telemetry: 'loading', operations: 'loading', coverage: 'unavailable' },
          serverClockOffsetMs: 0,
        }),
      );
      expect(indicator).toHaveTextContent(labels.connecting);

      act(() =>
        source.set({
          connection: 'reconnecting',
          streams: { telemetry: 'live', operations: 'live', coverage: 'unavailable' },
          serverClockOffsetMs: 0,
        }),
      );
      expect(indicator).toHaveTextContent(labels.reconnecting);

      act(() =>
        source.set({
          connection: 'disconnected',
          streams: { telemetry: 'idle', operations: 'idle', coverage: 'unavailable' },
          serverClockOffsetMs: 0,
        }),
      );
      expect(indicator).toHaveTextContent(labels.disconnected);

      act(() =>
        source.set({
          connection: 'connected',
          streams: { telemetry: 'resyncing', operations: 'live', coverage: 'unavailable' },
          serverClockOffsetMs: 0,
        }),
      );
      expect(indicator).toHaveTextContent(labels.resyncing);

      act(() =>
        source.set({
          connection: 'connected',
          streams: { telemetry: 'failed', operations: 'live', coverage: 'unavailable' },
          serverClockOffsetMs: 0,
        }),
      );
      expect(indicator).toHaveTextContent(labels.failed);
    },
  );

  test('preserves OQ-010 neutral state while incident mode is unknown, even with live health indicator', async () => {
    const healthSource = createHealthSource({
      connection: 'connecting',
      streams: { telemetry: 'loading', operations: 'loading', coverage: 'unavailable' },
      serverClockOffsetMs: 0,
    });
    const feed = createControllableFeed({
      info: { incidentId: INCIDENT_ID, streams: ['telemetry', 'operations'] },
      respond: (stream) =>
        stream === 'operations'
          ? {
              stream,
              snapshot: {
                asOfSeq: 0,
                incident: incidentSummary(INCIDENT_ID, 'exercise'),
                participants: [],
              },
            }
          : stream === 'telemetry'
            ? { stream, snapshot: { asOfSeq: 0, participants: [] } }
            : undefined,
    });
    const incidentStore = createIncidentStore(feed);

    renderWithLocale(
      <FeedHealthProvider feed={healthSource}>
        <IncidentStoreProvider incidentStore={incidentStore}>
          <MemoryRouter initialEntries={[`/incidents/${INCIDENT_ID}`]}>
            <Routes>
              <Route element={<ShellLayout />}>
                <Route path="incidents/:incidentId" element={<IncidentLayout />}>
                  <Route
                    index
                    element={
                      <>
                        <p>incident workspace</p>
                        <StreamHealthIndicator />
                      </>
                    }
                  />
                </Route>
              </Route>
            </Routes>
          </MemoryRouter>
        </IncidentStoreProvider>
      </FeedHealthProvider>,
      { lang: 'en' },
    );

    // Before incident loads: neutral loading notice, no EXERCISE banner, connecting health badge.
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Connection status' })).toHaveTextContent(
      'Connecting…',
    );

    act(() => {
      incidentStore.start();
      healthSource.set({
        connection: 'connected',
        streams: { telemetry: 'live', operations: 'live', coverage: 'unavailable' },
        serverClockOffsetMs: 0,
      });
    });

    expect(await screen.findByRole('note')).toHaveTextContent('EXERCISE');
    expect(screen.getByText('incident workspace')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Connection status' })).toHaveTextContent('Live');
  });

  test.each([
    {
      lang: 'en' as const,
      groupName: 'Connection status',
      labels: {
        live: 'Live',
        connecting: 'Connecting…',
        resyncing: 'Resyncing…',
        failed: 'Feed degraded',
      },
    },
    {
      lang: 'he' as const,
      groupName: 'מצב חיבור',
      labels: {
        live: 'חי',
        connecting: 'מתחבר…',
        resyncing: 'מסנכרן מחדש…',
        failed: 'תקלה בהזנה',
      },
    },
  ])(
    'covers coverage stream health transitions in $lang (S3-11, ICD-002 §1.1 rule 6)',
    ({ lang, groupName, labels }) => {
      const { source } = renderShellWithHealth(
        {
          connection: 'connected',
          streams: { telemetry: 'live', operations: 'live', coverage: 'loading' },
          serverClockOffsetMs: 0,
        },
        { lang },
      );

      const indicator = screen.getByRole('group', { name: groupName });
      expect(indicator).toHaveTextContent(labels.connecting);

      act(() =>
        source.set({
          connection: 'connected',
          streams: { telemetry: 'live', operations: 'live', coverage: 'live' },
          serverClockOffsetMs: 0,
        }),
      );
      expect(indicator).toHaveTextContent(labels.live);

      act(() =>
        source.set({
          connection: 'connected',
          streams: { telemetry: 'live', operations: 'live', coverage: 'resyncing' },
          serverClockOffsetMs: 0,
        }),
      );
      expect(indicator).toHaveTextContent(labels.resyncing);

      act(() =>
        source.set({
          connection: 'connected',
          streams: { telemetry: 'live', operations: 'live', coverage: 'failed' },
          serverClockOffsetMs: 0,
        }),
      );
      expect(indicator).toHaveTextContent(labels.failed);

      // Unavailable coverage stream does not degrade the indicator when served streams are live.
      act(() =>
        source.set({
          connection: 'connected',
          streams: { telemetry: 'live', operations: 'live', coverage: 'unavailable' },
          serverClockOffsetMs: 0,
        }),
      );
      expect(indicator).toHaveTextContent(labels.live);
    },
  );
});
