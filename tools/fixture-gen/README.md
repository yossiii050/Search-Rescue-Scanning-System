# @sar/fixture-gen

Deterministic command-line generator of contract-valid Sprint 1 mock fixtures (`MockFixture`, ICD-002 section 6) for the C2 `MockFeed` (S1-05).

## Usage

Build the workspace once (or run `npm run build` from the repository root), then invoke `sar-fixture-gen`:

```bash
npm run build -w @sar/fixture-gen

# Write a default demo fixture (40 participants, 30 min, Negev) to a file
npx sar-fixture-gen --out /tmp/negev-demo.fixture.json

# Validate the generated fixture against the ICD-002 contracts
node packages/contracts/dist/cli.js /tmp/negev-demo.fixture.json

# Customize scenario parameters (or pipe to stdout by omitting --out)
npx sar-fixture-gen \
  --count 50 \
  --duration-min 60 \
  --seed sprint1-demo \
  --center 31.01,34.95 \
  --radius-m 750 \
  --start-time 2026-11-25T08:00:00.000Z \
  --out /tmp/negev-50.fixture.json
```

## Command-line options

All options have defaults; both `--option value` and `--option=value` forms are accepted. Invalid values print an error to stderr and exit with code `2`.

| Option               | Default                    | Allowed values                                      | Description                                                                          |
| -------------------- | -------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `--count <n>`        | `40`                       | Integer `30..50`                                    | Number of simulated participants (`Sim-01`..`Sim-NN`).                               |
| `--duration-min <n>` | `30`                       | Integer `30..60`                                    | Simulation duration in minutes.                                                      |
| `--seed <string>`    | `42`                       | Non-empty string                                    | Seed for deterministic PRNG and UUID generation.                                     |
| `--center <lat,lon>` | `31.01,34.95`              | WGS 84 `lat` in `[-90, 90]`, `lon` in `[-180, 180]` | Primary reference point and search-area circle center (default: Negev open terrain). |
| `--radius-m <n>`     | `500`                      | Finite number `10..50000`                           | Search-area circle radius in meters.                                                 |
| `--start-time <iso>` | `2026-11-25T08:00:00.000Z` | Strict UTC RFC 3339 (`YYYY-MM-DDTHH:mm:ss.sssZ`)    | Fixed playback start time (`offsetMs = 0`).                                          |
| `--with-coverage`    | off                        | Flag                                                | Add a mock coverage stream (see below); also allows `--duration-min` up to `120`.    |
| `--long-run`         | off                        | Flag                                                | Implies `--with-coverage`; duration defaults to `120` min (2 hours) unless given.    |
| `--out <file>`       | stdout                     | Non-empty path                                      | Output file path (parent directories are created if needed).                         |
| `-h, --help`         | —                          | —                                                   | Print usage and exit `0`.                                                            |

## What the fixture contains

- **Incident (`snapshots.operations.incident`):** one Exercise incident (`mode: "exercise"`, `state: "open"`), `primaryReferencePoint` at `--center`, `searchAreaShape: { type: "circle", radiusM }`, and `searchArea` as a counter-clockwise 64-vertex GeoJSON `Polygon` (65 positions including closing vertex) centered on `primaryReferencePoint` (ICD-002 section 5.5).
- **Participants (`snapshots.operations.participants`):** `count` simulated participants (`isSimulated: true`, `state: "scanning"`, `trustLevel: "trained"`, `displayName: "Sim-01"` .. `Sim-NN`), per FR-513 and ADR-0011.
- **Telemetry snapshot (`snapshots.telemetry`):** one `TelemetrySnapshotItem` per participant at time 0 (`asOfSeq: 1`). One participant (`Sim-NN`) omits `position` and `lastDataReceivedAt` (ICD-002 section 4.1); its first position arrives later via a live `participant.positions.v1` message.
- **Live telemetry (`messages`):**
  - `participant.positions.v1` batched at most once per 500 ms gateway window (ICD-002 section 5.1) from a 5-second sampling interval per participant, using `sourceType: "simulator"`.
  - Correlated random walk strictly inside the search-area circle at walking speed (`0.8..1.6` m/s) with heading and speed derived from actual movement.
  - Realistic horizontal accuracy (`5..12` m typical, occasional `20.5..42` m spikes staying below the 50 m rejection ceiling) with `lowAccuracy: horizontalAccuracyM > 20` (FR-512, NFR-402), slowly decreasing `batteryPct`, and `receivedAt` strictly after `deviceTime`.
  - One participant (`Sim-02`) stops sending early in the run and transitions via `participant.comm-status.v1` to `no-comms` at `T1 = 3 x upload interval` (15 s) and `lost-contact` at `T2 = 10 min` (600 s) after its `lastDataReceivedAt` (FR-511, NFR-402).
  - Contiguous per-stream `seq` starting at `asOfSeq + 1`, non-decreasing `offsetMs`, and strict UTC `Time` formatting on every timestamp.
- **Coverage (only with `--with-coverage` or `--long-run`, S3-12):**
  - `snapshots.coverage`: a `CoverageSnapshot` with the initial swept items, stats, and gaps at time 0.
  - `coverage.updated.v1` every 15 s: per participant, per 5-minute time bucket and per quality (`normal` / `low-accuracy`), the track so far buffered by half of a fixed 20 m sweep width into a GeoJSON `Polygon` ribbon.
  - `coverage.gaps.v1` every 30 s.
  - Derived from the same generated tracks, with a separate seeded PRNG (`<seed>:coverage`), so the telemetry part of the fixture is unchanged.
  - This is **mock quality**: a simple buffer, no union, no probability of detection, not the ADR-0018 coverage engine.
- **Without the coverage flags** the output is byte-identical to the output before S3-12 (covered by a test).

## Alerts scenario (Sprint 7)

`--scenario alerts` writes the recorded alerts feed (S7-02); see [samples/alerts.README.md](samples/alerts.README.md) for the demo step each message covers. Only `--seed` and `--start-time` apply.

## How determinism works (NFR-1105, ADR-0011)

The same seed and options always produce a byte-identical JSON file across runs and platforms:

- **No wall clock or nondeterministic randomness:** never calls `Math.random`, `Date.now`, `new Date()` without arguments, `crypto.randomUUID`, or locale-dependent comparisons (`localeCompare`).
- **Seeded PRNG:** `cyrb128` string hashing folded into `mulberry32` drives all random draws and RFC 4122 v4 UUID generation (`src/prng.ts`).
- **Fixed rounding and ordering:** coordinates are rounded to 6 decimals, speed to 2 decimals, accuracy/heading/battery to 1 decimal (with `-0` normalized to `0`); batch items and object keys are emitted in deterministic order.

## Committed sample

`samples/negev-small.fixture.json` is a small 4-participant, 2-minute fixture generated via the programmatic API (`generateFixture(..., { enforceDemoRange: false })`) for quick inspection and tests. Full 30–50 participant, 30–60 minute demo fixtures should be generated locally rather than committed.

## Known limits

- **Coverage is opt-in and mock only:** without `--with-coverage` there is no `snapshots.coverage` and no coverage messages. With it, polygons are simple per-track buffers (overlapping, unmerged); real coverage comes from the `coverage` service (ADR-0018).
- **No altitude:** `altitudeM` and `altitudeReference` are omitted because the generator has no terrain DEM.
- **Operations stream is snapshot-only:** no `participant.upserted.v1`, `incident.updated.v1`, or `control` (`stream.resync-required.v1`) live messages are generated.
- **Single movement model:** random walk only (lane-sweep patterns are a separate future requirement, FR-514).
- **Single communication-loss scenario:** exactly one participant goes silent (`no-comms` then `lost-contact`); `probably-battery-depleted` and `sourceFlags` (`clock-skew`, `mock-location`) are not simulated.
