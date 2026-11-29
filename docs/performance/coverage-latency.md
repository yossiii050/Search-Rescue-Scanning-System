# Coverage Update Latency and Snapshot Growth (S3-18, NFR-105, ADR-0018)

| Field        | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Task         | S3-18 (#105)                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Requirements | NFR-105 (reflect a received report in displayed coverage and coverage % within 5 s, p95, at MVP capacity of 50 searchers); NFR-203 (24-hour incident duration); ADR-0018 DD-3b revisit trigger (`> 5 MB` compressed snapshot or `> 20,000` items)                                                                                                                                                                                                                                 |
| Status       | **Measured — two open questions recorded.** (1) **NFR-105 FAILS** at 50 searchers on the 2-vCPU Compose host (`p95 = 46,288 ms > 5,000 ms`, dominated by `coverage` cycle time of ~18 s; recorded as **OQ-028**). (2) **2-hour growth is below the ADR-0018 trigger** (`1,200` items, `0.48 MB` gzip at default `bucketSeconds = 300`), **but the 24-hour extrapolation exceeds the 5 MB compressed trigger** (`14,400` items, `5.75 MB` gzip; recorded as **OQ-029** for DD-3b). |

## 1. NFR-105: Coverage Update Latency

### 1.1 What is measured

The end-to-end server-receive to C2-display latency along the Sprint 3 coverage pipeline (architecture §8.5, sprint-03 §1):

```text
simulator -> telemetry (POST /v1/telemetry/batches, stamps receivedAt, commits report + outbox)
          -> outbox relay -> NATS JetStream (sar.telemetry.reports-accepted.v1)
          -> coverage (track intake + dirty-bucket mark -> 1 s processing cycle -> NTS compute + outbox)
          -> NATS JetStream (sar.coverage.updated.v1)
          -> realtime-gateway (forwards coverage.updated.v1 unbatched)
          -> edge-gateway (WebSocket /hubs/c2)
          -> C2 HubFeed -> incident-state store -> CoverageSummary + CoverageLayer (requestAnimationFrame)
```

For every report observed on `participant.positions.v1` (carrying `participationId`, `deviceTime`, and `telemetry`'s server receive timestamp `receivedAt`), the script [`apps/c2-web/scripts/measure-coverage-latency.ts`](../../apps/c2-web/scripts/measure-coverage-latency.ts) matches it to the first `coverage.updated.v1` message whose upserted item for that `participationId` has `toTime >= deviceTime` (and carries updated `stats.searchArea.coveredPct`), then measures:

$$\text{latency} = t_{\text{display, server}} - \text{receivedAt}$$

where $t_{\text{display, server}} = t_{\text{rAF, client}} + \Delta_{\text{clock}}$ uses the ICD-002 §2.1 server-clock offset (`subscribeIncident` midpoint, refined forward by `message.time`), matching the methodology of [c2-latency.md](c2-latency.md). Each sample is split into three stages:

1. **Receive → Coverage event** (`message.time - receivedAt`): `telemetry` commit and outbox relay, NATS JetStream delivery, `coverage` intake and processing cycle (NTS geometry + aggregate update + commit + outbox), and `realtime-gateway` forwarding.
2. **Coverage event → WebSocket** ($t_{\text{ws, server}} - \text{message.time}$): SignalR serialization and WebSocket transport through `edge-gateway`.
3. **WebSocket → rAF display** ($t_{\text{display, server}} - t_{\text{ws, server}}$): `HubFeed` sequencing, Zustand store update, React `CoverageSummary` and deck.gl `CoverageLayer` scheduling, and waiting for `requestAnimationFrame`.

### 1.2 Environment

Measured on 2026-11-26 against the full Compose stack (`docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait`):

| Item                | Value                                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host                | Linux x86_64 container VM, 2 vCPU cores, 7.8 GiB RAM (all 10 Compose containers + headless Chrome share 2 vCPUs)                                                                                              |
| Runtime stack       | Docker 29.10.0, .NET 10 services (`operations`, `telemetry`, `coverage`, `realtime-gateway`, `simulator`, `edge-gateway`), PostgreSQL 17 + PostGIS 3.5, NATS 2.11 JetStream, nginx `c2-web`, Node.js v22.23.5 |
| Coverage config     | Compose default (`Sar__Coverage__BucketSeconds=60`, `CycleInterval=1s`, `GapsIntervalSec=5`)                                                                                                                  |
| Browser             | Headless Chrome 158 (`1920x1080`, `devicePixelRatio: 1`), ANGLE + SwiftShader (`--software-gl`)                                                                                                               |
| Load                | 50 simulated searchers (`node tools/demo/src/demo.mjs up --count 50 --seed 1 --sweep-width 20`), lane-sweep model, 1 s sampling, 5 s upload interval                                                          |
| Warmup and duration | 25 s warmup, followed by 180 s of measurement                                                                                                                                                                 |

### 1.3 Results

Raw JSON: [coverage-latency.json](coverage-latency.json) — 1,306 matched reports across 50 unique participants, 10 `coverage.updated.v1` messages, 10 `coverage.gaps.v1` messages, 0 resyncs, 0 page errors, server-clock offset `+106 ms`. Search-area coverage % rose live from `2.81%` to `22.91%`, and the C2 DOM `CoverageSummary` panel displayed `22.9% (estimate)` and `0.0% (estimate)`.

| Stage                             | p50 (ms)   | p95 (ms)   | p99 (ms)   | Max (ms)   | Mean (ms)    | Verdict                           |
| --------------------------------- | ---------- | ---------- | ---------- | ---------- | ------------ | --------------------------------- |
| **Total (`receivedAt` → C2 rAF)** | **28,282** | **46,288** | **49,773** | **51,437** | **29,499.1** | **FAIL ($p95 > 5000\text{ ms}$)** |
| 1. Receive → Coverage event       | 24,742     | 43,536     | 47,406     | 49,301     | 26,065.0     | Bottleneck (~18 s/cycle)          |
| 2. Coverage event → WebSocket     | 146        | 381        | 381        | 381        | 164.6        | Healthy                           |
| 3. WebSocket → rAF display        | 2,769      | 3,339      | 18,360     | 18,360     | 3,269.4      | Software WebGL on 2 vCPUs         |

### 1.4 Root-Cause Analysis

1. **Backend coverage cycle dominates (88% of total latency):** Only **10 `coverage.updated.v1` messages** were emitted in 180 seconds (~18 s per cycle instead of the 1 s target). Inspection of `services/coverage/src/Sar.Coverage.Engine/CoverageItems.cs` (`CoverageItems.Build`) shows that every 1-second segment is buffered individually (`line.Buffer(W / 2.0, QuadrantSegments)`) and passed to `UnaryUnionOp.Union` (60 to 300 heavily overlapping capsule polygons per bucket per searcher on every cycle), rather than chaining consecutive coverable segments of the same `(bucket, quality, sweepWidth)` into a single `LineString` ("coverable run", ADR-0018 rule 6) and buffering each run once. In addition, `CoverageCycle.RunAsync` recomputes all 50 dirty participations sequentially on one thread.
2. **Transport is healthy:** Stage 2 (`Coverage event → WebSocket`) is `p50 = 146 ms`, `p95 = 381 ms`.
3. **Browser stage under software WebGL:** Stage 3 (`p50 = 2,769 ms`, `p95 = 3,339 ms`) reflects SwiftShader CPU rendering competing with `sar-coverage-1` on the same 2 vCPUs. On the reference workstation with a hardware GPU ([c2-rendering.md](c2-rendering.md)), frame times are ~7 ms.
4. **Action:** Recorded as **OQ-028** in [`docs/open-questions.md`](../open-questions.md) so the engine optimization (run-level `LineString` buffering per ADR-0018 rule 6 and cycle concurrency) is scheduled and NFR-105 is re-measured.

### 1.5 S5-00 (#172): engine fix and re-measurement

Changes in `services/coverage` (OQ-028, ADR-0018 rule 6):

1. `CoverageItems.Build` chains consecutive coverable segments of the same bucket, quality, and sweep width into one run and buffers each run once as a single `LineString` (previously one capsule per segment, united with `UnaryUnionOp`).
2. `CoverageCycle` loads the data of the dirty participations sequentially, builds items and transport geometry of different participations in parallel (`Sar:Coverage:MaxCycleParallelism`, default 8, also capped by the processor count), and applies the results sequentially in participation-id order, so the output does not depend on scheduling.

Engine-level measurement (`CycleCostBenchmark`, 50 searchers, one 60 s bucket of 60 reports each, 4-core CI-class container, no database or bus):

| Construction                         | Time for 50 searchers |
| ------------------------------------ | --------------------- |
| Per-segment capsules (previous)      | 725 ms                |
| One buffer per run (new), sequential | 12 ms                 |
| One buffer per run (new), parallel   | 12 ms                 |

The geometry equals the union of the per-segment capsules within 0.1 % of the item area (`RunBufferingTests`), and parallel and sequential builds are identical (`EqualsExact`).

**Status of NFR-105 AC 1:** the full-stack p95 (report receipt to `coverage.updated.v1` and coverage % at 50 searchers on the reference Compose host) has **not been re-measured yet**. The Docker daemon is unavailable in the session that implemented S5-00. The measurement in section 3 must be re-run on the reference host and its table replaced before issue #172 is closed. The expected result follows from the engine cost above (the previous 18 s cycle was dominated by the capsule union).

## 2. Two-Hour Growth Check and 24-Hour Extrapolation (ADR-0018 DD-3b)

### 2.1 Method

To measure exact snapshot growth without altering `services/coverage`, a standalone .NET harness drove the real `Sar.Simulator.Core.LaneSweepMovementModel` (50 searchers, `radius = 600 m`, `sweepWidthM = 20 m`, `1 Hz` sampling, `seed = 1`) for **2 simulated hours** (`7,200 s` per searcher = **360,000 reports**) through the real `Sar.Coverage.Engine` (`TrackAnalyzer.Analyze`, `CoverageItems.Build`, `TransportGeometry.ToTransport` with 0.25 m simplification and 7 decimal places) and serialized `Sar.Contracts.CoverageSnapshot` with `ContractJson.Options`. Snapshot byte sizes were measured uncompressed, `gzip` (`CompressionLevel.Optimal`), and `brotli` (`CompressionLevel.Optimal`) at 30 min, 60 min, and 120 min, then linearly extrapolated 12× from 2 hours to **24 hours** (NFR-203).

Both bucket configurations were measured:

- **`bucketSeconds = 300`** (5-minute buckets): the ADR-0018 rule 6 production default.
- **`bucketSeconds = 60`** (1-minute buckets): the `deploy/compose/compose.yaml` demo override.

### 2.2 Results

Raw JSON: [coverage-growth.json](coverage-growth.json). ADR-0018 revisit trigger: **> 5 MB compressed (`5,242,880 B`)** or **> 20,000 items**.

| Config                               | Horizon                    | Reports       | Items      | Uncompressed | Gzip                   | Brotli                 | Bytes/item (gzip) | Trigger status                    |
| ------------------------------------ | -------------------------- | ------------- | ---------- | ------------ | ---------------------- | ---------------------- | ----------------- | --------------------------------- |
| **`bucketSeconds = 300` (default)**  | 30 min                     | 90,000        | 300        | 728.1 KB     | 136.5 KB               | 138.8 KB               | 465.8 B           | Below                             |
| `bucketSeconds = 300`                | 60 min                     | 180,000       | 600        | 1,400.9 KB   | 256.0 KB               | 261.4 KB               | 436.9 B           | Below                             |
| **`bucketSeconds = 300`**            | **2 hours (measured)**     | **360,000**   | **1,200**  | **2.66 MB**  | **0.48 MB (490.6 KB)** | **0.49 MB (505.0 KB)** | **418.7 B**       | **Below**                         |
| **`bucketSeconds = 300`**            | **24 hours (12× extrap.)** | **4,320,000** | **14,400** | **31.96 MB** | **5.75 MB**            | **5.92 MB**            | **418.7 B**       | **EXCEEDS 5 MB compressed**       |
| `bucketSeconds = 60` (demo override) | 30 min                     | 90,000        | 1,494      | 1.51 MB      | 262.3 KB               | 261.6 KB               | 179.8 B           | Below                             |
| `bucketSeconds = 60`                 | 60 min                     | 180,000       | 2,983      | 2.95 MB      | 507.2 KB               | 507.1 KB               | 174.1 B           | Below                             |
| `bucketSeconds = 60`                 | 2 hours (measured)         | 360,000       | 5,969      | 5.86 MB      | 0.97 MB (996.7 KB)     | 0.98 MB (1,004.5 KB)   | 171.0 B           | Below                             |
| `bucketSeconds = 60`                 | 24 hours (12× extrap.)     | 4,320,000     | **71,628** | 70.34 MB     | **11.68 MB**           | **11.77 MB**           | 171.0 B           | **EXCEEDS BOTH (> 20k & > 5 MB)** |

_Note on engine build time:_ Building the 1,200 items of the 2-hour run (`bucketSeconds = 300`, 360,000 reports) took `109.99 s` across both CPU cores (`TrackAnalyzer.Analyze` took only `1.29 s`), independently confirming the `CoverageItems.Build` bottleneck found in §1.4.

### 2.3 Findings for ADR-0018 DD-3b

1. **At 2 hours (default `bucketSeconds = 300`), the snapshot is comfortably below the trigger:** `1,200` items and `0.48 MB` gzip (`2.66 MB` uncompressed).
2. **At 24 hours (NFR-203), the ADR-0018 revisit trigger IS reached:** even with pure `normal` quality (1 item per participation per 5-minute bucket), linear extrapolation gives **`14,400` items** and **`5.75 MB` gzip** (`5.92 MB` brotli, `31.96 MB` uncompressed) — exceeding the **5 MB compressed** trigger. Furthermore, if searchers experience mixed `normal` and `low-accuracy` reports within the same 5-minute buckets, item count can double toward **`28,800` items** (also exceeding the `20,000` items trigger).
3. **`bucketSeconds = 60` must remain a short-demo override only:** at 24 hours it extrapolates to `71,628` items and `11.68 MB` gzip.
4. **Action:** Recorded as **OQ-029** in [`docs/open-questions.md`](../open-questions.md) to initiate DD-3b (compaction of finalized historical buckets and/or tiling for 24-hour incidents).

## 3. How to reproduce

```bash
docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait
npm ci
node tools/demo/src/demo.mjs up --count 50 --seed 1 --sweep-width 20
node apps/c2-web/scripts/measure-coverage-latency.ts --software-gl --duration-s 180 --warmup-s 25 --out docs/performance/coverage-latency.json
node tools/demo/src/demo.mjs coverage
node tools/demo/src/demo.mjs stop
```
