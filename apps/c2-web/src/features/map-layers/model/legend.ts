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
  | 'coverage-normal'
  | 'coverage-low-accuracy'
  | 'coverage-gaps'
  | 'track-used'
  | 'track-low-accuracy'
  | 'track-excluded-accuracy'
  | 'track-excluded-jump'
  | 'track-outside-window'
  | 'track-segment-coverage'
  | 'track-segment-gap'
  | 'track-segment-over-foot-speed'
  | 'task-created'
  | 'task-active'
  | 'task-reported'
  | 'task-closed'
  | 'tail';

export interface LegendEntry {
  layerId: LayerId;
  /** Whether the layer is shown until the user changes it. */
  defaultVisible: boolean;
  symbols: readonly LegendSymbol[];
  /** Coverage and gaps are estimates, never proof of what was searched: the legend says so next to the toggle (FR-610 AC 1). */
  isEstimate: boolean;
}

/** One entry per layer, bottom layer first (FR-702 AC 2). The model lives here, the component in `panels` (conventions §2.2). */
export const LEGEND: readonly LegendEntry[] = [
  { layerId: 'search-area', defaultVisible: true, symbols: ['search-area'], isEstimate: false },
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
    isEstimate: false,
  },
  // The uncovered part is for looking at on demand (demo step 3): off until it is switched on.
  { layerId: 'coverage-gaps', defaultVisible: false, symbols: ['coverage-gaps'], isEstimate: true },
  {
    layerId: 'coverage',
    defaultVisible: true,
    symbols: ['coverage-normal', 'coverage-low-accuracy'],
    isEstimate: true,
  },
  {
    layerId: 'tasks',
    defaultVisible: true,
    symbols: ['task-created', 'task-active', 'task-reported', 'task-closed'],
    isEstimate: false,
  },
  { layerId: 'tails', defaultVisible: true, symbols: ['tail'], isEstimate: false },
  {
    layerId: 'reference-points',
    defaultVisible: true,
    symbols: ['reference-point'],
    isEstimate: false,
  },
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
    isEstimate: false,
  },
];
