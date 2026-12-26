# Sprint 11: Team Leader Actions from the Field

| Field | Value |
|---|---|
| Date | 2026-12-26 |
| Planner and executor | Claude Code, by the Product Owner's delegation of 2026-12-26 |
| Base | `main` after Sprint 10 |
| Related | FR-112, FR-305, FR-316, FR-404, FR-405; OQ-175 to OQ-178; [team-leader-field-actions](../design/team-leader-field-actions.md); sprint-10 D7 |

## 1. Goal

A real Team Leader can run their team from the phone. Today the Team Leader screens are read-only and no Team Leader command succeeds for a user.

By the end of the sprint:

1. Team Leader capabilities work in the backend, only for the leader's own team (FR-112).
2. A user can accept or reject a task assignment from the field app, for themselves or, as leader, for the team (FR-404). Today no user can.
3. The leader sees their team members with state, communication status, and last position (FR-316).
4. The leader approves a Casual join request straight into their team (FR-305 AC 4).
5. The leader distributes the team's task among members (FR-405). Below the cut line.

## 2. Delegation

On 2026-12-26 the Product Owner delegated planning, execution, and merges of this sprint. What would need their approval (an ADR, a contract or ICD revision) is committed as "Accepted by delegation (2026-12-26)", so that they can find and reverse it. The delegation does not cover narrowing or removing a requirement, or inventing a measurement.

## 3. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | All contract changes are additive within version 1 (ADR-0004). | Older clients keep working. |
| D2 | The `own-team` qualifier is evaluated where the team is known: the service that owns the target checks that the caller's participation leads that team. No role name is checked (ADR-0013). | Appointments change at run time, so they cannot come from the token. |
| D3 | The client learns what it may do from data about its own participation, not from a role name (OQ-178). | ADR-0026 rule 10. |
| D4 | How the roster is put together across `operations` and `telemetry` without synchronous calls (ADR-0002) is decided in S11-04, before its code. | It is the one open design point. |
| D5 | One branch and one PR per task, straight to `main`, with green CI and a `reviewer` pass. | As Sprint 10. |

## 4. Tasks, in order

**S11-01: Contracts for the leader's commands.** `docs/icd`, `contracts`, `packages/contracts`, `libs/contracts`.
ICD-004 revision: the field answer to an assignment (the task version in `FieldAssignment`), the leader-scoped pending list and approval into the team, and what the participation view says the caller may do.
- AC: 1. All changes additive; the contract, classification, and breaking-change checks pass. 2. Every new schema has valid and invalid examples. 3. Generated code is committed.

**S11-02: Own-team capabilities** (FR-112). `libs/authorization`, `services/operations`.
- AC: 1. A leader of team 2 is refused on team 3 and in another incident. 2. After check-out, replacement, or removal, the commands are refused. 3. Tests with no role name in production code.

**S11-03: Answer an assignment from the field** (FR-404). `services/operations`, `apps/field-web`.
- AC: the AC of FR-404 for an individual and for a team answered by its leader; the simulated respondent path is unchanged.

**S11-04: Team roster** (FR-316, OQ-175). ADR first, then `services`, `apps/field-web`.
- AC: 1. Only the leader's own team. 2. State, communication status, in distress, last position, and time since update. 3. Stale data is shown as stale (NFR-401).

**S11-05: Approve into the team** (FR-305 AC 4, FR-316 AC 2, OQ-176). `services/operations`, `apps/field-web`.
- AC: 1. The leader sees pending Casual requests. 2. Approval gives state Joined in the leader's team. 3. A request already decided returns a conflict.

**S11-06: End-to-end scenario and runbook.** `tests/e2e`, `tools/demo`, `docs/runbooks`.
- AC: 1. A nightly scenario covers S11-03 to S11-05 on Compose. 2. A one-page runbook.

*Cut line.*

**S11-07: Distribute the team's task** (FR-405, OQ-177).

## 5. Out of Scope

A native mobile app, Web Push, team invitations from the field (FR-310), and the ICD-001 items of OQ-091, OQ-167, and OQ-200.

## 6. Open from Sprint 10 (need the Product Owner's devices)

S10-08 (iPhone Run 3), and therefore S10-09 (b); S10-15 (native spike); the FPS run of #275; the latency run on the reference Compose host (#172, #215).

## 7. Result (2026-12-26)

All seven tasks (#374 to #380) are merged into `main`, including S11-07 below the cut line. The goals of §1 are met in the backend and the field web app, checked by automated tests; none of it was tried by hand on a phone. A review of this section found that the roster showed only some of the overlay statuses of FR-316; PR #399 added Battery critical and Low accuracy.

**Evidence.** On `main`: [nightly incidents run](https://github.com/yossiii050/Search-Rescue-Scanning-System/actions/runs/51997081178) (Sprint 5, Sprint 7, and Sprint 11 scenarios) and [security run](https://github.com/yossiii050/Search-Rescue-Scanning-System/actions/runs/51997083301) at `804d23a`; [fault run](https://github.com/yossiii050/Search-Rescue-Scanning-System/actions/runs/51984922076) at `065f52a` (the only change between the two commits, PR #397, touched tests, the demo tool, and docs). The S11-07 distribution and PR #399 are covered by the `operations` and field-web tests and the PR checks, not by these end-to-end runs.

The first nightly run with the Sprint 7 and Sprint 11 steps failed; PR #397 fixed it (test code and the demo tool only).

**For the Product Owner:**

- Review ADR-0028 (team roster read model; its rule 1 was amended the same day, in PR #399, rather than superseded) and ADR-0029 (team task distribution), and the ICD-004 revision, all accepted by delegation.
- Confirm OQ-209: the roster's `inDistress` is `Sensitive` and is an exception in the FR-1006 schema scan.
- Open questions from this sprint: OQ-206, OQ-208, OQ-209, OQ-210, and OQ-207 from the Sprint 7 end-to-end task (#322) done alongside: its demo warnings of steps 10 to 12 take about 10 minutes.

**Still open:**

- #385: a Lost contact alert carries the last position (ADR-0028), but `hasPhone` stays false: no phone data exists.
- OQ-210: the web field client reports no battery level, so Battery critical does not appear for a member who uses it (FR-510).
- [sprint-11-demo](../runbooks/sprint-11-demo.md) was written from the code and not walked through on phones.
- The Sprint 10 items of §6.

