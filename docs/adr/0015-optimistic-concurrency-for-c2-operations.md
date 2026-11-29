# ADR-0015: Optimistic Concurrency for C2 Operations

| Field   | Value                                                                             |
| ------- | --------------------------------------------------------------------------------- |
| Status  | **Accepted** (records a decision made in ConOps §10 and SRS FR-709)               |
| Date    | 2026-11-25                                                                        |
| Decider | Yossi (Product Owner)                                                             |
| Related | conops OS-06.5, DM-09, §10 item 3; FR-403 AC 3, FR-708, FR-709; NFR-104; ADR-0004 |

## Context

Several C2 operators work on the same incident at once (OS-06.5). An action based on outdated state (for example, assigning a searcher someone just assigned) must be rejected with an explanation, and must leave no partial change (FR-709).

## Options

| Option                                                                                                    | Pros                                          | Cons                                                                          |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------- |
| A. Last write wins                                                                                        | Simple                                        | Silently overwrites a colleague's action; violates FR-709                     |
| B. Pessimistic locking (operator locks an entity while editing)                                           | No conflicts                                  | Locks held by idle or disconnected operators block others during an emergency |
| C. Optimistic concurrency: every command carries the version it was based on; a stale version is rejected | No blocking; conflicts detected and explained | Clients must send versions and handle rejections                              |

## Decision

**Option C**, as approved in the ConOps and SRS:

1. Every mutable aggregate in `operations` (incident, participation, team, task, assignment) has a version number, incremented on each change.
2. Every C2 command carries the expected version of each aggregate it changes (HTTP `If-Match` header or an `expectedVersion` field, fixed in the ICD).
3. A version mismatch returns HTTP `409 Conflict` with RFC 9457 Problem Details containing a reason code, and data for the explanation: what changed, by whom, and when (FR-709 AC 1). Display text is produced by the client (NFR-1002).
4. A command that changes several aggregates is applied in one database transaction: all or nothing (FR-709 AC 2).
5. Every change is propagated to all C2 clients in real time (FR-708, ADR-0005), which keeps stale windows short.

## Consequences

- Each aggregate stores the last modifier and modification time, so conflict responses can name them.
- The C2 shows a conflict notice and refreshes the affected view.
- Domain rules that are not version conflicts (for example, "one active assignment", FR-403 AC 2) are separate business-rule rejections with their own reason codes.
