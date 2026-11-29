# Sprint 3: Coverage

| Field   | Value                                                                                                                                                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Version | v1.1 (D1 decided by the Product Owner; D2–D9 delegated to the architect and recorded here, 2026-11-26; v1.1: dependency corrections from OQ-021 and OQ-022)                                                                          |
| Date    | 2026-11-26                                                                                                                                                                                                                           |
| Related | `docs/backlog/epics.md` §3 (E5), `docs/backlog/sprint-02.md`, `docs/open-questions.md`, ADR-0018 (new), ADR-0002, ADR-0003, ADR-0011, ADR-0015, ICD-001 v0.2, ICD-002 v0.3, ICD-003 v0.2, ICD-004 v0.2; FR-601–614, NFR-105, NFR-402 |

## 1. Sprint Goal

The C2 map shows **swept-area coverage**, not just positions: the tracks of the simulated searchers, widened by the sweep width, appear live as covered areas. The operator sees the search-area coverage %, the share of low-accuracy coverage, the part of the search area not yet covered, and each searcher's raw track with excluded reports and segments flagged. Reports delayed by a simulated outage fill in the missing coverage, with the same result as if they had arrived live. Every coverage display is marked as an estimate.

Path: `simulator` → `telemetry` → NATS → **`coverage`** (new service, ADR-0018) → NATS → `realtime-gateway` → C2 (coverage stream of ICD-002). Coverage settings (sweep width, NFR-402 coverage thresholds) are owned by `operations` and changeable through its API.

## 2. Planning Decisions

| #   | Decision                                     | Decision taken                                                                                                                                                                                                                                                                                                         | Why                                                                                                                            |
| --- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| D1  | **DD-3: coverage algorithm** (Product Owner) | ADR-0018, option A: per-participation time-bucketed items computed in .NET with NTS in a per-incident AEQD projection; deterministic item ids; incremental per-incident union clipped to the changed region; 1-second processing cycle; simplification for transport.                                                  | Back-fill maps onto `upserted`/`removedItemIds` unchanged; pure, testable engine; bounded work per cycle for NFR-105.          |
| D2  | **FR-612 scope**                             | API only in this sprint: `operations` accepts initial coverage settings when opening an incident and changes them through `PUT /v1/incidents/{id}/coverage-settings` (ICD-004 v0.2), with a settings history. The demo script calls it. The C2 settings screen comes with incident management (Sprint 5).              | The coverage behavior (FR-612 AC 1 and 2) is testable and demoable now; no UI is built twice.                                  |
| D3  | **NFR-402 coverage thresholds**              | Rejection accuracy, on-foot and maximum plausible speed, gap time and distance are per-incident coverage settings with the same history rule as the sweep width (apply to coverage recorded after the change). The low-accuracy threshold stays a telemetry setting; `coverage` uses each report's `lowAccuracy` flag. | One rule for every coverage parameter; the low-accuracy display stays consistent between the position marker and the coverage. |
| D4  | **FR-611 raw tracks**                        | Served by `coverage` (it owns the exclusion statuses), on demand: `GET /v1/c2/incidents/{id}/tracks` (ICD-002 v0.3 §4.2). The C2 loads on toggle, refreshes incrementally every 10 s and fully every 60 s.                                                                                                             | Raw tracks are not live-feed data (ICD-002 §4.1); only `coverage` knows why a point or segment produced no coverage.           |
| D5  | **FR-614 gaps**                              | Computed by `coverage` (search area minus coverage), sent as a separate live message `coverage.gaps.v1` at most every 5 s, and as optional `gaps` in the coverage snapshot.                                                                                                                                            | Keeps `coverage.updated.v1` small; the C2 does no geometry.                                                                    |
| D6  | **OQ-008**                                   | The fixture `coverage` snapshot stays optional; the fixture generator can emit one (S3-12).                                                                                                                                                                                                                            | Sprint 1 fixtures stay valid.                                                                                                  |
| D7  | **OQ-017**                                   | `serverTime` stays optional in the v1 schema, always sent, required in v2. `changedBy` is the actor identifier until the identity sprint.                                                                                                                                                                              | ADR-0004 additivity.                                                                                                           |
| D8  | **OQ-019**                                   | `404 participation.not-found` (retryable for up to 60 s) and `409 batch.id-conflict` added to ICD-001 v0.2 and the spec.                                                                                                                                                                                               | Already implemented; the contract must declare it.                                                                             |
| D9  | **Simulator for the demo**                   | A lane-sweep movement model (each searcher sweeps its own strip of the search area) and per-searcher scenario injection (speed burst, jump, degraded accuracy) through the control API.                                                                                                                                | A random walk overlaps itself and shows coverage % poorly; the filters (FR-603–606) need repeatable bad data.                  |

Per-task coverage % (FR-608 per task, FR-601 AC 1 task sweep width) waits for tasks (Sprint 6); `stats.tasks` is empty until then. Open questions OQ-009, OQ-010, OQ-012, OQ-013, OQ-018 are not affected and stay open.

## 3. Planning Deliverables (committed with this file, before any S3 task starts)

- **P-1:** ADR-0018 _Coverage computation and transport_ (D1); ADR index updated.
- **P-2:** ICD-001 v0.2 (D8), ICD-002 v0.3 (D4, D5, D6, D7), ICD-003 v0.2 (coverage events), ICD-004 v0.2 (D2, D3); ICD README updated.
- **P-3:** `open-questions.md` (OQ-008, OQ-017, OQ-019 resolved); `architecture.md` v0.9.3 (§6.3, §8.5, §14 DD-3 resolved, DD-3b added); `epics.md` (Sprint 3 row); `AGENTS.md` current-work pointer.

## 4. Demo Script

1. `docker compose --profile full up`. The demo script opens an Exercise incident (sweep width 20 m) and starts a seeded run of 30 searchers with the lane-sweep model.
2. In the C2, coverage spreads as the searchers move. The coverage panel shows the search-area coverage %, rising, with the low-accuracy share and an "estimate" label. Overlapping coverage does not look darker.
3. Turn on the gaps layer: the uncovered part of the search area shrinks as coverage grows.
4. Degrade one searcher's accuracy to 30 m: its new coverage appears in the low-accuracy style and the low-accuracy share rises. Degrade it to 80 m: no new coverage.
5. Inject a speed burst (40 km/h) on another searcher and a jump on a third: no coverage is added. Turn on the raw-track view: the excluded point and the over-foot-speed segment are flagged.
6. Change the incident sweep width to 40 m through the API: new coverage is wider, earlier coverage is unchanged.
7. Pause one searcher's uplink for 3 minutes. Its status goes to No comms and its coverage stops growing. Resume: the buffered reports fill in the missing strip.
8. Show the NFR-105 measurement.

## 5. Out of Scope

Per-task coverage % and task sweep width (Sprint 6); C2 screen for coverage settings (Sprint 5); own coverage on the device (FR-613, mobile sprints); filtering coverage by participant or team in the C2 (FR-609: data only); terrain-aware coverage beyond the reserved field (FR-615); compaction and tiling (DD-3b); POD/POA; vehicle line coverage (FR-602 AC 2: contract only).

## 6. Tasks

Every task is one GitHub issue, executed in dependency order by the agent named in section 7.

### 6.0 Carry-over from Sprint 2

Unchanged scope and AC, finished first if not merged when the sprint starts: S2-20 (#60), S2-21 (#61), S2-22 (#62), S2-24 (#63), S2-23 / S1-13 (#14, non-blocking). Close #56 if its PR is merged. S3-16 depends on S2-20.

### 6.1 Contracts

**S3-01: Contract specs for ICD-001 v0.2, ICD-002 v0.3, ICD-003 v0.2, ICD-004 v0.2.** Owner: `contracts`, `packages/contracts`, `libs/contracts`.
`telemetry.v1.yaml`: the two error responses (D8). `coverage.v1.yaml`: optional `gaps` in the snapshot, `GET .../tracks` with `TrackPoint`. `c2.schema.json`: `CoverageItem.sweepWidthM`, `CoverageGaps`, `TrackPoint`, `ParticipantTrack`. `c2-realtime.v1.yaml`: `coverage.gaps.v1`. `bus-telemetry.v1.yaml`: `sar.coverage.gaps-updated.v1`. `operations.v1.yaml` and `bus-operations.v1.yaml`: `coverageSettings` on open, `PUT .../coverage-settings`, `coverageSettingsHistory`, `settings.out-of-range`. Regenerate TypeScript and .NET code; add examples.

- AC: 1. All specs pass lint, classification, and breaking-change checks (every change additive). 2. Valid examples for every new schema validate and `.invalid` examples fail (including an out-of-range setting and a `TrackPoint` without `status`). 3. Generated TS and .NET code updated by script; the CI freshness check passes.
- Dependencies: P-1, P-2.

### 6.2 `operations`

**S3-02: `operations`: coverage settings.** Owner: `services/operations`.
Accept optional `coverageSettings` in `POST /v1/incidents`; `PUT /v1/incidents/{id}/coverage-settings` (`incidents.settings.edit`, optimistic concurrency); append-only settings history with `effectiveFrom` = commit time; defaults and allowed ranges from deployment configuration (ICD-004 v0.2 §1.6); `coverageSettingsHistory` in every `incident-updated` event. Add `incidents.settings.edit` to the capability catalog subset and the development principal.

- AC: 1. A value outside its range, or a cross-field violation (rejection ≤ low-accuracy threshold, max plausible ≤ on-foot speed), is rejected with `settings.out-of-range` and the field (FR-612 AC 2). 2. A change appends a history entry and never edits an earlier one. 3. A stale `expectedVersion` returns 409. 4. Events validate against `bus-operations.v1.yaml`; the `telemetry` read model still accepts them (contract test). 5. A change takes effect without restart (NFR-402 AC 1).
- Dependencies: S3-01.

### 6.3 `coverage` service

**S3-03: `coverage`: service skeleton, database, read models, and track intake.** Owner: `services/coverage`.
Service per `docs/conventions/dotnet.md` with its own PostGIS database. Consumes `sar.operations.*` into read models: incident (projection origin fixed at first sight, search area, coverage settings history) and participation (collection windows, team, task). Consumes `sar.telemetry.reports-accepted.v1` into the track working copy, idempotent by `(sourceId, seq)`, storing points and dirty-bucket marks in one transaction before acknowledging (ADR-0018 rules 1, 2, 13). Architecture tests from the first commit.

- AC: 1. A duplicated event or report adds no point. 2. Read models and tracks are rebuilt correctly after a consumer restart. 3. A later `incident-updated` with a different reference point does not change the projection origin. 4. The service starts and serves requests while NATS is down (NFR-803). 5. Integration tests run against PostgreSQL and NATS containers. 6. An architecture test fails if the engine project (S3-04) references infrastructure.
- Dependencies: S3-01, S3-04 (engine types).

**S3-04: `coverage`: coverage engine (pure).** Owner: `services/coverage` (engine project).
ADR-0018 rules 1–9: AEQD projection, point statuses, jump rule, segments (gap, over-foot-speed, low-accuracy), parameters in effect by device time, buckets, items with deterministic ids, dirty-range computation. No I/O. Starts with a short spike on NTS buffering and projection (knowledge item K-1, K-2).

- AC: 1. A straight track of length L with sweep width W gives area L × W + π(W/2)² within 1% (FR-601 AC 3). 2. Points outside collection windows produce no coverage (FR-601 AC 2). 3. Accuracy worse than the rejection threshold, and a single impossible jump, add no coverage and get the matching status (FR-603 AC 1, 2). 4. A vehicle-speed segment adds no coverage and is flagged (FR-604 AC 1). 5. Low-accuracy points produce items of quality `low-accuracy` (FR-605). 6. Two reports 10 minutes apart produce no coverage between them (FR-606 AC 1). 7. A settings change applies only to segments starting after `effectiveFrom` (FR-612 AC 1). 8. Property test: for random tracks, including a 15-minute outage delivered late, any arrival order gives identical items and ids (FR-607 AC 1). 9. Items have type `area` and depth `thorough` (FR-602 AC 1).
- Dependencies: none.

**S3-05: `coverage`: aggregates, statistics, and gaps (pure).** Owner: `services/coverage` (engine project).
ADR-0018 rules 10–12 and 15: `U_all` and `U_normal` with the clipped incremental update, coverage % against the exact search area, low-accuracy share, gaps geometry, simplification for transport.

- AC: 1. Two searchers sweeping the same strip do not double the coverage % (FR-608 AC 1). 2. Property test: after random sequences of upserts and removals, the incremental unions equal a full recomputation (area difference < 0.01%). 3. Coverage % of a known geometry inside a circle is within 0.1% of the analytic value. 4. Low-accuracy share matches a worked example, and is 0 with no coverage (FR-605 AC 2). 5. Gaps equal the search area minus coverage (FR-614 AC 1). 6. Simplified geometry stays within 0.25 m (Hausdorff distance) of the original. 7. `isEstimate` is always true (FR-610).
- Dependencies: S3-04.

**S3-06: `coverage`: processing cycle, events, and snapshot.** Owner: `services/coverage`.
Per-incident worker (at most one cycle per second): recompute dirty buckets and aggregates; in one transaction store items and aggregates, write outbox events (`coverage.updated` split at 500 items; `gaps-updated` at most every 5 s), assign the coverage-stream sequence, clear the marks (ADR-0018 rules 13–14). `GET .../coverage-snapshot` with `asOfSeq`, items, stats, gaps. State rebuilt from the database at startup. Metric: report receive time to event time (for NFR-105).

- AC: 1. Killing the process between intake and cycle, or between commit and publish, loses no coverage. 2. Snapshot `asOfSeq` equals the highest sequence committed before it was read; sequences are contiguous across a restart. 3. Every event validates against `bus-telemetry.v1.yaml`; the snapshot validates against `coverage.v1.yaml`. 4. A back-filled bucket is re-published with the same `itemId`; an emptied item appears in `removedItemIds` (FR-607). 5. Coverage of two concurrent incidents never mixes (FR-215 AC 1). 6. Integration tests against PostgreSQL and NATS containers.
- Dependencies: S3-03, S3-05.

**S3-07: `coverage`: raw-track endpoint.** Owner: `services/coverage`.
`GET /v1/c2/incidents/{id}/tracks` per ICD-002 v0.3 §4.2 (`c2.view`): filters, `nextFromTime`, statuses, and `segmentFromPrevious`.

- AC: 1. For a scripted track with each exclusion kind, every point and segment has the expected status (FR-603 AC 3, FR-604 AC 2, FR-611 AC 1). 2. `participationId` and `fromTime` filters work; `nextFromTime` re-covers points whose status may still change. 3. Request without `c2.view` is rejected. 4. Response validates against `coverage.v1.yaml`.
- Dependencies: S3-03, S3-04.

### 6.4 Gateways

**S3-08: `realtime-gateway`: coverage stream.** Owner: `services/realtime-gateway`.
Consume `sar.coverage.*`; forward `coverage.updated.v1` and `coverage.gaps.v1` (not batched); `subscribeIncident` returns the current coverage sequence; send `stream.resync-required.v1` for the coverage stream on a consumer gap or restart.

- AC: 1. Every sent message validates against `c2-realtime.v1.yaml`. 2. Messages leave in ascending `seq` per incident. 3. Two C2 connections receive the same messages (FR-708). 4. After a gateway restart, subscribed clients receive `stream.resync-required.v1` (`stream.gap-detected`) for the coverage stream; `subscribeIncident` returns the highest coverage sequence seen since start (informational, ICD-002 v0.4 §2; OQ-020).
- Dependencies: S3-01, S3-06 (event contract only; tests use published examples).

**S3-09: `edge-gateway`: coverage routes.** Owner: `edge-gateway`.
Route the coverage snapshot and tracks endpoints to `coverage` (remove the `503 stream.unavailable` stub) and `PUT .../coverage-settings` to `operations`.

- AC: 1. The C2 reaches the coverage snapshot and tracks through the single origin. 2. The coverage-settings endpoint is reachable by the demo script. 3. Existing routes unchanged (regression test).
- Dependencies: S3-01.

### 6.5 Simulator

**S3-10: `simulator`: lane-sweep model and scenario injection.** Owner: `simulator`.
`LaneSweepMovementModel` (`IMovementModel`): the search area is divided into one strip per searcher; each searcher sweeps its strip in lanes spaced by the configured lane spacing (default: incident sweep width) at walking speed. Control API per searcher: `speed-burst { speedKmh, durationSec }`, `jump { distanceM }`, `degrade-accuracy { accuracyM, durationSec }`, and setting the participation to Paused or Scanning through the `operations` API. Existing uplink pause and resume unchanged.

- AC: 1. Same seed, configuration, and injection schedule produce identical report sequences (NFR-1105 AC 1). 2. Lanes stay inside the searcher's strip and are spaced as configured. 3. Each injection produces reports with the requested speed, displacement, or accuracy, and only for the requested duration. 4. All batches validate against `telemetry.v1.yaml`; no reference to service projects (NFR-1101 architecture test).
- Dependencies: none (S2-14 merged).

### 6.6 C2

**S3-11: C2: coverage stream state.** Owner: `apps/c2-web` / `live-feed`, `incident-state`.
`HubFeed` and `MockFeed` serve the coverage stream: snapshot (items, stats, gaps), `coverage.updated.v1` (upsert by `itemId`, removals, stats), `coverage.gaps.v1`; coverage store in `incident-state`; stream health covers the coverage stream.

- AC: 1. Contract tests from the S3-01 examples and recorded hub traffic. 2. Resync replaces the coverage state without duplicates. 3. A fixture without coverage leaves the stream `unavailable` (OQ-008). 4. No module other than `live-feed`, `incident-state`, and the health indicator changes; architecture checks pass. 5. OQ-010 behavior unchanged.
- Dependencies: S3-01.

**S3-12: Fixture generator: optional coverage.** Owner: `tools/fixture-gen`.
`--with-coverage`: deterministic coverage snapshot, `coverage.updated.v1`, and `coverage.gaps.v1` messages derived from the generated tracks with a simple buffer (mock quality, not the ADR-0018 engine), plus a long-run option (2 hours of coverage) for performance checks.

- AC: 1. Same seed produces an identical fixture. 2. Output passes the fixture validator. 3. Without the flag, output is unchanged.
- Dependencies: S3-01.

**S3-13: C2: coverage and gaps layers.** Owner: `map-layers`, `map-rendering`.
Engine-neutral descriptors and deck.gl rendering for coverage items (normal and low-accuracy styles) and the gaps layer; overlapping items render without visible stacking; layer toggles and legend entries, each marked as an estimate.

- AC: 1. Low-accuracy coverage is visually distinct (FR-605 AC 1). 2. Overlapping items look the same as a single item. 3. The gaps layer toggles independently and updates live (FR-614 AC 1). 4. Legend carries the estimate indication (FR-610 AC 1). 5. With 50 searchers and the 2-hour fixture, rendering stays at ≥ 30 FPS on the reference workstation (NFR-106; method of S1-12).
- Dependencies: S3-11, S3-12.

**S3-14: C2: coverage summary.** Owner: `panels`.
Search-area coverage %, low-accuracy share, and an estimate label, updated live; Hebrew and English, RTL and LTR.

- AC: 1. Percentage and share follow the stats of the latest message (FR-605 AC 2, FR-608). 2. Every percentage shows the estimate indication (FR-610 AC 1). 3. Layout correct in both directions.
- Dependencies: S3-11.

**S3-15: C2: raw-track view.** Owner: `map-layers`, `map-rendering`, `incident-state`.
Toggle; load and refresh per ICD-002 v0.3 §4.2 (generated client; incremental every 10 s, full every 60 s); excluded points and gap or over-foot-speed segments drawn distinctly; legend.

- AC: 1. With the toggle on, all received reports are shown and flagged ones are distinguishable (FR-611 AC 1, FR-603 AC 3, FR-604 AC 2). 2. No requests while the toggle is off. 3. Contract tests against the S3-01 examples.
- Dependencies: S3-01, S3-07 (contract only), S3-09.

### 6.7 Integration and verification

**S3-16: Compose and demo script for coverage.** Owner: `deploy/compose`, `tools/demo`.
Add `coverage` and its database to the `services` and `full` profiles; extend the demo script: sweep width on open, lane-sweep run, injection commands, settings change (demo steps 1–7); extend the smoke test.

- AC: 1. On a clean machine, `docker compose --profile full up` plus the demo script runs demo steps 1 and 4–7 at the service level: each script command succeeds, and the coverage snapshot and hub messages show the expected effect (coverage grows; degraded, burst, and jump reports add no normal coverage; the sweep-width change applies to later coverage; resumed uplink fills the outage). The C2 view of the demo is verified in S3-19 (OQ-021). 2. The smoke test asserts a non-empty coverage snapshot and a `coverage.updated.v1` on the hub within 10 s of the first reports.
- Dependencies: S2-20, S3-02, S3-06, S3-08, S3-09, S3-10.

**S3-17: End-to-end coverage resilience tests.** Owner: `tests/e2e`.
On the Compose environment: (a) a 3-minute uplink outage of one searcher, then resume; (b) restart `coverage` mid-run; (c) stop NATS for 60 s. (Exact equivalence for a 15-minute outage is proven by S3-04 AC 8.)

- AC: 1. After (a), the outage period of that searcher is covered and the items equal a recomputation from its stored track. 2. After (b) and (c), no accepted report is missing from coverage, and the C2 state matches the snapshot after recovery (NFR-801, NFR-803 AC 1). 3. Runs in CI (nightly allowed).
- Dependencies: S3-16.

**S3-18: NFR-105 measurement and growth check.** Owner: `docs/performance`.
50 simulated searchers: server receive → displayed coverage and coverage %, p95; plus a 2-hour run recording snapshot size and item count against the ADR-0018 revisit trigger.

- AC: 1. Method and results in `docs/performance/coverage-latency.md` (p95 ≤ 5 s required). 2. Snapshot size and item count recorded with an extrapolation to 24 hours; if the trigger is reached, an open question is recorded.
- Dependencies: S3-13, S3-14, S3-16.

**S3-19: Sprint 3 demo runbook.** Owner: `docs/runbooks`.
Sprint 3 section in the runbooks (start, scripted steps 1–8, injection commands), updated READMEs.

- AC: 1. The demo of section 4 runs end to end from the runbook on a clean machine, including every C2 view (coverage layers, summary, gaps, raw tracks).
- Dependencies: S3-13, S3-14, S3-15, S3-16, S3-17, S3-18.

### 6.8 Knowledge prerequisites (Product Owner, vision §14)

| #   | Topic                                                                                                                                             | Outcome                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| K-1 | Map projections: why meters need a projection; AEQD versus UTM; distortion                                                                        | Able to explain ADR-0018 rule 1             |
| K-2 | Geometry operations: buffer, union, difference, simplify (NTS / Shapely in a notebook)                                                            | Able to read the S3-04 and S3-05 tests      |
| K-3 | Search theory basics: sweep width, coverage versus POD and POA; why coverage is an estimate (`docs/research/2026-11-sar-research-conclusions.md`) | Input for the future advanced-coverage epic |
| K-4 | PostGIS: geometry versus geography, spatial indexes                                                                                               | Able to review the `coverage` schema        |

## 7. Execution Lanes

Same rules as sprint-02 §7: contracts and the services whose correctness rests on persistence, sequencing, and geometry stay with Claude Code; self-contained tasks behind a published contract, and browser work, go to Antigravity. Every PR is reviewed by the Claude Code `reviewer` subagent before the Product Owner merges.

| Lane                     | Tasks, in order                                                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code              | Sprint 2 carry-over (S2-20, S2-22) → S3-01 → S3-04 → S3-05 → S3-02 → S3-03 → S3-06 → S3-07 → S3-08 → S3-16 → S3-17                                                                      |
| Antigravity              | Sprint 2 carry-over (S2-21, S2-24) → S3-10 → S3-12 (after S3-01) → S3-09 (after S3-01) → S3-11 → S3-14 → S3-13 → S3-15 (after S3-07, S3-09) → S3-18 (after S3-16) → S3-19 (after S3-17) |
| Product Owner / external | S2-23 (mobile spike), K-1 to K-4                                                                                                                                                        |

Cross-lane order: the two lanes meet only at S3-16 (needs S3-10 and S3-09 from Antigravity) and at S3-18 and S3-19 (need S3-16, S3-17 from Claude Code). S3-16 does not wait for the C2 tasks (OQ-021). Task numbers are not an execution order: S3-04 runs before S3-03 (OQ-022).

Conflict rule unchanged: contract changes only in the Claude Code lane; an Antigravity task that finds a contract problem records an open question and stops.

## 8. Risks and Notes

- **Geometry robustness.** Union and difference can fail on nearly degenerate input. Use NTS OverlayNG (robust by default) and test with dense, self-overlapping tracks.
- **Overlap rendering** (S3-13 AC 2) may need a custom blending setup in deck.gl; if it costs too much, an open question is recorded before trading it off.
- **Sprint size.** 19 tasks plus carry-over. If the sprint runs long, S3-17 and S3-18 move to Sprint 4 first; demo step 8 then becomes partial. The goal (steps 1–7) depends on S3-01 to S3-16.
- **Learning track** (AR-4): S3-04 starts with a short spike inside the task (K-1, K-2).
- **Growth.** Snapshot size grows with incident duration; S3-18 measures it against the ADR-0018 trigger (DD-3b).

## 9. Dependency Overview

```mermaid
flowchart LR
  P[P-1..P-3 Planning docs] --> S301[S3-01 Contracts]
  S301 --> S302[S3-02 operations: settings]
  S304[S3-04 Engine] --> S305[S3-05 Aggregates]
  S301 --> S303[S3-03 coverage: intake]
  S304 --> S303
  S303 --> S306[S3-06 Cycle + snapshot]
  S305 --> S306
  S303 --> S307[S3-07 Raw tracks]
  S304 --> S307
  S301 --> S308[S3-08 Gateway: coverage stream]
  S306 -.-> S308
  S301 --> S309[S3-09 Edge routes]
  S310[S3-10 Simulator lanes + injection]
  S301 --> S311[S3-11 C2 coverage state]
  S301 --> S312[S3-12 Fixture coverage]
  S311 --> S313[S3-13 Coverage + gaps layers]
  S312 --> S313
  S311 --> S314[S3-14 Coverage summary]
  S307 -.-> S315[S3-15 Raw-track view]
  S309 --> S315
  S220[S2-20 Compose] --> S316[S3-16 Compose + demo]
  S302 --> S316
  S306 --> S316
  S308 --> S316
  S309 --> S316
  S310 --> S316
  S316 --> S317[S3-17 E2E resilience]
  S316 --> S318[S3-18 NFR-105]
  S313 --> S318
  S314 --> S318
  S313 --> S319
  S314 --> S319
  S315 --> S319
  S317 --> S319[S3-19 Runbook]
  S318 --> S319
```
