# field-tracks

Converts the "copy JSON report" output of the searcher spike page (`spikes/searcher-web-prototype`, `coverageLab` sessions) into replay track files for the field web app (S8-15, S9-03).

```bash
node tools/field-tracks/convert.mjs <report.json> [--out-dir apps/field-web/fixtures/tracks] [--source <name>]
```

One `<session-name>.json` file is written per `coverageLab` session that has `rawFixesSampled`. Fixes are sorted by time, time is rebased to start at `0`, and fixes with the same timestamp collapse to the one with the best (lowest) `accuracyM`, as the spike does.

## Replay format (version 1)

`{ "formatVersion": 1, "name": string, "source": string, "fixes": [ { "t": ms from start, "lat", "lon", "accuracyM", "speedMps"?, "headingDeg"?, "altitudeM"? } ] }`, fixes ascending by `t`. The JSON Schema is [track.schema.json](track.schema.json).

## Sample tracks

`apps/field-web/fixtures/tracks/` holds three synthetic tracks (no personal data): `straight-walk`, `lane-sweep`, and `signal-loss-60s` (a 60 s gap between two fixes). Real recordings must be anonymized before they are committed.

## Tests

The folder is the npm workspace `@sar/field-tracks`, so `npm test` at the root (and CI) runs them.

```bash
npm test -w @sar/field-tracks
```
