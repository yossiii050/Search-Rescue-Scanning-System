import type { ParticipantTrack } from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import { P1, P2 } from '../../../test/fixture-builders';
import { createRawTracksLayerBuilder } from './raw-tracks-layer';

describe('raw-tracks layer descriptor builder (FR-611, FR-603 AC 3, FR-604 AC 2, NFR-106)', () => {
  test('maps every known point status and open-catalog unknown status to distinct shapes and tokens', () => {
    const build = createRawTracksLayerBuilder();
    const track: ParticipantTrack = {
      participationId: P1,
      points: [
        {
          lat: 31.01,
          lon: 34.95,
          deviceTime: '2026-11-25T08:00:00.000Z',
          horizontalAccuracyM: 4,
          status: 'used',
        },
        {
          lat: 31.011,
          lon: 34.951,
          deviceTime: '2026-11-25T08:00:05.000Z',
          horizontalAccuracyM: 35,
          status: 'low-accuracy',
          segmentFromPrevious: 'coverage',
        },
        {
          lat: 31.012,
          lon: 34.952,
          deviceTime: '2026-11-25T08:00:10.000Z',
          horizontalAccuracyM: 80,
          status: 'excluded-accuracy',
        },
        {
          lat: 31.09,
          lon: 34.99,
          deviceTime: '2026-11-25T08:00:15.000Z',
          horizontalAccuracyM: 5,
          status: 'excluded-jump',
        },
        {
          lat: 31.013,
          lon: 34.953,
          deviceTime: '2026-11-25T08:00:20.000Z',
          horizontalAccuracyM: 5,
          status: 'outside-window',
        },
        {
          lat: 31.014,
          lon: 34.954,
          deviceTime: '2026-11-25T08:05:00.000Z',
          horizontalAccuracyM: 5,
          status: 'used',
          segmentFromPrevious: 'gap',
        },
        {
          lat: 31.018,
          lon: 34.958,
          deviceTime: '2026-11-25T08:05:10.000Z',
          horizontalAccuracyM: 5,
          status: 'used',
          segmentFromPrevious: 'over-foot-speed',
        },
        {
          lat: 31.019,
          lon: 34.959,
          deviceTime: '2026-11-25T08:05:15.000Z',
          horizontalAccuracyM: 5,
          status: 'future-custom-status',
          segmentFromPrevious: 'future-segment-kind',
        },
      ],
    };

    const layer = build([P1], { [P1]: track });
    expect(layer.kind).toBe('raw-tracks');
    expect(layer.tracks).toHaveLength(1);

    const drawn = layer.tracks[0]!;
    // All 8 received points are drawn (FR-611 AC 1)
    expect(drawn.points).toHaveLength(8);
    expect(drawn.points.map((p) => [p.status, p.shape, p.colorToken])).toEqual([
      ['used', 'dot', '--map-track-used'],
      ['low-accuracy', 'ring', '--map-track-low-accuracy'],
      ['excluded-accuracy', 'cross', '--map-track-excluded-accuracy'],
      ['excluded-jump', 'diamond', '--map-track-excluded-jump'],
      ['outside-window', 'square', '--map-track-outside-window'],
      ['used', 'dot', '--map-track-used'],
      ['used', 'dot', '--map-track-used'],
      ['future-custom-status', 'triangle', '--map-track-other'],
    ]);

    // Segments connect kept points across intervening excluded points, with distinct dash styles
    expect(drawn.segments).toEqual([
      {
        from: [34.95, 31.01],
        to: [34.951, 31.011],
        dashStyle: 'solid',
        colorToken: '--map-track-segment-coverage',
        kind: 'coverage',
      },
      {
        from: [34.951, 31.011],
        to: [34.954, 31.014],
        dashStyle: 'long-dash',
        colorToken: '--map-track-segment-gap',
        kind: 'gap',
      },
      {
        from: [34.954, 31.014],
        to: [34.958, 31.018],
        dashStyle: 'short-dash',
        colorToken: '--map-track-segment-over-foot-speed',
        kind: 'over-foot-speed',
      },
      {
        from: [34.958, 31.018],
        to: [34.959, 31.019],
        dashStyle: 'dot-dash',
        colorToken: '--map-track-other',
        kind: 'future-segment-kind',
      },
    ]);
  });

  test('preserves per-participation descriptor identity when only another searcher updates (NFR-106)', () => {
    const build = createRawTracksLayerBuilder();
    const track1: ParticipantTrack = {
      participationId: P1,
      points: [
        {
          lat: 31.01,
          lon: 34.95,
          deviceTime: '2026-11-25T08:00:00.000Z',
          horizontalAccuracyM: 5,
          status: 'used',
        },
      ],
    };
    const track2: ParticipantTrack = {
      participationId: P2,
      points: [
        {
          lat: 31.02,
          lon: 34.96,
          deviceTime: '2026-11-25T08:00:00.000Z',
          horizontalAccuracyM: 5,
          status: 'used',
        },
      ],
    };

    const first = build([P1, P2], { [P1]: track1, [P2]: track2 });
    const updatedTrack1: ParticipantTrack = {
      ...track1,
      points: [
        ...track1.points,
        {
          lat: 31.011,
          lon: 34.951,
          deviceTime: '2026-11-25T08:00:05.000Z',
          horizontalAccuracyM: 5,
          status: 'used',
          segmentFromPrevious: 'coverage',
        },
      ],
    };
    const second = build([P1, P2], { [P1]: updatedTrack1, [P2]: track2 });

    expect(second.tracks[0]).not.toBe(first.tracks[0]);
    expect(second.tracks[1]).toBe(first.tracks[1]); // untouched searcher kept by reference
  });
});
