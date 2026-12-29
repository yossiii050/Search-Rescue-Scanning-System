# Sprint 15: The Searcher's Map

| Field                | Value                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| Date                 | 2026-12-29                                                                                               |
| Planner and executor | Claude Code, by the Product Owner's delegation of 2026-12-29                                             |
| Base                 | `main` after Sprint 14                                                                                   |
| Related              | FR-406, FR-610, FR-613, FR-1001, FR-1002, FR-1008, FR-1009, FR-119; ADR-0004, ADR-0018, ADR-0026; OQ-220 |

## 1. Goal

A searcher sees on their own device what they have covered. The field map already shows the task area, the searcher's position and their own track; the instructions, sweep width and permitted subject fields are already on the screen. What is missing is the coverage itself: it can be read only with `c2.view`.

By the end of the sprint:

1. While connected, the field map shows the searcher's own coverage as computed by the server, marked as an estimate (FR-613 AC 1, FR-610, FR-406).
2. While offline, the locally recorded track stays on the map (FR-613 AC 2), with the last coverage received.
3. A disconnect, removal, block or check-out leaves no coverage on the device (FR-1008, FR-1009).

## 2. Delegation

As Sprint 12 (§2 there). An ADR or a contract or ICD revision is committed as "Accepted by delegation (2026-12-29)". The delegation does not cover narrowing or removing a requirement, or inventing a measurement.

## 3. Decisions

| #   | Decision                                                                                                                                                   | Why                                                                                                                                                    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | The coverage on the device is the server's, not a buffer of the local track.                                                                               | Only the server applies the accuracy and speed filters and the collection windows. A device-side drawing would claim ground that does not count (C-2). |
| D2  | One additive endpoint in `coverage`: `GET /v1/field/participations/{participationId}/coverage`, for the owner of the participation, with `incidents.join`. | Architecture §6 already names the mobile client as a consumer of coverage. No other participant's data is reachable through it.                        |
| D3  | The device reads it every 15 s while participating and the link is up.                                                                          | The field client has no live channel for coverage; FR-613 sets no latency.                                                                             |
| D4  | Coverage is kept in memory only.                                                                                                                           | It is positional data; a reload reads it again from the server.                                                                                      |

## 4. Tasks

### S15-01: contract and ICD for own coverage

**AC:**

1. `coverage.v1.yaml` describes the endpoint, its response and its refusals; every new property has `x-classification`; generated clients are up to date.
2. ICD-002 gains a section for it, and `docs/open-questions.md` records the change (OQ-220).

### S15-02: own coverage in `coverage`

**AC:**

1. The owner receives the items of that participation only, with `isEstimate = true`.
2. Another user, and an unknown participation, get `404 participation.not-found`.
3. After an incident-wide disconnect the answer is `422 incident.disconnected`; for a participation that ended, `422 participation.terminal`. Neither carries geometry.
4. Integration tests cover 1 to 3.

### S15-03: route through the edge gateway

**AC:**

1. The path reaches `coverage`; the other `/v1/field` paths still reach their services. Routing tests cover both.

### S15-04: the field map

**AC:**

1. Own coverage is drawn under the track, with a visible "Coverage (estimate)" label in Hebrew and English.
2. Offline, the track and the last coverage stay; a failed read changes nothing.
3. After a refusal of S15-02 AC 3, a purge or a check-out, no coverage is drawn or held.
4. Unit tests cover 1 to 3.

### S15-05: end-to-end scenario, runbook, result

**AC:**

1. A scenario on the running stack: a searcher walks, reads their own coverage through the gateway, and is refused after a disconnect.
2. The runbook and §5 here say what was built and what was not.

## 5. Out of scope

Team coverage on the device, coverage gaps on the device, offline map tiles, and everything that needs the Product Owner's devices.

## 6. Result

| Task | Result |
|---|---|
| S15-01 | `GET /v1/field/participations/{participationId}/coverage` in `coverage.v1.yaml`, ICD-002 v0.9 §4.3, OQ-220. |
| S15-02 | `coverage` keeps the participation's owner and the incident's disconnect time (migration `FieldOwnCoverage`) and serves only the owner. |
| S15-03 | Edge route `field-own-coverage`. |
| S15-04 | The field map draws the coverage under the track and labels it **My coverage (estimate)**. Screenshots in [s15](../design/screenshots/s15/). |
| S15-05 | `tests/e2e/src/sprint15.test.mjs` (nightly) and [sprint-15-demo.md](../runbooks/sprint-15-demo.md). |

Not measured or not done: the demo on a real phone; how long the coverage takes to reach the phone on a real network. A participation that `coverage` has not seen changed since this sprint answers `404` until its next change. An incident disconnected before the upgrade is not refused until its next event (the phone has purged by then); upgrade with no open disconnected incident. Team coverage and gaps on the device stay out (§5); FR-406 and FR-613 ask for the searcher's own.
