# Sprint 6: Participation, Teams, and Tasking

| Field   | Value                                                                                                                                                                                                                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Version | v1.0 (planned by the architect on the Product Owner's delegation, 2026-11-28; every decision in §3 may be reopened at the Sprint 6 review)                                                                                                                                                       |
| Date    | 2026-11-28                                                                                                                                                                                                                                                                                       |
| Related | `docs/backlog/epics.md` §3 (E8, E9, E5, E11), `docs/backlog/sprint-05.md`, ADR-0002, ADR-0013, ADR-0015, ADR-0018, ADR-0021; ADR-0024 (new); ICD-004 v0.5, ICD-002 v0.7; FR-211 AC 1, FR-212 AC 2–3, FR-302, FR-305–315, FR-318, FR-319, FR-401–412, FR-601 AC 1, FR-608, FR-612, FR-709, FR-902 |

## 1. Sprint Goal

An Incident Commander organizes and directs a simulated search from the C2. Casual simulated searchers wait for approval and are approved or rejected; teams are created, Team Leaders appointed, and searchers invited or moved between teams. The commander draws an area task on the map, assigns it to a team or an independent searcher, and watches the simulated field accept it, scan inside the task area, and report an outcome with the task's coverage %. The task queue shows what needs attention (unassigned, rejected, assignee left, partial outcome, reported). Searchers can be released or removed; a removed searcher stays on the accountability list until marked accounted for. Ending the search closes or suspends every task. Every change appears in the event log.

Path: C2 → `edge-gateway` → `operations` (Participation & Teams, Tasking) → `sar.operations.*` → `coverage` (task statistics) and `realtime-gateway` → C2; the simulator answers as the field through the same `operations` API.

## 2. Status at Planning (repository `main` at `4970ffc`, 2026-11-28)

- Sprint 5: all tasks S5-00 to S5-21 merged to `main` through `integration/sprint-05` (PR #212). Open items carried into this sprint (§7.0): S5-00 AC 1 (NFR-105 not re-measured on the reference host, `docs/performance/coverage-latency.md` §1.5) and S3-17 (#104, end-to-end coverage resilience tests, no commit found).
- Sprint 4 and Sprint 5 reviews and retros have not been held. They are held together with the Sprint 6 review.
- **GitHub Actions is not running** since 2026-11-26 evening: every job ends with "recent account payments have failed or your spending limit needs to be increased". The last green CI on `main` is 2026-11-26 18:28. Sprint 5 was merged without CI. See D11.
- Sprint 5 issues #173–#192 (except #172) are still open because their PRs were merged into the integration branch; they are closed in S6-00.
- Open questions: none open; OQ-018, OQ-026 (DD-14) and OQ-029 (DD-3b) stay deferred.

## 3. Planning Decisions

The Product Owner delegated every decision of this sprint to the architect and asked for a run without questions (2026-11-28). Rows marked **PO** are Product Owner-level choices, decided as proposed.

### 3.1 Sprint decisions

| #            | Decision                                                                                     | Options                                                                                                                                                                                                    | Decision taken                                                                                                                                                                                                                                                                                              | Why                                                                                |
| ------------ | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| D1           | **Aggregates and modules**                                                                   | A. Team and Task aggregates, assignments inside Task. B. Assignment as its own aggregate.                                                                                                                  | **A.** ADR-0024 rules 1, 2, 10. New Tasking module in `operations`.                                                                                                                                                                                                                                         | One version token per task covers assignment races (FR-403 AC 3).                  |
| D2 (**PO**)  | **Field side before the mobile app**                                                         | A. Simulator answers invitations, assignments, and outcomes through REST endpoints usable later by the mobile app. B. Wait for the field hub.                                                              | **A.** ADR-0024 rule 15.                                                                                                                                                                                                                                                                                    | The task lifecycle is demoable now; no throwaway endpoints.                        |
| D3           | **Team task without Team Leader distribution**                                               | A. Every member of an assigned team works on the task until FR-405 exists. B. Nobody until the Team Leader distributes.                                                                                    | **A.** ADR-0024 rule 12.                                                                                                                                                                                                                                                                                    | B leaves team tasks without coverage attribution in this sprint.                   |
| D4           | **Task state**                                                                               | A. Derived from assignments after each change. B. Stored and moved by explicit commands.                                                                                                                   | **A.** ADR-0024 rule 11. Only close and suspend are explicit.                                                                                                                                                                                                                                               | FR-407 AC 1–2 describe derived transitions.                                        |
| D5           | **Per-task coverage**                                                                        | A. `coverage` consumes `task-upserted`; per-task stats from all coverage. B. Only the assignees' coverage.                                                                                                 | **A.** ADR-0024 rule 17, as ADR-0018 rule 11 for the search area.                                                                                                                                                                                                                                           | "Overlap counted once" and an honest area-swept number regardless of who swept it. |
| D6           | **Outcome coverage %**                                                                       | A. `operations` keeps a read model of coverage task stats. B. Synchronous call to `coverage`.                                                                                                              | **A.** ADR-0024 rule 14, ICD-004 §2.10.                                                                                                                                                                                                                                                                     | ADR-0002 rule 2 (no synchronous calls).                                            |
| D7 (**PO**)  | **Notifications and alerts named in FR-310, FR-313, FR-314, FR-318, FR-404, FR-408, FR-412** | A. Sprint 7 (alerts and downlink), as hooks in the same transactions; log entries now. B. Now.                                                                                                             | **A.** ADR-0024 rule 18. The FR-314 Warning alert and communication-based leader detection also move to Sprint 7.                                                                                                                                                                                           | Alerts and downlink delivery are Sprint 7's subject.                               |
| D8           | **Qualifications on the broadcast**                                                          | A. `ParticipantSummary.qualifications` (codes, Int). B. Details endpoint only.                                                                                                                             | **A.** ICD-002 v0.7 §5.4.                                                                                                                                                                                                                                                                                   | FR-308 AC 2 filter needs them in the list; codes are not personal data.            |
| D9           | **Accounted-for capability**                                                                 | `participants.remove` / a new capability.                                                                                                                                                                  | **`participants.remove`.** No new capability (Appendix A unchanged).                                                                                                                                                                                                                                        | The same roles remove and account.                                                 |
| D10          | **Lane split**                                                                               | —                                                                                                                                                                                                          | Claude Code: contracts, backend, gateways, simulator, demo, backend E2E. Antigravity: all C2 work, C2 end-to-end specs, runbook. The only cross-lane input is the contracts task S6-01, scheduled first; the C2 lane starts with tasks that need no new contract (§8).                                      | Independent overnight execution (§8).                                              |
| D11 (**PO**) | **CI unavailable (billing)**                                                                 | A. Keep "CI is green" and block. B. Until GitHub Actions runs again, "CI is green" is replaced by a local run of the CI-equivalent commands, with the summary pasted in the PR and the label `ci-pending`. | **B.** Temporary. The Product Owner restores billing; CI is then re-run on the integration PR before merging to `main`.                                                                                                                                                                                     | Nothing could be merged otherwise.                                                 |
| D12 (**PO**) | **Overnight merge policy**                                                                   | —                                                                                                                                                                                                          | Task PRs target `integration/sprint-06`. After the `reviewer` subagent passes and local checks are green, the lane agent merges its own task PR into `integration/sprint-06` (merge commit, no squash). Nothing is merged into `main`: one PR `integration/sprint-06` → `main` waits for the Product Owner. | The Product Owner asked for PRs ready in the morning, without questions.           |

### 3.2 Open questions

None open. New questions found during the run are added to `docs/open-questions.md` with the agent's interim choice; the agent proceeds with the interim choice and lists it in the PR (no waiting, §8.1 rule 6).

## 4. Planning Deliverables (on `integration/sprint-06`, before any S6 task starts)

- **P-1:** ADR-0024 _Teams and tasking model_ (Proposed); ADR index.
- **P-2:** ICD-004 v0.5, ICD-002 v0.7, ICD README.
- **P-3:** `architecture.md` v0.9.6 (§6.2, §14 DD-4b), `epics.md` (Sprint 6 row), `AGENTS.md` current-work pointer, this file. `srs.md` unchanged.

## 5. Demo Script

1. `docker compose --profile full up`; log in as Incident Commander; open an Exercise incident (Sprint 5 flow).
2. Start the Sprint 6 simulator scenario (`tools/demo`, S6-11): 8 simulated searchers, 2 `tl-qualified` (one with `medical`), 3 `trained`, 3 `casual`.
3. The participant list shows 3 Casual searchers in Pending approval; approve two, reject one with a reason. Filter by qualification `medical`.
4. Create teams "Alpha" and "Bravo"; appoint a TL-qualified leader to each; invite the two approved Casual searchers to Alpha; the simulator accepts and they become Joined. Move one Trained searcher into Bravo.
5. Draw an area task on the map ("North ridge"), sweep width 30 m, partly outside the search area (warning shown); it appears in the queue as unassigned.
6. Assign it to Alpha. The simulator accepts; members scan inside the task area; the task goes Accepted → In progress; the task area shows a live coverage %.
7. Assign a second task to an independent Trained searcher; the simulator rejects it with a reason; it returns to the queue as rejected. Try to assign a task to a Casual searcher: rejected.
8. Alpha reports Partially completed with a reason; the task shows Reported with the coverage % at report time and is in the queue as partial outcome; close it.
9. Remove a searcher: it stays on the accountability list until marked accounted for with a note. Release another. Check out the only searcher of an assigned task: the task returns to the queue as assignee left.
10. Check out Alpha's leader: Alpha shows "no leader"; set it to "supervised by C2".
11. End the search: every remaining task is suspended; the event log shows every step of the demo.

## 6. Out of Scope

Field notifications and alerts (D7); communication-based leader-loss detection; Team Leader app functions (FR-305 AC 4, FR-316, FR-405, FR-406); device purge (FR-319 AC 1); join by real users (FR-301–304, FR-320); line and point task creation in the UI (FR-402 AC 1).

## 7. Tasks

Every task: owner module, AC, dependencies. Tests are part of every task (Definition of Done). "Lane" is in §8.

### 7.0 Carry-over and housekeeping

**S6-00: Sprint 5 close-out and Sprint 6 issues.** Issue #214. Owner: repository (no code).
Close issues #173–#192 except #172 with a comment linking PR #212. Create one GitHub issue per S6 task of this file (title `S6-NN: <title>`, body = the task text, labels `type:task`, `sprint-06`, `lane:claude-code` or `lane:antigravity`). Add the issue numbers to §7 of this file in one commit on `integration/sprint-06`.

- AC: 1. Only #172, #104, #14 remain open from earlier sprints. 2. Every S6 task has exactly one issue.
- Dependencies: P-1 to P-3.

**S6-10: NFR-105 re-measurement and S3-17.** Issue #215. Owner: `services/coverage`, `tests/e2e`.
Re-run `apps/c2-web/scripts/measure-coverage-latency.ts` at 50 searchers on the Compose stack and replace the table of `docs/performance/coverage-latency.md` §3; close #172 if p95 ≤ 5 s, otherwise record the result as a new open question. Implement S3-17 (#104) with its original scope and AC.

- AC: 1. S5-00 AC 1 is measured and recorded. 2. S3-17 AC as in `sprint-03.md`. 3. If Docker is not available in the session, the task PR states it and the task stays open (no invented numbers).
- Dependencies: none.

### 7.1 Contracts

**S6-01: Contract specs for ICD-004 v0.5 and ICD-002 v0.7.** Issue #216. Owner: `contracts`, `packages/contracts`, `libs/contracts`.
Extend `operations.v1.yaml`, `bus-operations.v1.yaml`, `c2-realtime.v1.yaml`, `operations.schema.json`, `c2.schema.json`; regenerate TS and .NET code; add `x-classification` to every property; examples for every new schema.

- AC: 1. All specs pass lint, classification, and breaking-change checks (all changes additive). 2. Valid and `.invalid` examples for `Team`, `Task`, `Assignment`, every new request, including a task with LineString and Point geometry and one without geometry (FR-402 AC 2), an `area-scan` task request without geometry is valid at schema level (rejected by the service), and an outcome without `reason`. 3. Generated TS and .NET code compile and are committed. 4. Merged into `integration/sprint-06` before any other S6 task of either lane that uses the new contracts (§8 gate).
- Dependencies: P-2.

### 7.2 `operations`

**S6-02: Participation management.** Issue #217. Owner: `services/operations` (Participation & Teams).
ICD-004 §1.3 (trust level, qualifications), §1.4 (team rule), §1.14; accountability changes of §1.11; `participation-upserted` new fields; log types.

- AC: 1. A `casual` simulated participation starts in `pending-approval`; approval → `awaiting-team`; rejection → `rejected` with reason in the log (FR-305 AC 1–3, AC 5). 2. Every FR-307 AC 1 transition is allowed and every other is rejected (table test, FR-307 AC 2). 3. A `casual` participation without a team cannot start scanning (FR-311 AC 1, FR-306 AC 1). 4. Release → `checked-out` with `endReason = released`, logged with the actor (FR-318 AC 2). 5. Removal → `removed`, `endedAt` set, telemetry rejects later reports (integration test with `telemetry`, FR-319 AC 2), stays on the accountability list until accounted for with a note (FR-212 AC 2). 6. Stale `expectedVersion` rejected (FR-709). 7. Every command writes its log entry in the same transaction (FR-902).
- Dependencies: S6-01.

**S6-03: Teams.** Issue #218. Owner: `services/operations` (Participation & Teams).
ICD-004 §1.15; ADR-0024 rules 2–6; `team-upserted`; teams in the operations snapshot; log types.

- AC: 1. FR-309 AC 1–2. 2. FR-310 AC 1, 2, 4 (invitation answered through the simulated respondent path). 3. FR-311 AC 3. 4. FR-313: direct move, recorded coverage keeps its attribution (with S6-06). 5. FR-314 AC 2–4 minus the alert: leader checked out, released, removed, or moved out sets `leaderMissingSince`; appointing or `supervisionMode = c2` clears it. 6. FR-315 data: the snapshot holds every team, members derivable from `teamId`. 7. Team name unique per incident.
- Dependencies: S6-02.

**S6-04: Tasks.** Issue #219. Owner: `services/operations` (new Tasking module).
ICD-004 §1.16; catalogs `taskTypes`, `taskSweepWidthM`; geometry validation with NetTopologySuite; `task-upserted`; tasks in the snapshot; log types; architecture test for the new module.

- AC: 1. FR-401 AC 1–4 (self-intersection and zero area rejected; default and range of sweep width; beyond-search-area flag). 2. FR-402 AC 1–2 (contract tests accept LineString, Point, none; the service rejects non-Polygon `area-scan`). 3. FR-410 AC 3 (each change logged). 4. Tasks rejected while demobilizing (FR-211 AC 3). 5. Close only from `reported`; suspend from any non-terminal state; closed and suspended reject new assignments (FR-412 AC 1). 6. Architecture test: Tasking reads participations and teams only through the public interface.
- Dependencies: S6-01.

**S6-05: Assignments, lifecycle, queue, end-search hook.** Issue #220. Owner: `services/operations` (Tasking, Participation & Teams).
ICD-004 §1.17, §1.11 end-search hook, §2.10 coverage consumer; ADR-0024 rules 10–16.

- AC: 1. FR-403 AC 1–4, including `waiting` for a busy assignee and its promotion when the current assignment ends. 2. FR-404 AC 1–2 through the simulated respondent path. 3. FR-407 AC 1–4 (derived state table test, including sticky in-progress). 4. FR-408 AC 1–2 (`coveredPct` from the coverage read model; absent when unknown). 5. FR-409 AC 1–2 (every queue reason produced by a test). 6. FR-411 AC 1. 7. FR-211 AC 1: end search closes reported tasks and suspends the others in one transaction. 8. `taskId` set and cleared on working participations (team members included) with `participation-upserted` in the same transaction.
- Dependencies: S6-03, S6-04.

### 7.3 `coverage`

**S6-06: Task sweep width, attribution, and per-task statistics.** Issue #221. Owner: `services/coverage`.
ADR-0024 rule 17: consume `task-upserted`; task geometry and sweep-width history; `teamId`/`taskId` history from `participation-upserted`; per-task `coveredPct` and `lowAccuracySharePct` in `CoverageStats.tasks`.

- AC: 1. A segment of a participation working on a task uses the task sweep width in effect at the segment start (FR-601 AC 1, FR-612 AC 1). 2. Items carry `teamId` and `taskId` of the segment start; a later move does not change recorded items (FR-313 AC 2). 3. Per-task stats count overlap once and match a hand-computed fixture within tolerance (FR-608). 4. A re-tasked area changes the stats denominator, not recorded items (FR-410 AC 2). 5. FR-607 property tests, the ADR-0020 tests, and the S5-00 geometry-equality test still pass. 6. Task stats are present in the coverage snapshot and in `coverage.updated.v1`.
- Dependencies: S6-01.

### 7.4 Gateways and simulator

**S6-07: `realtime-gateway`: team and task messages.** Issue #222. Owner: `services/realtime-gateway`.
Forward `team-upserted` → `team.upserted.v1`, `task-upserted` → `task.upserted.v1`; new `ParticipantSummary` fields (ICD-002 v0.7).

- AC: 1. Messages reach a `c2.view` subscriber within NFR-104 (integration test). 2. `userId`, `collectionWindows`, `accountedFor.note`, `phone` never appear on the hub (NFR-702 test). 3. Sequencing and resync unchanged (existing tests).
- Dependencies: S6-01.

**S6-08: `edge-gateway`: routes.** Issue #223. Owner: `edge-gateway`.
Routes for every v0.5 endpoint of ICD-004 §1.1.

- AC: 1. Each route reaches `operations` with the bearer token (route test). 2. Unknown paths stay `404`.
- Dependencies: S6-01.

**S6-09: Simulator as the field.** Issue #224. Owner: `simulator`.
Personas with trust level and qualifications; auto-answer invitations and assignments (configurable accept or reject probability and delay); a participation working on a task area-scans inside the task polygon (lane model of Sprint 3 clipped to the task polygon); report an outcome (configurable) after a configured coverage or time; optional check-out during a task (FR-411 scenario). All location input through the scanner interface (ADR-0011).

- AC: 1. Demo steps 2–10 can be driven by a scenario file. 2. Answers use only ICD-004 endpoints with the simulator's client credentials. 3. Deterministic with a fixed seed (test). 4. No location input bypasses the scanner abstraction (architecture test).
- Dependencies: S6-05.

### 7.5 C2 (`apps/c2-web`)

All C2 tasks follow `docs/conventions/c2-web.md`; UI text only from `packages/i18n` in Hebrew and English (ADR-0017); capabilities, never role names (ADR-0013); only `map-rendering` imports MapLibre or deck.gl. Tests use fixtures built from the contract examples (no running backend needed).

**S6-20: Map polygon drawing and editing tool.** Issue #225. Owner: `map-rendering`, `shared/ui-state`.
Generic draw-and-edit of one polygon (add vertices, drag vertices, close, cancel, keyboard escape), exposed through the `map-rendering` public index as a mode with a callback that returns GeoJSON; client-side preview validation (self-intersection, zero area) using a small geometry helper outside `map-rendering`.

- AC: 1. A drawn polygon is returned as valid GeoJSON `[lon, lat]`. 2. Self-intersecting and zero-area drafts show an inline error and cannot be confirmed. 3. Editing an existing polygon returns the modified geometry. 4. Unit and component tests; no new contract needed.
- Dependencies: none.

**S6-21: Participant list.** Issue #226. Owner: `panels` (or a new `participants` feature).
FR-308 with the fields already in ICD-002 v0.6 (name, state, overlay statuses, trust level, team id placeholder, time since last update from the telemetry stream), filters by state, simulated marker, Awaiting-team group (FR-306 AC 3); selecting a row focuses the participant on the map.

- AC: 1. FR-308 AC 1, AC 3. 2. Filter by state. 3. Awaiting-team participants are a distinct group. 4. Component tests with fixtures.
- Dependencies: none (qualifications filter and team names are added in S6-23).

**S6-22: Incident state: teams, tasks, new participant fields.** Issue #227. Owner: `incident-state`, `live-feed`.
Store `teams` and `tasks` from the operations snapshot, apply `team.upserted.v1` and `task.upserted.v1` by version, new `ParticipantSummary` fields, per-task stats from `CoverageStats.tasks`; selectors (members by team, task queue, tasks by state); mock fixture extended.

- AC: 1. Snapshot plus live messages converge (unit tests in the style of `apply.test.ts`). 2. Older versions are ignored. 3. Selectors for members per team and the queue. 4. Resync reloads teams and tasks.
- Dependencies: S6-01 (gate).

**S6-23: Participant actions and accountability.** Issue #228. Owner: `panels`, `incidents` (accountability), `commands`.
Qualification filter (FR-308 AC 2), team column; approve, reject (optional reason), release, remove (confirmation, optional reason) behind their capabilities; accountability panel shows team, removed participants, and "mark accounted for" with mandatory note.

- AC: 1. FR-308 AC 2. 2. FR-305 C2 part (AC 2–3, AC 5), FR-318, FR-319 from the C2 (commands called with `expectedVersion`; version conflict shown per FR-709). 3. FR-212 AC 2–3 (team; phone stays "—"). 4. Actions hidden without the capability.
- Dependencies: S6-22.

**S6-24: Teams panel.** Issue #229. Owner: new `teams` feature.
FR-315 overview (leader, members, states, current task); create and rename team; appoint or replace leader (TL-qualified only, explicit replacement confirmation); invite (shows pending invitations); move a member between teams or out (blocked for scanning or paused Casual with an explanation); leaderless indication and "supervised by C2".

- AC: 1. FR-309 AC 1–2 in the UI. 2. FR-310 AC 1, 4 (C2 side). 3. FR-311 AC 3. 4. FR-313 (C2 side). 5. FR-314 AC 3 (C2 side). 6. FR-315 AC 1.
- Dependencies: S6-22.

**S6-25: Tasks: create, map layer, details, re-task.** Issue #230. Owner: new `tasks` feature, `map-layers`, `map-rendering` (layer only).
Create an area task with the S6-20 tool (name, sweep width with range from catalogs, instructions; beyond-search-area warning); task-area layer colored by state with per-task coverage %; task details panel; edit area, sweep width, instructions (FR-410).

- AC: 1. FR-401 AC 1–4 from the C2 (server errors mapped to i18n messages). 2. FR-402 AC 1 (only Area scan offered). 3. FR-410 (C2 side). 4. Per-task coverage % shown on the map and in the panel (FR-608).
- Dependencies: S6-20, S6-22.

**S6-26: Task queue and assignments.** Issue #231. Owner: `tasks`.
Queue (FR-409) with reason and time in queue; assign to a team or an independent participant (Casual not offered; server rejection mapped); waiting and offered states shown; cancel assignment (reassignment, FR-410); close and suspend (FR-412); outcomes with reason and coverage % at report.

- AC: 1. FR-409 AC 1–2. 2. FR-403 AC 1–4 (C2 side, stale assignment shown per FR-709). 3. FR-408 display. 4. FR-411 reason shown. 5. FR-412 AC 1, AC 3.
- Dependencies: S6-25.

**S6-27: Event log formatting and i18n.** Issue #232. Owner: `event-log`, `packages/i18n`.
Formatting for every log type of ICD-004 v0.5 §6; every new reason code of ICD-004 §1.14–§1.17 and catalog code (`area-scan`, queue reasons, outcomes, end reasons) in Hebrew and English.

- AC: 1. Every new log type has a formatter test. 2. i18n completeness test covers the new codes in both languages. 3. Unknown codes are shown as is.
- Dependencies: S6-22.

**S6-28: C2 end-to-end specs and demo runbook.** Issue #233. Owner: `tests/e2e`, `docs/runbooks`.
Playwright specs for demo steps 3–11 against the full stack; `docs/runbooks/sprint-06-demo.md`.

- AC: 1. Specs committed and passing when run against `integration/sprint-06` with the backend tasks merged; if the backend tasks are not merged yet when this task runs, the PR states which specs could not be run. 2. Runbook follows the demo script of §5.
- Dependencies: S6-23 to S6-27.

### 7.6 Integration

**S6-11: Compose, demo scenario, backend end-to-end tests.** Issue #234. Owner: `deploy/compose`, `tools/demo`, `tests/e2e`.
Sprint 6 scenario file and script (demo steps 2–11 without the browser); API-level end-to-end tests for approval, teams, task lifecycle, queue reasons, removal and accountability, end search.

- AC: 1. `docker compose --profile full up` plus the scenario reproduces demo steps 2–11 (log entries checked). 2. API end-to-end tests pass locally (D11).
- Dependencies: S6-02 to S6-09.

**S6-12: Integration PR to `main`.** Issue #235. Owner: Claude Code lane.
When both lanes are finished (or at the end of the run), open one PR `integration/sprint-06` → `main` with: list of merged task PRs, AC status per task, local check results, open items, and new open questions. Do not merge.

- AC: 1. The PR exists and its description is complete and honest about skipped or failed checks.
- Dependencies: every other S6 task (runs with what exists at the end of the run).

## 8. Execution Lanes

| Lane          | Tasks, in order                                                                                                                                                               |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code   | S6-00 → S6-01 (gate) → S6-02 → S6-03 → S6-04 → S6-05 → S6-06 → S6-07 → S6-08 → S6-09 → S6-11 → S6-10 → S6-12                                                                  |
| Antigravity   | S6-20 → S6-21 → (gate: S6-01 merged) → S6-22 → S6-23 → S6-24 → S6-25 → S6-26 → S6-27 → S6-28                                                                                  |
| Product Owner | Restore GitHub Actions billing; review the integration PR and the delegated decisions (§3); Sprint 4, 5, and 6 reviews and retro; K-tasks; S1-13 mobile spike before Sprint 8 |

The lanes share no files except `packages/i18n` (C2 lane only adds strings), `docs/open-questions.md` (append only), and the generated contract code (written only by S6-01). The C2 lane never needs a running backend: it tests against fixtures from the contract examples.

### 8.1 Overnight run rules (both lanes)

1. Work in the order above, one task at a time. Before each task: `git fetch origin`, branch `task/<issue>-<slug>` from `origin/integration/sprint-06`.
2. Follow `AGENTS.md` (contract-first, module boundaries, tests per AC, formatting, commit messages with task ID and FR/NFR IDs).
3. Local checks replace CI (D11): run the CI-equivalent commands of the touched areas (`npm run format:check && npm run lint && npm test && npm run build` for TS; `dotnet build && dotnet test` for the touched .NET solutions; contract checks for S6-01), paste the summary in the PR, label `ci-pending`.
4. PR against `integration/sprint-06` with the PR template; review by the Claude Code `reviewer` subagent (Antigravity: run the review checklist of `.claude/agents/reviewer.md` yourself and paste the result); fix findings; then merge your own PR into `integration/sprint-06` with a merge commit (D12). If the merge conflicts in a file outside your lane, do not resolve it: leave the PR open, note it, and continue with the next task whose dependencies are met.
5. Never push to `main`, never force-push, never delete branches, never bypass hooks.
6. Do not stop to ask the Product Owner. When something is ambiguous, add an open question with your interim choice, follow the interim choice, and list it in the PR.
7. The gate: before S6-22, check `git log origin/integration/sprint-06 --grep "S6-01"`. If S6-01 is not merged yet, wait (re-check every 10 minutes, up to 3 hours); while waiting, do nothing outside your lane. If it is still missing after 3 hours, stop and report.
8. A task whose AC cannot be met (for example Docker missing) is reported as such in its PR and not merged; continue with the next task whose dependencies are met.
9. At the end, write a short run report as a comment on the integration PR (Claude Code) or as the last PR description (Antigravity): done, not done, open questions.

## 9. Risks and Notes

- **Sprint size.** 21 tasks. Cut line, in order: S6-10 (carry-over, independent), S6-28 runbook part, the drag editing of S6-20 (draw only), S6-27 formatting beyond the generic fallback. The goal does not depend on them.
- **CI billing (D11).** Local checks are weaker than CI (no clean runner). The integration PR must get a full CI run after billing is restored, before merging to `main`.
- **Derived task state** is the most error-prone part; S6-05 AC 3 requires a table test over all assignment combinations.
- **Coverage changes** touch the engine stabilized in Sprints 3–5 (S6-06 AC 5 keeps the regression tests).
- **Integration branch conflicts** between lanes are limited to `packages/i18n` and `docs/open-questions.md` (append-only).

## 10. Dependency Overview

```mermaid
flowchart LR
  P[P-1..P-3 Planning docs] --> S600[S6-00 Issues]
  P --> S601[S6-01 Contracts - gate]
  S601 --> S602[S6-02 Participation] --> S603[S6-03 Teams] --> S605[S6-05 Assignments]
  S601 --> S604[S6-04 Tasks] --> S605
  S601 --> S606[S6-06 Coverage per task]
  S601 --> S607[S6-07 Realtime gateway]
  S601 --> S608[S6-08 Edge gateway]
  S605 --> S609[S6-09 Simulator] --> S611[S6-11 Demo + API E2E]
  S610[S6-10 NFR-105 + S3-17]
  S620[S6-20 Draw tool] --> S625
  S621[S6-21 Participant list]
  S601 --> S622[S6-22 Incident state] --> S623[S6-23 Participant actions]
  S622 --> S624[S6-24 Teams panel]
  S622 --> S625[S6-25 Tasks] --> S626[S6-26 Queue + assignments]
  S622 --> S627[S6-27 Log + i18n]
  S623 & S624 & S626 & S627 --> S628[S6-28 C2 E2E + runbook]
  S611 & S628 & S610 --> S612[S6-12 Integration PR]
```
