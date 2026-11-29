import type { TracksResponse } from '@sar/contracts';
import { describe, expect, test, vi } from 'vitest';
import { createManualClock } from '../../test/manual-clock';
import { createSelectedTrackStore } from './create-selected-track-store';

const INC = '11111111-1111-4111-8111-111111111111';
const P1 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a01';
const P2 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02';

const response = (participationId: string): TracksResponse =>
  ({
    tracks: [{ participationId, points: [] }],
    nextFromTime: '2026-11-25T08:10:00.000Z',
  }) as unknown as TracksResponse;

describe('createSelectedTrackStore (S6U-09 AC 1)', () => {
  test('loads the selected participant only, starts on selection and stops on deselection', async () => {
    const getTracks = vi.fn((_: string, query?: { participationId?: string[] }) =>
      Promise.resolve(response(query?.participationId?.[0] ?? '')),
    );
    const clock = createManualClock(0);
    const selected = createSelectedTrackStore({
      client: { getTracks } as never,
      clock,
    });
    selected.select(INC, P1);
    await vi.waitFor(() => expect(getTracks).toHaveBeenCalledTimes(1));
    expect(getTracks.mock.calls[0]?.[1]).toEqual({ participationId: [P1] });
    expect(clock.pending()).toBeGreaterThan(0);

    selected.select(INC, undefined);
    expect(clock.pending()).toBe(0);
    expect(selected.store.getState().tracksById).toEqual({});
  });

  test('switching to another participant forgets the previous track at once', async () => {
    const getTracks = vi.fn((_: string, query?: { participationId?: string[] }) =>
      Promise.resolve(response(query?.participationId?.[0] ?? '')),
    );
    const clock = createManualClock(0);
    const selected = createSelectedTrackStore({ client: { getTracks } as never, clock });
    selected.select(INC, P1);
    await vi.waitFor(() => expect(selected.store.getState().status).toBe('ready'));
    selected.select(INC, P2);
    expect(selected.store.getState().tracksById[P1]).toBeUndefined();
    await vi.waitFor(() => expect(getTracks).toHaveBeenCalledTimes(2));
    expect(getTracks.mock.calls[1]?.[1]).toEqual({ participationId: [P2] });
  });
});
