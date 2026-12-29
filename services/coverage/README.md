# coverage

Swept-area coverage of an incident (architecture §6.3, ADR-0018). **Sprint 3:** S3-04 (the pure engine), S3-05 (aggregates, statistics, gaps), S3-03 (service skeleton, read models, track intake), S3-06 (processing cycle, events, snapshot), S3-07 (raw-track endpoint).

## Structure (S3-03)

| Project                            | Role                                                                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `Sar.Coverage.Engine`              | Pure geometry (S3-04, S3-05): no I/O, no `Sar.*` reference, only NetTopologySuite                                               |
| `Sar.Coverage.Infrastructure`      | EF Core database, read-model projector, track intake, the two bus consumers, migrations (references the engine, never the API) |
| `Sar.Coverage.Api`                 | Composition root: `Program.cs`, health endpoints, `--migrate` run mode                                                          |
| `Sar.Coverage.Architecture.Tests`  | Fails if the engine references infrastructure, I/O, or another project, or if a service project references another service     |
| `Sar.Coverage.Api.Tests`           | Integration tests against PostgreSQL and NATS                                                                                    |

## Data flow

- **Read models** from `OPERATIONS` (`sar.operations.incident-updated.v1`, `participation-upserted.v1`): `incidents` (projection origin fixed at first sight and never updated, latest reference point, search area shape, coverage settings history, disconnect time, version), `participations` (owner, state, collection windows, team, task, version). The event with the highest `version` per aggregate wins; the event id is recorded in the same transaction (idempotent by id). An event without `coverageSettingsHistory` reads as the NFR-402 initial values from `openedAt`.
- **Track working copy** from `TELEMETRY` (`sar.telemetry.reports-accepted.v1`): `track_points`, unique by `(source_id, seq)`. In one transaction the handler records the event id, inserts the new points, and marks the dirty buckets in `dirty_buckets` (ADR-0018 rules 2, 8, 13), then the event is acknowledged. The dirty range of the new points runs from the second kept point before to the second kept point after (the engine's `DirtyRange`, from an analysis of the stored track around the new points). A change of a participation's collection windows marks the buckets of the changed period; a settings change marks nothing. The streams are not ordered: a report that arrives before its read models is stored and every bucket of the stored track is marked, nothing waits.
- **Origin on replay (OQ-024):** the projection origin is the reference point of the first incident event this database receives (ADR-0018 rule 1); a replacement database that replays the streams takes it from the first retained event.
- **Rebuildable:** each consumer is durable and its name contains the identity of this database (`instance` table). After a restart it resumes after its last acknowledged event; a new empty database replays the retained streams.
- **NATS down (NFR-803):** the service starts and serves; the consumers and the stream bootstrap retry. Readiness (`/health/ready`) checks the database only.
- **PostGIS:** the database runs on the PostGIS-enabled PostgreSQL of the Compose environment, but S3-03 stores plain coordinates; the extension is enabled by the migration that adds geometry columns (a later task; S3-06 stores GeoJSON and WKB).

## S3-06: processing cycle, events, and snapshot

- **Cycle (`CycleWorker`, `CoverageCycle`):** every `CycleIntervalSec` the worker runs one cycle for each incident with dirty buckets, gaps waiting to be published, or a changed search area. A cycle analyzes the stored track around the dirty buckets (`TrackSlice`), rebuilds only those buckets (`CoverageItems.Build`), compares them with the stored items (an unchanged item is not republished, an emptied item goes to `removedItemIds`), updates the in-memory aggregates (`CoverageAggregate`), and in **one transaction** stores the items, the statistics and the gaps, writes the outbox events, takes the coverage-stream sequence (`coverage_seq`, contiguous across restarts), and clears the processed marks. A mark has a generation: a mark set while the cycle runs survives (the cycle deletes only the generation it read). A failed cycle drops the in-memory aggregates of the incident; the next cycle rebuilds them from `items`, which is also how they are rebuilt when the service starts.
- **Events (ICD-003 §3.6 to §3.8):** `sar.coverage.updated.v1` with at most `MaxItemsPerEvent` items each (each event has its own sequence and the current statistics; `removedItemIds` travel with the first), `sar.coverage.gaps-updated.v1` when the uncovered part changed, at most every `GapsIntervalSec`. A search-area change recomputes the statistics (an event with no items) and the gaps. The events go through the outbox (ADR-0003): the cycle runs while NATS is down (NFR-803) and the events are published when it is back.
- **Snapshot:** `GET /v1/c2/incidents/{id}/coverage-snapshot` (`c2.view`). The sequence and the state are read in one repeatable-read transaction, so `asOfSeq` is the highest sequence committed before the read. An incident without coverage has `asOfSeq` 0, no items, zero statistics, and no `gaps`; an unknown incident is `404 incident.not-found`. Item and aggregate rows are always filtered by incident (FR-215 AC 1).
- **Storage:** `items` (the transport geometry as jsonb, the unsimplified local-plane geometry as WKB), `aggregates` (statistics, gaps, throttling state), `coverage_seq`, and the outbox.
- **Metric (NFR-105):** the histogram `sar.coverage.report_to_event_seconds` (meter `Sar.Coverage`) records, for each processed mark, the time from the server receive time of the oldest report that marked it to the commit of the event; `sar.coverage.cycle_seconds` records the cycle duration.

## S3-07: raw tracks (`TracksService`)

`GET /v1/c2/incidents/{id}/tracks?participationId=...&fromTime=...` (`c2.view`, ICD-002 §4.2, `coverage.v1.yaml`). Every received report is returned with the status the engine gives it (`used`, `low-accuracy`, `excluded-accuracy`, `excluded-jump`, `outside-window`) and, on kept points, the status of the segment from the previous kept point (`coverage`, `gap`, `over-foot-speed`), so the operator sees why a point or segment produced no coverage (FR-603 AC 3, FR-604 AC 2, FR-611). The statuses are computed from the stored track on each request (the same `TrackAnalyzer` as the coverage cycle), so they always reflect all received reports; with `fromTime` the period is analyzed with its neighborhood, so the first returned point still knows its previous kept point.

- `participationId` is repeatable; other incidents' participations are ignored; participations without points are omitted. A malformed id or time is `400 request.schema-invalid`; an unknown incident is `404 incident.not-found`.
- `nextFromTime` is the device time of the second-to-last kept point of the participation that needs the earliest restart (a participation with fewer than two kept points: its first point). Points from there on can still change status when new reports arrive (the jump rule looks at the next point, the segment rules at the next kept point), so the next incremental refresh re-covers them. With no points it is `fromTime`, or now. Reports that arrive late for an older period are not returned by an incremental refresh: the C2 does a full load every 60 s (ICD-002 §4.2).
- A participation whose last report was received more than 5 minutes ago does not hold `nextFromTime` back (`CursorStaleAfter`): one quiet participant would otherwise pin the cursor and turn every refresh into a full load; its tail is corrected by the full load every 60 s. `fromTime` is one RFC 3339 date-time with an offset (`Z` or `+02:00`, any fractional precision); in a URL a `+` must be sent as `%2B`. Changes of the collection windows or of the settings change statuses retroactively and are shown by the next full load.
- Not limited yet: a full load returns every point of the incident (2 hours of 50 searchers is a large response); the C2 loads it only while the raw-track toggle is on. Incident visibility (FR-119) arrives with the identity work (OQ-020 (d)).

## S15-02: own coverage for field devices

`GET /v1/field/participations/{participationId}/coverage` (`incidents.join`, ICD-002 §4.3, FR-613): the items of one participation, for the user who owns it; `404` for anyone else, `422` after a disconnect or the end of the participation. The owner and the disconnect time come from the events, so rows stored before the migration `FieldOwnCoverage` have neither until their next event: such a participation answers `404`, and an incident disconnected before the upgrade is not refused until an `incident-updated` arrives. Upgrade with no open disconnected incident.

## S6-06: tasks, attribution, and per-task statistics (ADR-0024 rule 17)

- **Read models:** `tasks` (current area if a Polygon, sweep-width history with the event time) from `sar.operations.task-upserted.v1`; `participations.attribution_history` (team and task with the event time). A task event marks no bucket and sets `needs_refresh`; an attribution change marks the buckets from its event time to the latest stored point.
- **Sweep width:** a segment uses the sweep width of the task its participation was working on at the segment start (`deviceTime`), else the incident setting (FR-601 AC 1, FR-612). Items are split by the attribution of the segment start (item ids gain team and task only when present), so a later move changes no recorded item (FR-313 AC 2).
- **Statistics:** `CoverageStats.tasks` holds `{ taskId, coveredPct, lowAccuracySharePct }` for every task with area geometry, computed from all coverage inside the current task area (overlap once, FR-608); a re-tasked area changes the denominator only (FR-410 AC 2). Stored in `aggregates.task_stats`; present in the snapshot and in every `coverage.updated.v1`.

## Authentication (S4-09)

Requests carry a bearer access token of the Keycloak realm `sar` (`Sar:Authorization:Bearer:Authority` is the realm issuer URL; see `libs/authorization/README.md`). The service keeps the identity read model of ICD-005 section 3 in its own database (`Sar:Coverage:Database`, table `identity_users`, created by the migration `IdentityReadModel`) and consumes the `IDENTITY` stream with the durable consumer `coverage-identity` (`Sar:Authorization:IdentityConsumer:Durable` overrides the name). A role change or a block published by `identity` decides the user's next request, without a new token (NFR-104); a user the read model does not know has no capabilities. The development handler stays available in `Development` and tests only. Every endpoint of `contracts/openapi/coverage.v1.yaml` is covered by the table-driven `BearerTests` (no token, malformed, expired, foreign issuer, unknown user, blocked user).

## Configuration

| Key (environment variable `Sar__...`) | Required | Default | Description |
| --- | --- | --- | --- |
| `Sar:Coverage:Database:ConnectionString` | Yes | | PostgreSQL connection string of the `coverage` database |
| `Sar:Coverage:Database:MigrateOnStartup` | No | `false` | Apply migrations at startup (development, tests). Deployments run `--migrate` |
| `Sar:Coverage:BucketSeconds` | No | `300` | Length of a coverage time bucket (ADR-0018 rule 6) |
| `Sar:Coverage:ConsumerRetryDelaySec` | No | `3` | Delay before an event that failed (database unavailable) is redelivered |
| `Sar:Coverage:CycleIntervalSec` | No | `1` | Interval of the processing cycle: at most one cycle per incident per interval (ADR-0018 rule 13) |
| `Sar:Coverage:GapsIntervalSec` | No | `5` | Minimum time between two `gaps-updated` events of an incident (ADR-0018 rule 14) |
| `Sar:Coverage:MaxItemsPerEvent` | No | `500` | Items per `coverage.updated` event; a larger change is split (ADR-0018 rule 14) |
| `Sar:Messaging:Url` | Yes | | NATS URL (`libs/messaging`) |

## Migrations and tests

```bash
dotnet ef migrations add <Name> --project src/Sar.Coverage.Infrastructure --context CoverageDbContext --output-dir Migrations
dotnet run --project src/Sar.Coverage.Api -- --migrate     # apply, then exit
dotnet test services/coverage/Sar.Coverage.sln              # integration tests: Testcontainers, or SAR_TEST_POSTGRES and SAR_TEST_NATS_URL
```

## S3-04: coverage engine (`src/Sar.Coverage.Engine`)

Pure geometry, no I/O, no `Sar.*` references; the only dependency is NetTopologySuite (BSD-3-Clause). ADR-0018 rules 1–9:

| Rule | Type                                                                                      | Behavior                                                                                                                                                                                                                       |
| ---- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | `IProjection`, `AeqdProjection`                                                           | Azimuthal Equidistant projection centered on the incident's projection origin. Spherical formulas with the Gaussian mean radius at the origin latitude: exact area scale at the origin, length error below about 0.4% over a few km |
| 2, 3 | `TrackAnalyzer`                                                                           | Point statuses `used`, `low-accuracy`, `excluded-accuracy`, `excluded-jump`, `outside-window`; the jump rule uses the previous kept point and the next candidate                                                                |
| 4    | `TrackAnalyzer`                                                                           | Segments between kept points: `coverage`, `gap` (time or distance), `over-foot-speed`; a segment is low-accuracy if either end is; a segment whose ends lie in different collection windows is a `gap` (ADR-0020 rule 2) |
| 5    | `CoverageSettingsHistory`                                                                 | Parameters in effect at the segment's start `deviceTime`                                                                                                                                                                       |
| 6, 7 | `CoverageItems`, `ItemIds`                                                                | One item per `(participation, bucket, quality)`: union of the buffered coverable runs (round caps, 8 quadrant segments); a kept point gives a disc of radius W/2 only when each neighbor segment is absent or `gap`, never next to an `over-foot-speed` segment (ADR-0020 rule 1); id = UUIDv5                       |
| 8    | `DirtyRange`                                                                              | Buckets from the second kept point before a new point to the second kept point after it; a window change marks the overlapping buckets                                                                                         |
| 9    | all of the above are pure functions of the point set, the settings history, and the windows | Arrival order never changes the result; shuffled-arrival and incremental-recompute property tests                                                                                                                              |

Choices not spelled out in the ADR (recorded in OQ-023): a segment belongs to the bucket of its start time; without a previous kept point a point is never an impossible jump; two reports at the same time and place have speed 0, at the same time and another place an infinite speed; the gap rule is checked before the speed rule. Geometry is returned in the local plane; `CoverageItems.ToWgs84` converts to `[lon, lat]`. Rounding to 7 decimals and simplification for transport (rule 15) are in `TransportGeometry` (S3-05).

## S3-05: aggregates, statistics, and gaps (`CoverageAggregate`, `SearchArea`, `TransportGeometry`)

Still pure (no I/O). ADR-0018 rules 10 to 12 and 15:

- `CoverageAggregate` keeps `U_all` and `U_normal` incrementally: after `Apply(upserted, removedItemIds)` the unions are `(U - R) + union(items inside R)`, with `R` the envelope of the old and new geometries of the changed items plus 1 m. `Recompute` rebuilds from scratch (restart, tests).
- `Statistics()`: `coveredPct = area(U_all in S) / exact area of S`, `lowAccuracySharePct = area((U_all - U_normal) in S) / area(U_all in S)` (0 when nothing is covered). `CoverageStatistics.IsEstimate` is a constant `true` (FR-610).
- `Gaps()`: `S - U_all`, simplified with a 1 m tolerance (0 gives the exact geometry); empty when the search area is fully covered.
- `SearchArea.Circle`: exact area pi r^2 as denominator, 256-vertex polygon for clipping.
- Notes: the search-area polygon is inscribed (256 vertices), so fully covered coverage reports about 99.985 %, never exactly 100 (ADR-0018 rule 11), while `Gaps()` is empty. `Gaps()` and item geometry are simplified in the plane only; the caller uses `TransportGeometry.ToTransport` for the WGS 84 wire form. `All`, `Normal`, and `Items` expose live state: do not mutate. The incremental update clips the union to the changed region, but the cost is not strictly bounded by it; NFR-105 is measured in S3-06 and S3-18.
- `TransportGeometry`: topology-preserving simplification at 0.25 m in the plane (Hausdorff distance within the tolerance), then WGS 84 `[lon, lat]` rounded to 7 decimals.

```bash
dotnet test services/coverage/Sar.Coverage.sln
```
