import fieldDemo from '../../../fixtures/field-demo.json';
import laneSweep from '../../../fixtures/tracks/lane-sweep.json';
import signalLoss from '../../../fixtures/tracks/signal-loss-60s.json';
import straightWalk from '../../../fixtures/tracks/straight-walk.json';
import type { ReplayTrack } from '../location/replay-location-provider';
import { type FieldFixture, parseFieldFixture } from './field-fixture';

/** The field fixture of the desk demo (`fixtures/field-demo.json`), checked once when first used. */
let demo: FieldFixture | undefined;
export function demoFixture(): FieldFixture {
  demo ??= parseFieldFixture(fieldDemo);
  return demo;
}

/** The recorded tracks of `fixtures/tracks/` (format of `tools/field-tracks/track.schema.json`, owned by Codex). */
export const replayTracks: Readonly<Record<string, ReplayTrack>> = {
  'lane-sweep': laneSweep as ReplayTrack,
  'signal-loss-60s': signalLoss as ReplayTrack,
  'straight-walk': straightWalk as ReplayTrack,
};
