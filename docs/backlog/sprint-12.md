# Sprint 12: The Searcher's Mission on the Phone

| Field | Value |
|---|---|
| Date | 2026-12-26 |
| Planner and executor | Claude Code, by the Product Owner's delegation of 2026-12-26 |
| Base | `main` after Sprint 11 |
| Related | FR-103, FR-209, FR-310, FR-408, FR-510, FR-1001, FR-1002, FR-1009, FR-1010; ADR-0022, ADR-0026; OQ-206, OQ-208, OQ-210 |

## 1. Goal

A volunteer can do their whole mission from the phone. Sprint 11 gave the Team Leader their commands; this sprint closes the MVP gaps of the searcher that an audit of the field app against the SRS found.

By the end of the sprint:

1. The searcher sees who they are looking for: photo and profile, at their tier (FR-1001, FR-209).
2. Subject data reaches only participants whose state permits it (FR-1002). Today the server gives it to any registered user.
3. The assignee, or their Team Leader, reports a task outcome from the phone (FR-408).
4. A participant accepts or declines a team invitation (FR-310). Today only the simulator can.
5. A user can sign out of the field app (FR-103). Today there is no control.
6. The web client reports battery where the browser allows it (FR-510).

## 2. Delegation

As Sprint 11 (§2 there). An ADR or a contract or ICD revision is committed as "Accepted by delegation (2026-12-26)". The delegation does not cover narrowing or removing a requirement, or inventing a measurement.

## 3. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | Contract changes are additive within version 1 (ADR-0004). | Older clients keep working. |
| D2 | FR-1002 is enforced on the server, on the existing subject reads, for callers without `c2.view`. No second set of field subject endpoints. | One place decides what a device receives (FR-1001 AC 1). |
| D3 | Subject data cached on the phone is removed with the rest of the incident data (FR-1009, FR-1010, FR-1012). | Same purge path. |
| D4 | One branch and one PR per task, straight to `main`, with green CI and a `reviewer` pass. | As Sprint 11. |

## 4. Tasks, in order

**S12-01: Subject visibility by participation state** (FR-1002, FR-1001, FR-1010). `docs/icd` (ICD-004 §1.10 and §1.21), then `services/operations`.
- AC: 1. Without `c2.view`, a caller gets subject data only as a participant of that incident: Joined, Scanning, or Paused at their tier; Awaiting team at the Casual tier. 2. Pending approval, rejected, checked out, removed, or not a participant: no subject data and no photo. 3. The field participation view sends no search area and no sub-status to a pending or checked-out participant. 4. C2 reads are unchanged.

**S12-02: Who we are looking for** (FR-209, FR-1001, FR-1009, FR-1010). `apps/field-web`, `packages/i18n`.
- AC: 1. A participant sees each subject's photo and the fields the server sends. 2. A change reaches the phone on the next refresh. 3. The data leaves the device on check-out, removal, block, disconnect, and incident closure. 4. The photo is fetched without the browser's HTTP cache, and none stays on the device after a purge (FR-1009 AC 1). 5. Hebrew and English, RTL.

**S12-03: Report a task outcome from the phone** (FR-408). `contracts`, `services/operations`, `apps/field-web`.
- AC: the AC of FR-408 for an individual assignee, for a Team Leader on the team's assignment, and for a Team Leader on a member's individual assignment (the roster carries what is needed to report it).

**S12-04: Answer a team invitation** (FR-310 AC 1 to 4). `contracts`, `services/operations`, `apps/field-web`.
- AC: 1. The invited participant sees the invitation and accepts or declines it. 2. Accepting makes them a member; Awaiting team becomes Joined. 3. Declining notifies the inviter. 4. Nobody answers for another participant.

**S12-05: Sign out of the field app** (FR-103). `apps/field-web`.
- AC: the AC of FR-103.

**S12-06: Battery reporting from the web client** (FR-510, OQ-210). `apps/field-web`.
- AC: 1. Where the browser exposes the battery, reports carry `batteryPct` and `isCharging`. 2. Crossing the critical threshold sends one Battery critical event. 3. Where it does not, nothing is invented.

**S12-07: End-to-end scenario and runbook.** `tests/e2e`, `docs/runbooks`.
- AC: 1. A nightly scenario covers S12-01, S12-03, and S12-04 on Compose. 2. A one-page runbook.

*Cut line.*

**S12-08: Team Leader invites from the phone** (FR-310). `contracts`, `services/operations`, `apps/field-web`.

**S12-09: Sprint 11 edge cases** (OQ-206, OQ-208). `services/operations`.

## 5. Out of Scope

A native mobile app, Web Push, field chat (FR-816 to FR-819), and everything that needs the Product Owner's devices (sprint-11 §6).

**Known gap, not closed here:** own coverage and the estimate marking on the device (FR-613, FR-406, FR-610). The field map draws the own track only, and coverage can be read only with `c2.view`.

## 6. Result (2026-12-27)

All nine tasks are merged into `main`, including S12-08 and S12-09 below the cut line. The six goals of §1 are met in the backend and the field web app, checked by automated tests; none of it was tried by hand on a phone or against a deployed Keycloak.

| Task | PR |
|---|---|
| S12-01 Subject visibility by participation state | #409 |
| S12-02 Who we are looking for | #413 |
| S12-03 Report a task outcome | #412 |
| S12-04 Answer a team invitation | #411 |
| S12-05 Sign out | #408, #422 |
| S12-06 Battery reporting | #410 |
| S12-07 End-to-end scenario and runbook | #417 |
| S12-08 Team Leader invites from the phone | #418 |
| S12-09 Sprint 11 edge cases | #420 |

**Evidence.** On `main` at `530f2ca`, the [fault run](https://github.com/yossiii050/Search-Rescue-Scanning-System/actions/runs/52069743590) passed. The first [incidents](https://github.com/yossiii050/Search-Rescue-Scanning-System/actions/runs/52069740012) and [security](https://github.com/yossiii050/Search-Rescue-Scanning-System/actions/runs/52069741809) runs failed because the tests lagged behind the product (#423); with the test-only fix of PR #424 both passed on its branch: [incidents](https://github.com/yossiii050/Search-Rescue-Scanning-System/actions/runs/52071692368) (Sprint 5, Sprint 7, Sprint 11, and Sprint 12 scenarios) and [security](https://github.com/yossiii050/Search-Rescue-Scanning-System/actions/runs/52071270369).

After PR #427, all three workflows passed on `main` at `c55bb6c`: [incidents](https://github.com/yossiii050/Search-Rescue-Scanning-System/actions/runs/52079125053), [security](https://github.com/yossiii050/Search-Rescue-Scanning-System/actions/runs/52079127175), and [faults](https://github.com/yossiii050/Search-Rescue-Scanning-System/actions/runs/52079129104).

**Found and fixed during the sprint:**

- #415 (PR #416): the field app did not end the participation when C2 released or removed the searcher or closed the incident.
- OQ-211 and OQ-212 (#426, PR #427): older reports could clear Battery critical, and the roster missed it for a paused member.
- #421 (PR #422): the field screen hid the app header, so a participating user had no **Sign out** or language switch there.

**For the Product Owner:**

- Review the ICD-004 revisions of this sprint, accepted by delegation.
- Review the reading of FR-411 for unanswered assignments (OQ-206, PR #420), accepted by delegation.
- ICD-004 v0.14 (PR #427) is part of the same review: the roster also follows an open Battery critical alert.
- OQ-214: the server sends no purge downlink; the field app acts on the participation view. Decide whether the downlink is still wanted.
- OQ-215: a Team Leader sees the names of the participants who have no team, in order to invite them. Confirm that this is intended.
- Signing in to the field app now always asks for the password, so that sign-out holds on a shared phone (FR-103 AC 1).

**Still open:**

- Own coverage and the estimate marking on the device (§5, known gap).
- The incident-wide disconnect (FR-1008) is not built on the server (OQ-128), so the disconnect case of S12-02 AC 3 works only against the loopback gateway.
- [sprint-12-demo](../runbooks/sprint-12-demo.md) was written from the code and not walked through on phones.
- #385, and the Sprint 10 items that need the Product Owner's devices.
