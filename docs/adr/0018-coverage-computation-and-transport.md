# ADR-0018: Coverage Computation and Transport

| Field   | Value |
| ------- | ----- |
| Status  | **Accepted** (option A selected by the Product Owner, 2026-11-26). Rules 4 and 6 amended by [ADR-0020](0020-coverage-discs-and-window-bridging.md) (2026-11-26). |
| Date    | 2026-11-26 |
| Decider | Yossi (Product Owner) |
| Related | DD-3 (architecture §14); ADR-0002, ADR-0003, ADR-0005, ADR-0006, ADR-0016; ICD-002 v0.3, ICD-003 v0.2, ICD-004 v0.2; FR-601–615, FR-506; NFR-105, NFR-202, NFR-203, NFR-402; ICD2-OP-2; AR-5 |

## Context

- Coverage is the core value of the system and is always an estimate (vision C-2, FR-610). It is computed by the `coverage` service from accepted reports (ICD-003 §3.1), in a per-incident local metric projection with NetTopologySuite (architecture §6.3, ADR-0006).
- Requirements that shape the algorithm: buffer by the sweep width in effect at the time (FR-601, FR-612); exclude outliers, over-foot-speed segments, and gaps, and keep them visible as flags (FR-603, FR-604, FR-606, FR-611); low-accuracy coverage counted but distinct (FR-605); delayed reports produce the same result as live ones (FR-607); overlap counted once (FR-608); search-area gaps (FR-614); reserved elevation attributes (FR-615).
- NFR-105: a received report is reflected in displayed coverage and coverage % within 5 s (p95) at MVP capacity (50 searchers, NFR-201).
- ICD-002 already defines the transport: items with `upserted` + `removedItemIds` and a `stats` object; the C2 keeps items by `itemId`.
- Solo developer, learning the geospatial domain (AR-4): the algorithm must be simple to reason about and testable without infrastructure.

## Options

| Option | Pros | Cons |
| ------ | ---- | ---- |
| A. Per-participation time-bucketed items computed in .NET (NTS); deterministic item ids; incremental per-incident union clipped to the changed region | Back-fill recomputes only affected buckets and maps directly onto `upserted`/`removedItemIds`; pure, unit-testable engine; bounded work per cycle; matches ICD-002 unchanged | More own code; per-incident state in memory; snapshot size grows with incident duration |
| B. Recompute in PostGIS (`ST_Buffer`, `ST_Union`) per batch | Little code; SQL does the geometry | Cost grows with incident length (risk for NFR-105 and AR-5); hard to produce minimal diffs; logic split between SQL and C# |
| C. Grid / H3 cells marked as covered | Cheap statistics; trivial union; small messages | Coarse approximation; FR-601 AC 3 (L × W within 1%) fails at practical cell sizes; contracts are polygon-based |

## Decision

**Option A.** Rules:

**Projection**
1. Each incident gets an Azimuthal Equidistant projection centered on its primary reference point at the time `coverage` first learns of the incident (`projectionOrigin`). The origin never changes for the life of the incident, even if the reference point is edited later. All geometry work happens in this projection; storage and transport use WGS 84.

**Points and filtering** (per participation, ordered by `deviceTime`, ties by `seq`)
2. `coverage` keeps its own working copy of every accepted report (the *track*), idempotent by `(sourceId, seq)`. Each point gets a status: `used`, `low-accuracy` (report `lowAccuracy = true`, as computed at ingestion, FR-605), `excluded-accuracy` (accuracy worse than the rejection threshold, FR-603), `excluded-jump` (FR-603), or `outside-window` (not inside a collection window that counts as coverage: Scanning only; safety tracking does not count, FR-601 AC 2, FR-515).
3. **Impossible jump.** Among points not excluded by accuracy or window, a point is `excluded-jump` when the speed implied from the previous kept point exceeds the maximum plausible speed **and** the speed implied to the next point (when one exists) also exceeds it. While no next point exists, only the first condition applies; the decision is revisited when the next point arrives (rule 8).
4. **Segments** join consecutive kept points. A segment produces no coverage and is flagged when its duration exceeds the gap time or its length exceeds the gap distance (`gap`, FR-606), or its speed exceeds the on-foot speed threshold (`over-foot-speed`, FR-604). A segment is `low-accuracy` if either end is.
5. **Parameters in effect.** Thresholds and sweep width are taken from the incident's coverage settings history (ICD-004 v0.2) entry in effect at the segment's start `deviceTime` (FR-612 AC 1). The task sweep width replaces the incident default once tasks exist (Sprint 6, FR-601 AC 1).

**Items**
6. Time is divided into fixed buckets per participation (`bucketSeconds`, default 300, service configuration). One coverage item exists per `(participation, bucket, quality)`: the union of the coverable runs of that bucket with that quality, each run buffered by half its sweep width with round caps (NTS quadrant segments 8). A kept point with no coverable segment on either side produces a disc of radius W/2. Type `area`, depth `thorough` (FR-602).
7. `itemId` is a UUIDv5 of `(participationId, bucketStart, quality)`. Recomputation therefore upserts the same id; an item that becomes empty is listed in `removedItemIds`.
8. **Dirty range.** A new point at time `t` marks dirty every bucket from the second kept point before `t` to the second kept point after `t` (its status and that of its neighbors may change, rules 3–4). A change of collection windows marks dirty every bucket overlapping the changed period. A settings change marks nothing (rule 5).
9. **Order independence.** The items of a participation are a pure function of its set of points, the settings history, and its windows. Arrival order never changes the final result (FR-607 AC 1). This is tested with shuffled-arrival property tests.

**Aggregates and statistics**
10. Per incident, `coverage` keeps two unions in memory (persisted for restart): `U_all` (all items) and `U_normal` (items of quality `normal`). After a cycle, with `R` = envelope of the old and new geometries of the changed items (expanded by 1 m): `U' = (U − R) ∪ union(items ∩ R)`. Work is bounded by the changed region, and removals and shrinking items are handled by the same rule.
11. `coveredPct = area(U_all ∩ S) / area(S) × 100`, where `S` is the exact search area (circle: πr² for the denominator, a 256-vertex polygon for the intersection). `lowAccuracySharePct = area((U_all − U_normal) ∩ S) / area(U_all ∩ S) × 100` (0 when nothing is covered). Overlap is counted once by construction (FR-608 AC 1). Per-task statistics are computed the same way once tasks exist; until then `tasks` is empty.
12. `gaps = S − U_all` (FR-614), simplified with a 1 m tolerance.

**Processing and transport**
13. **Durability.** The `reports-accepted` consumer stores track points and dirty-bucket marks in one transaction, then acknowledges. A per-incident worker runs a cycle at most once per second: it recomputes dirty buckets and aggregates and, in one transaction, stores items, aggregates, and outbox events, assigns the coverage-stream sequence, and clears the marks (ADR-0003). A crash at any point loses nothing.
14. One `sar.coverage.updated.v1` event per cycle per incident with changes (at most 500 items per event; larger changes are split into several events, each with its own sequence and the current stats). `sar.coverage.gaps-updated.v1` is published when the gaps geometry changed, at most once every 5 s per incident.
15. **Simplification for transport.** Item geometry is simplified with a topology-preserving simplifier at 0.25 m in the projection, then emitted with 7 decimal places. Statistics are computed on unsimplified geometry.
16. **Raw tracks** (FR-611) are served by `coverage` from its working copy, because only `coverage` knows the exclusion statuses (ICD-002 v0.3 §4.3).
17. One `coverage` instance per database (Sprint 3 assumption, as for `telemetry`). Per-incident state is rebuilt from the database at startup.

## Consequences

- New service `services/coverage` with a pure engine project (rules 1–12, no I/O) and an infrastructure project (consumers, worker, storage, endpoints).
- ICD-002 v0.3, ICD-003 v0.2, ICD-004 v0.2 (coverage settings and thresholds history), all additive.
- Growth (NFR-202, 24-hour runs, NFR-203): snapshot size grows with incident duration. **Revisit trigger:** a coverage snapshot larger than 5 MB compressed or more than 20 000 items in a load run. Then decide compaction of old buckets and/or tiling (DD-3b, a new ADR). ICD2-OP-2 is resolved for MVP capacity by rules 14–15.
- The coverage layer in the C2 must render overlapping items without visible stacking (items of one participation and of different participations overlap by design).
- Knowledge prerequisites: map projections (AEQD/UTM), NTS buffer/union/simplify, search-theory basics (sweep width, coverage versus POD).
