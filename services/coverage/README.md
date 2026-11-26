# coverage

Swept-area coverage of an incident (architecture §6.3, ADR-0018). **Sprint 3:** S3-04 (this pure engine), S3-05 (aggregates, statistics, gaps), S3-03 (service skeleton, read models, intake), S3-06 (processing cycle, events, snapshot), S3-07 (raw-track endpoint).

## S3-04: coverage engine (`src/Sar.Coverage.Engine`)

Pure geometry, no I/O, no `Sar.*` references; the only dependency is NetTopologySuite (BSD-3-Clause). ADR-0018 rules 1–9:

| Rule | Type                                                                                      | Behavior                                                                                                                                                                                                                       |
| ---- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | `IProjection`, `AeqdProjection`                                                           | Azimuthal Equidistant projection centered on the incident's projection origin. Spherical formulas with the Gaussian mean radius at the origin latitude: exact area scale at the origin, length error below about 0.4% over a few km |
| 2, 3 | `TrackAnalyzer`                                                                           | Point statuses `used`, `low-accuracy`, `excluded-accuracy`, `excluded-jump`, `outside-window`; the jump rule uses the previous kept point and the next candidate                                                                |
| 4    | `TrackAnalyzer`                                                                           | Segments between kept points: `coverage`, `gap` (time or distance), `over-foot-speed`; a segment is low-accuracy if either end is                                                                                             |
| 5    | `CoverageSettingsHistory`                                                                 | Parameters in effect at the segment's start `deviceTime`                                                                                                                                                                       |
| 6, 7 | `CoverageItems`, `ItemIds`                                                                | One item per `(participation, bucket, quality)`: union of the buffered coverable runs (round caps, 8 quadrant segments); a kept point without a coverable segment gives a disc of radius W/2; id = UUIDv5                       |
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
