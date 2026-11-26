import type { LayerId } from './layer-descriptors';

/**
 * Symbols a legend entry can show. A closed set: the legend component of `panels` draws each with
 * its own shape and token color, and takes its label from the translations.
 */
export type LegendSymbol =
  | 'participant-ok'
  | 'participant-no-comms'
  | 'participant-lost-contact'
  | 'participant-simulated'
  | 'participant-low-accuracy'
  | 'search-area'
  | 'reference-point'
  | 'track-used'
  | 'track-low-accuracy'
  | 'track-excluded-accuracy'
  | 'track-excluded-jump'
  | 'track-outside-window'
  | 'track-segment-coverage'
  | 'track-segment-gap'
  | 'track-segment-over-foot-speed';

export interface LegendEntry {
  layerId: LayerId;
  /** Whether the layer is shown until the user changes it. */
  defaultVisible: boolean;
  symbols: readonly LegendSymbol[];
}

/** One entry per layer, bottom layer first (FR-702 AC 2). The model lives here, the component in `panels` (conventions §2.2). */
export const LEGEND: readonly LegendEntry[] = [
  { layerId: 'search-area', defaultVisible: true, symbols: ['search-area'] },
  {
    layerId: 'raw-tracks',
    defaultVisible: false,
    symbols: [
      'track-used',
      'track-low-accuracy',
      'track-excluded-accuracy',
      'track-excluded-jump',
      'track-outside-window',
      'track-segment-coverage',
      'track-segment-gap',
      'track-segment-over-foot-speed',
    ],
  },
  { layerId: 'reference-points', defaultVisible: true, symbols: ['reference-point'] },
  {
    layerId: 'participants',
    defaultVisible: true,
    symbols: [
      'participant-ok',
      'participant-no-comms',
      'participant-lost-contact',
      'participant-simulated',
      'participant-low-accuracy',
    ],
  },
];
