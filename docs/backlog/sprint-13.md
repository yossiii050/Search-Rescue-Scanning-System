# Sprint 13: Command's Safety Controls

| Field | Value |
|---|---|
| Date | 2026-12-29 |
| Planner and executor | Claude Code, by the Product Owner's delegation of 2026-12-29 |
| Base | `main` after Sprint 12 |
| Related | FR-113, FR-211, FR-301, FR-319, FR-515, FR-706, FR-1008, FR-1009, FR-1012, NFR-801; ADR-0005, ADR-0014, ADR-0018; OQ-128, OQ-214 |

## 1. Goal

The Incident Commander can cut field access to an incident and still see where everyone is until they check out. An audit of `main` against the SRS found that the server has no incident-wide disconnect and no safety tracking: the field app already reacts to both, and nothing sends them.

By the end of the sprint:

1. The Incident Commander disconnects an incident from the C2 map (FR-1008). Field devices lose the incident data and are told why in general terms; new joins are refused.
2. Under safety tracking, after **End search** or a disconnect, participants report their location until they check out, and it does not count as coverage (FR-515, FR-211 AC 4).
3. A removed participant's device is told to purge (FR-319 AC 1, FR-1009).
4. The C2 has a commander summary on the map screen (FR-706).
5. The nightly fault run is reliable: the live picture returns within 30 s after a messaging outage (NFR-801).

## 2. Delegation

As Sprint 12 (§2 there). An ADR or a contract or ICD revision is committed as "Accepted by delegation (2026-12-29)". The delegation does not cover narrowing or removing a requirement, or inventing a measurement.

## 3. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | Contract changes are additive within version 1 (ADR-0004). | Older clients keep working. |
| D2 | A disconnect is one command of `operations`; its field effects are enforced on the server, not only in the app. | One place decides what a device receives. |
| D3 | A collection window carries a `kind` (`scanning`, `safety`), as ICD4-OP-3 planned. Absent means `scanning`. | `coverage` leaves safety windows out. |
| D4 | A disconnect cannot be undone (FR-1008 AC 7). The C2 asks for confirmation. | |
| D5 | One PR per task from the session branch to `main`, merged with green CI and a `reviewer` pass. | |

## 4. Tasks, in order

**S13-01: Recovery after a messaging outage** (NFR-801, NFR-803). `libs/messaging`.
- AC: 1. The outbox relay and the consumers wait at most 10 s (plus jitter) between retries, so publishing resumes well inside 30 s of the bus returning. 2. A test fails if the worst-case wait no longer fits.

**S13-02: Incident-wide disconnect** (FR-1008 AC 1, 3, 5, 6; FR-301 AC 2). `contracts`, `docs/icd`, `services/operations`.
- AC: 1. A caller with `incidents.killswitch` disconnects an open incident once; the action is logged. 2. Every non-terminal participant gets `incident-disconnect` in their downlink queue. 3. New joins are refused and the field list says so. 4. Without `c2.view`, no subject data, search area, team, assignment, roster, or team command is served for that incident. 5. C2 reads, check-out, the participant's own state, and priority events such as SOS keep working (FR-1008 AC 3). 6. A device that was offline finds the message first in its queue and its buffered reports still upload (FR-1012).

**S13-03: Safety tracking** (FR-515, FR-211 AC 4, FR-1008 AC 4). `contracts`, `services/operations`, `services/telemetry`, `services/coverage`.
- AC: the AC of FR-515 for Demobilizing and after a disconnect; reports of a safety window are accepted and shown, and add no coverage.

**S13-04: Purge signal on removal** (FR-319 AC 1, FR-1009; OQ-214). `services/operations`, `services/telemetry`.
- AC: 1. A removed participant's device can receive `participation-removed` and purges. 2. It receives nothing else of the incident.

**S13-05: Disconnect in the C2** (FR-1008). `apps/c2-web`, `packages/i18n`.
- AC: 1. The control shows only with `incidents.killswitch`, and asks for confirmation that names the consequence. 2. A disconnected incident is marked on the screen of every C2 user.

**S13-06: Commander summary** (FR-706). `apps/c2-web`, `packages/i18n`.
- AC: the AC of FR-706, with coverage marked as an estimate (FR-610).

**S13-07: End-to-end scenario and runbook.** `tests/e2e`, `docs/runbooks`.
- AC: 1. A nightly scenario covers S13-02 to S13-04 on Compose, and records the time from the disconnect to the message on the device against NFR-103. 2. A one-page runbook.

*Cut line.*

**S13-08: Blocked participants on the accountability list** (FR-113 AC 4). `services/operations`, `apps/c2-web`.

## 5. Out of Scope

Field chat, findings, a native mobile app, and everything that needs the Product Owner's devices (sprint-11 §6).

**Open after this sprint:** the `user-blocked` purge message is not produced; a block still reaches a phone as a refused request (OQ-214 stays partly open).

**Next:** Sprint 14 is a UI and UX upgrade of the C2 and the field app (animation, user experience, colour), by the Product Owner's request of 2026-12-29. The searcher's map (the task area and own coverage on the device, FR-406, FR-613) follows in Sprint 15.

## 6. Result

| Task | Result |
|---|---|
| S13-01 | Merged (#436). The relay and the consumers back off at most 10 s. |
| S13-02 | Merged (#437). `POST /v1/incidents/{incidentId}/disconnect`, ICD-004 §1.23. |
| S13-03 | Safety tracking: `CollectionWindow.kind`, `collection.mode = safety`, no coverage (ICD4-OP-3 resolved). |
| S13-04 | `participation-removed` on removal. |
| S13-05 | Disconnect control and the disconnected bar in the C2. |
| S13-06 | Commander summary in **Overview**. It has no findings: the findings module is not built (FR-706 "when findings exist"). |
| S13-07 | `tests/e2e/src/sprint13.test.mjs` (nightly) and [sprint-13-demo.md](../runbooks/sprint-13-demo.md). The disconnect-to-device time is printed by the nightly run. |

S13-08 (cut line) was not done: blocked participants are not yet on the accountability list (FR-113 AC 4).

Left open: OQ-216 to OQ-219, and the `user-blocked` part of OQ-214. A join or approval that runs at the same moment as the disconnect or the end of the search can be refused with 409 and must be retried.
