# ADR-0028: The Team Leader's Roster Is a Read Model in `operations`

| Field   | Value                                                                                  |
| ------- | -------------------------------------------------------------------------------------- |
| Status  | **Accepted by delegation (2026-12-26), amended the same day (rule 1)**                                                |
| Date    | 2026-12-26                                                                             |
| Decider | Claude Code, by the Product Owner's delegation of 2026-12-26 (sprint-11 §2)            |
| Related | FR-112, FR-316, FR-511, NFR-401; ADR-0002, ADR-0003, ADR-0006; OQ-175; sprint-11 S11-04 |

## Context

FR-316 asks for the Team Leader's view of their own members: state, overlay statuses, last position, and time since last update. `operations` owns participations, teams, leadership, and alerts. Last positions belong to `telemetry`. Services do not call each other synchronously (ADR-0002), and no service reads another's database.

## Options

| Option | Pros | Cons |
| ------ | ---- | ---- |
| A. `operations` keeps the last position of each participation from `telemetry` events and serves the whole roster | One request; the leadership check stays where leadership is known | A second copy of the last position; one write per accepted batch |
| B. `telemetry` serves member positions; the app joins them with a member list from `operations` | No copy | `telemetry` must learn teams and leadership from events and enforce "own team" a second time; the app joins two sources of different age |
| C. The leader's client subscribes to the field hub for member positions | Live | New authorization on the hub, and nothing to show after a reconnect without a snapshot |

## Decision

**Option A.**

1. `operations` consumes `sar.telemetry.reports-accepted.v1` and keeps, per participation, only the newest report's position, accuracy, and device time, its low-accuracy flag, and the last reported battery level and charging state (for the overlay statuses of FR-316; amendment). An older report never replaces a newer one. No history is kept.
2. It keeps the communication status from `sar.telemetry.comm-status-changed.v1`, which it already consumes.
3. It serves one leader-scoped read, `GET /v1/field/participations/{participationId}/roster`, for the caller's own leading participation (ICD-004 §1.22). Members of other teams never appear.
4. Every position is returned with its accuracy and its time (NFR-401). The client shows the age and marks a member whose status is not `ok` as not current.
5. The copy is Personal data. It is deleted with the participation's other data. It serves the roster and the last known position on the Lost contact alert (FR-511 AC 2), and nothing else.

## Consequences

- One additive operation in ICD-004 and the OpenAPI spec; a new table in the Participation schema.
- The roster lags `telemetry` by the outbox and bus delay. The age shown is computed from the report's own time, so the lag is visible.
- Revisit if the write rate of rule 1 shows in the latency measurements (NFR-103, NFR-105).
