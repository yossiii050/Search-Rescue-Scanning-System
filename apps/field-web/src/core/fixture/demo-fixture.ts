import fieldDemo from '../../../fixtures/field-demo.json';
import fieldTeamLeader from '../../../fixtures/field-team-leader.json';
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

/**
 * The Team Leader fixture (`fixtures/field-team-leader.json`, S9-12): the user joins and leads Team 3 with its task
 * (`assign-team-as-leader`, 2 s after the join), then receives three alert copies: an open unacknowledged SOS
 * (`team-alert-sos-open`, 3 s), an open critical finding C2 acknowledged (`team-alert-finding-acknowledged`, 3.5 s),
 * and a resolved battery warning (`team-alert-battery-resolved`, 4 s). Manual events change the SOS
 * (`team-alert-sos-acknowledged`, `team-alert-sos-resolved`) and add `team-alert-lost-contact` (no position) and
 * `team-alert-unknown-type` (generic label). Pass it as `createLoopbackCore({ fixture: teamLeaderFixture() })`.
 */
let teamLeader: FieldFixture | undefined;
export function teamLeaderFixture(): FieldFixture {
  teamLeader ??= parseFieldFixture(fieldTeamLeader);
  return teamLeader;
}

/** The recorded tracks of `fixtures/tracks/` (format of `tools/field-tracks/track.schema.json`, owned by Codex). */
export const replayTracks: Readonly<Record<string, ReplayTrack>> = {
  'lane-sweep': laneSweep as ReplayTrack,
  'signal-loss-60s': signalLoss as ReplayTrack,
  'straight-walk': straightWalk as ReplayTrack,
};
