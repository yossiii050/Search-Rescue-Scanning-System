import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createCoverageClient, type FetchLike } from '@sar/api-client';
import {
  validatorFor,
  type ParticipantTrack,
  type TrackPoint,
  type TracksResponse,
} from '@sar/contracts';
import { describe, expect, test, vi } from 'vitest';
import { INCIDENT_ID, P1, P2 } from '../../test/fixture-builders';
import { createManualClock } from '../../test/manual-clock';
import {
  RAW_TRACKS_FULL_MS,
  RAW_TRACKS_INCREMENTAL_MS,
  createRawTracksStore,
  type RawTracksClient,
} from './create-raw-tracks-store';

const validateTracksResponse = validatorFor<TracksResponse>('c2', 'TracksResponse');
const validateParticipantTrack = validatorFor<ParticipantTrack>('c2', 'ParticipantTrack');
const validateTrackPoint = validatorFor<TrackPoint>('c2', 'TrackPoint');

const EXAMPLES_DIR = resolve(process.cwd(), '..', '..', 'contracts', 'examples');
const readExample = <T>(filename: string): T =>
  JSON.parse(readFileSync(resolve(EXAMPLES_DIR, filename), 'utf8')) as T;

async function flush(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

function point(
  deviceTime: string,
  status: string,
  lat: number,
  segmentFromPrevious?: string,
): TrackPoint {
  return {
    lat,
    lon: 34.95,
    deviceTime,
    horizontalAccuracyM: 5,
    status,
    ...(segmentFromPrevious === undefined ? {} : { segmentFromPrevious }),
  };
}

describe('raw tracks contract tests against S3-01 examples (S3-15 AC 3)', () => {
  test('validates all published valid track examples and rejects invalid examples', () => {
    expect(validateTracksResponse(readExample('c2.TracksResponse.example.json')).ok).toBe(true);
    expect(validateParticipantTrack(readExample('c2.ParticipantTrack.example.json')).ok).toBe(true);
    expect(validateTrackPoint(readExample('c2.TrackPoint.example.json')).ok).toBe(true);
    expect(validateTrackPoint(readExample('c2.TrackPoint.excluded-jump.json')).ok).toBe(true);
    expect(validateTrackPoint(readExample('c2.TrackPoint.with-segment.json')).ok).toBe(true);

    expect(
      validateTracksResponse(readExample('c2.TracksResponse.missing-next-from-time.invalid.json'))
        .ok,
    ).toBe(false);
    expect(
      validateParticipantTrack(readExample('c2.ParticipantTrack.missing-points.invalid.json')).ok,
    ).toBe(false);
    expect(validateTrackPoint(readExample('c2.TrackPoint.missing-status.invalid.json')).ok).toBe(
      false,
    );
  });

  test('loads TracksResponse example through the generated @sar/api-client coverage client', async () => {
    const example = readExample<TracksResponse>('c2.TracksResponse.example.json');
    const calls: string[] = [];
    const fakeFetch: FetchLike = async (url) => {
      calls.push(url);
      return new Response(JSON.stringify(example), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const client = createCoverageClient({ baseUrl: 'https://edge.test', fetch: fakeFetch });
    const clock = createManualClock();
    const rawTracks = createRawTracksStore({ client, clock });

    rawTracks.setEnabled(true, INCIDENT_ID);
    await flush(16);

    expect(calls).toEqual([`https://edge.test/v1/c2/incidents/${INCIDENT_ID}/tracks`]);
    const state = rawTracks.store.getState();
    expect(state.status).toBe('ready');
    expect(state.nextFromTime).toBe(example.nextFromTime);
    expect(state.trackIds).toEqual([example.tracks[0]!.participationId]);
    expect(state.tracksById[example.tracks[0]!.participationId]?.points).toEqual(
      example.tracks[0]!.points,
    );
    rawTracks.stop();
  });
});

describe('raw tracks toggle lifecycle, refresh cadences, cancellation, and error handling (S3-15 AC 2, ICD-002 §4.2)', () => {
  test('makes zero requests while toggle is off, even as time advances', async () => {
    const requests: Array<{ incidentId: string; fromTime: string | undefined }> = [];
    const client: RawTracksClient = {
      getTracks: async (incidentId, query) => {
        requests.push({ incidentId, fromTime: query?.fromTime });
        return { tracks: [], nextFromTime: '2026-11-25T08:00:00.000Z' };
      },
    };
    const clock = createManualClock();
    const rawTracks = createRawTracksStore({ client, clock });

    rawTracks.setEnabled(false, INCIDENT_ID);
    clock.advance(120_000);
    await flush();

    expect(requests).toEqual([]);
    expect(rawTracks.store.getState().status).toBe('idle');
  });

  test('does full load on enable, incremental every 10 s with fromTime merge, and full reload every 60 s', async () => {
    const requests: Array<{ fromTime: string | undefined }> = [];
    const responses: TracksResponse[] = [
      // 0 s: initial full load
      {
        tracks: [
          {
            participationId: P1,
            points: [
              point('2026-11-25T08:00:00.000Z', 'used', 31.01),
              point('2026-11-25T08:00:05.000Z', 'used', 31.011, 'coverage'),
            ],
          },
          {
            participationId: P2,
            points: [point('2026-11-25T08:00:00.000Z', 'used', 31.02)],
          },
        ],
        nextFromTime: '2026-11-25T08:00:05.000Z',
      },
      // 10 s: incremental refresh updates P1 from 08:00:05 (re-evaluating its status) and leaves P2 untouched
      {
        tracks: [
          {
            participationId: P1,
            points: [
              point('2026-11-25T08:00:05.000Z', 'low-accuracy', 31.011, 'coverage'),
              point('2026-11-25T08:00:10.000Z', 'used', 31.012, 'over-foot-speed'),
            ],
          },
        ],
        nextFromTime: '2026-11-25T08:00:10.000Z',
      },
    ];
    let responseIndex = 0;
    const client: RawTracksClient = {
      getTracks: async (_incidentId, query) => {
        requests.push({ fromTime: query?.fromTime });
        const next = responses[responseIndex];
        if (next) {
          responseIndex += 1;
          return next;
        }
        return {
          tracks: [
            {
              participationId: P1,
              points: [
                point('2026-11-25T07:59:50.000Z', 'used', 31.009), // back-filled older point
                point('2026-11-25T08:00:00.000Z', 'used', 31.01, 'coverage'),
                point('2026-11-25T08:00:05.000Z', 'low-accuracy', 31.011, 'coverage'),
                point('2026-11-25T08:00:10.000Z', 'used', 31.012, 'over-foot-speed'),
              ],
            },
            {
              participationId: P2,
              points: [point('2026-11-25T08:00:00.000Z', 'used', 31.02)],
            },
          ],
          nextFromTime: '2026-11-25T08:00:55.000Z',
        };
      },
    };
    const clock = createManualClock();
    const rawTracks = createRawTracksStore({ client, clock });

    rawTracks.setEnabled(true, INCIDENT_ID);
    await flush();
    expect(requests).toEqual([{ fromTime: undefined }]);
    const p2Before = rawTracks.store.getState().tracksById[P2];

    // Incremental refresh at 10 s
    clock.advance(RAW_TRACKS_INCREMENTAL_MS);
    await flush();
    expect(requests).toEqual([{ fromTime: undefined }, { fromTime: '2026-11-25T08:00:05.000Z' }]);
    // P1 replaced points >= 08:00:05 and kept 08:00:00; P2 kept exact object identity (NFR-106).
    expect(rawTracks.store.getState().tracksById[P1]?.points.map((p) => p.status)).toEqual([
      'used',
      'low-accuracy',
      'used',
    ]);
    expect(rawTracks.store.getState().tracksById[P2]).toBe(p2Before);

    // Advance remaining 50 s to hit 60 s full reload
    clock.advance(RAW_TRACKS_FULL_MS - RAW_TRACKS_INCREMENTAL_MS);
    await flush();
    const fullCalls = requests.filter((r) => r.fromTime === undefined);
    expect(fullCalls.length).toBeGreaterThanOrEqual(2);
    // Back-filled older point now present after full reload.
    expect(rawTracks.store.getState().tracksById[P1]?.points[0]?.deviceTime).toBe(
      '2026-11-25T07:59:50.000Z',
    );
    rawTracks.stop();
  });

  test('turning off stops timers, aborts in-flight request, and turning on again does a fresh full load', async () => {
    const signals: AbortSignal[] = [];
    const requests: Array<{ fromTime: string | undefined }> = [];
    let resolveInFlight: ((r: TracksResponse) => void) | undefined;

    const client: RawTracksClient = {
      getTracks: (_incidentId, query, options) => {
        requests.push({ fromTime: query?.fromTime });
        if (options?.signal) signals.push(options.signal);
        return new Promise<TracksResponse>((resolvePromise) => {
          resolveInFlight = resolvePromise;
        });
      },
    };
    const clock = createManualClock();
    const rawTracks = createRawTracksStore({ client, clock });

    rawTracks.setEnabled(true, INCIDENT_ID);
    expect(requests).toEqual([{ fromTime: undefined }]);
    expect(signals[0]?.aborted).toBe(false);

    // Turn OFF while request is still in flight
    rawTracks.setEnabled(false, INCIDENT_ID);
    expect(signals[0]?.aborted).toBe(true);
    // Resolving the aborted request does nothing
    resolveInFlight?.({
      tracks: [{ participationId: P1, points: [point('2026-11-25T08:00:00.000Z', 'used', 31.01)] }],
      nextFromTime: '2026-11-25T08:00:00.000Z',
    });
    await flush();
    expect(rawTracks.store.getState().trackIds).toEqual([]);

    // Timers stopped while off
    clock.advance(120_000);
    await flush();
    expect(requests).toHaveLength(1);

    // Turn ON again -> fresh full load (fromTime: undefined)
    rawTracks.setEnabled(true, INCIDENT_ID);
    expect(requests).toEqual([{ fromTime: undefined }, { fromTime: undefined }]);
    rawTracks.stop();
  });

  test('keeps last loaded tracks and sets status to error when refresh fails', async () => {
    let shouldFail = false;
    const client: RawTracksClient = {
      getTracks: async () => {
        if (shouldFail) throw new Error('503 service.unavailable');
        return {
          tracks: [
            { participationId: P1, points: [point('2026-11-25T08:00:00.000Z', 'used', 31.01)] },
          ],
          nextFromTime: '2026-11-25T08:00:00.000Z',
        };
      },
    };
    const clock = createManualClock();
    const rawTracks = createRawTracksStore({ client, clock });

    rawTracks.setEnabled(true, INCIDENT_ID);
    await flush();
    expect(rawTracks.store.getState().status).toBe('ready');
    expect(rawTracks.store.getState().trackIds).toEqual([P1]);

    shouldFail = true;
    clock.advance(RAW_TRACKS_INCREMENTAL_MS);
    await flush();
    expect(rawTracks.store.getState().status).toBe('error');
    expect(rawTracks.store.getState().trackIds).toEqual([P1]); // last data preserved

    shouldFail = false;
    clock.advance(RAW_TRACKS_INCREMENTAL_MS);
    await flush();
    expect(rawTracks.store.getState().status).toBe('ready');
    rawTracks.stop();
  });
});

describe('clear() (S6U-09 review)', () => {
  test('cancels a request in flight, and a late response does not come back', async () => {
    let signal: AbortSignal | undefined;
    let answer: ((value: unknown) => void) | undefined;
    const client = {
      getTracks: (_id: string, _q?: unknown, options?: { signal?: AbortSignal }) => {
        signal = options?.signal;
        return new Promise((resolve) => {
          answer = resolve;
        });
      },
    };
    const clock = createManualClock(0);
    const raw = createRawTracksStore({ client: client as never, clock });
    raw.setEnabled(true, 'inc');
    raw.clear();
    expect(signal?.aborted).toBe(true);
    answer?.({ tracks: [{ participationId: 'p1', points: [] }], nextFromTime: 'x' });
    await flush();
    expect(raw.store.getState().tracksById).toEqual({});
    raw.stop();
  });

  test('clear() while enabled does not stop the refresh loop: the next refresh still fetches', async () => {
    const getTracks = vi.fn(() => Promise.resolve({ tracks: [], nextFromTime: 'x' }));
    const clock = createManualClock(0);
    const raw = createRawTracksStore({ client: { getTracks } as never, clock });
    raw.setEnabled(true, 'inc');
    await vi.waitFor(() => expect(getTracks).toHaveBeenCalledTimes(1));
    raw.clear();
    clock.advance(RAW_TRACKS_INCREMENTAL_MS);
    await vi.waitFor(() => expect(getTracks).toHaveBeenCalledTimes(2));
    raw.stop();
  });
});
