import type { OperationsApiClient } from '@sar/api-client';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { createControllableFeed, flush } from '../../../test/controllable-feed';
import { baseFixture, INCIDENT_ID } from '../../../test/fixture-builders';
import { CommandsProvider } from '../../commands';
import { createIncidentStore, IncidentStoreProvider } from '../../incident-state';
import { useIncidentTimes } from './use-incident-times';

const OPENED = '2026-11-25T08:00:00.000Z';
const CLOSED = '2026-11-25T09:30:00.000Z';

function Probe() {
  const { openedAt, closedAt } = useIncidentTimes();
  return (
    <p>
      opened={String(openedAt)} closed={String(closedAt)}
    </p>
  );
}

function setup(getIncident: OperationsApiClient['getIncident'] | undefined, feedOpenedAt?: string) {
  const fixture = baseFixture();
  const feed = createControllableFeed({
    info: {
      incidentId: INCIDENT_ID,
      streams: ['telemetry', 'operations'],
      ...(feedOpenedAt ? { openedAt: feedOpenedAt } : {}),
    },
    respond: (stream) =>
      stream === 'telemetry'
        ? { stream, snapshot: fixture.snapshots.telemetry }
        : { stream: 'operations', snapshot: fixture.snapshots.operations },
  });
  const store = createIncidentStore(feed);
  const operations = getIncident ? ({ getIncident } as unknown as OperationsApiClient) : undefined;
  const tree = (
    <IncidentStoreProvider incidentStore={store}>
      <Probe />
    </IncidentStoreProvider>
  );
  const view = render(
    operations ? <CommandsProvider operations={operations}>{tree}</CommandsProvider> : tree,
  );
  const start = () =>
    act(async () => {
      store.start();
      await flush();
    });
  return { ...view, start };
}

const item = (extra: object = {}) => ({
  incident: baseFixture().snapshots.operations.incident,
  openedAt: OPENED,
  activeParticipantCount: 1,
  ...extra,
});

describe('useIncidentTimes (OQ-044)', () => {
  test('reads openedAt and closedAt from the REST incident', async () => {
    const getIncident = vi.fn(() => Promise.resolve(item({ closedAt: CLOSED })));
    const { start } = setup(getIncident);
    await start();
    expect(getIncident).toHaveBeenCalledWith(
      INCIDENT_ID,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(
      screen.getByText(`opened=${Date.parse(OPENED)} closed=${Date.parse(CLOSED)}`),
    ).toBeInTheDocument();
  });

  test('a failed request leaves the feed value, or nothing', async () => {
    const failing = vi.fn(() => Promise.reject(new Error('down')));
    const withFeed = setup(failing, OPENED);
    await withFeed.start();
    expect(screen.getByText(`opened=${Date.parse(OPENED)} closed=undefined`)).toBeInTheDocument();
    withFeed.unmount();
    const without = setup(failing);
    await without.start();
    expect(screen.getByText('opened=undefined closed=undefined')).toBeInTheDocument();
  });

  test('a time that cannot be parsed is unknown, never NaN', async () => {
    const getIncident = vi.fn(() => Promise.resolve(item({ openedAt: 'garbage' })));
    const { start } = setup(getIncident);
    await start();
    expect(screen.getByText('opened=undefined closed=undefined')).toBeInTheDocument();
  });

  test('the request is aborted when the component goes away', async () => {
    let signal: AbortSignal | undefined;
    const getIncident = vi.fn((_id: string, options?: { signal?: AbortSignal }) => {
      signal = options?.signal;
      return new Promise<never>(() => undefined);
    });
    const { start, unmount } = setup(getIncident as unknown as OperationsApiClient['getIncident']);
    await start();
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  test('without REST the feed value is used', async () => {
    const { start } = setup(undefined, OPENED);
    await start();
    expect(screen.getByText(`opened=${Date.parse(OPENED)} closed=undefined`)).toBeInTheDocument();
  });
});
