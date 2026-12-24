# Sprint 10: Trusted Green, Verified on the iPhone, Open Ends Closed

| Field | Value |
|---|---|
| Version | v1.0 (draft plan, 2026-12-24; choices marked "planner" were taken on the Product Owner's delegation of 2026-12-24, "decide everything else yourself") |
| Date | 2026-12-24 |
| Related | `docs/backlog/sprint-09.md`, PR #346 and its review, ADR-0012, ADR-0018, ADR-0026, ADR-0027 (Proposed), ICD-001 §2.3, ICD-002 §1, OQ-053, OQ-063, OQ-095, OQ-160, OQ-162, OQ-173, OQ-179, OQ-190, OQ-200 |

## 1. Sprint Goal

1. **Trusted green.** Every CI job and all three nightly e2e runs pass on `main`, with no test skipped or weakened. The Sprint 9 code is then proven by CI for the first time.
2. **Verified on the iPhone.** The Product Owner walks outside with the real iPhone, the walk appears live in the C2, and every line of the Run 3 checklist has a result.
3. **Open ends closed.** The PR #346 review findings are fixed, the stranded Sprint 6-UI work reaches `main`, and the old backend tasks are measured or finished.

**Demo:** a live outdoor walk with the iPhone (position, coverage, SOS, finding) on the C2 map, next to a green CI page.

**Cut line, last first:** (5) the native app spike S10-15; (4) backend carry-overs S10-11 to S10-14; (3) S10-10; (2) S10-06, S10-07, S10-09. Never cut: S10-01 to S10-05 and S10-08.

## 2. Status at Planning (`main` at `4cd0db1`, 2026-12-24)

**Merged:** PR #346 (Sprint 9), by the Product Owner, with red CI and a review verdict of "request changes". The findings are tasks here (D2).

**CI on PR #346 (`99e1736`):**
- 10 jobs failed: `.NET build and test`, `authorization`, `coverage`, `identity`, `operations`, `realtime-gateway`, `simulator`, `subject-vault`, `telemetry`, and `smoke`. All 10 stop at restore with `NU1903` on `Microsoft.Bcl.Cryptography` 10.0.2 (GHSA-jhxf-6qff-p2jg, CVE-2026-128145).
- The Node job, the secret scan, `c2-image`, and `live-check` passed.
- **No .NET test has run in CI on the Sprint 9 code.** The PR was its first CI run, and restore failed before the tests. More failures may be hidden behind `NU1903`.

**Nightly e2e on `main`:** the runs of 2026-12-24 (`e2e-incidents`, `e2e-security`, `e2e-faults`) fail at "Start the stack" with the same `NU1903`. On 2026-12-09, before the advisory, `e2e-faults` passed, `e2e-incidents` failed 4 tests, and `e2e-security` failed 1 (`stdout maxBuffer`). Sprint 9 changed both failing suites; those fixes are not proven yet.

**Sprint 9 tasks:**

| Task | State |
|---|---|
| S9-01 | Merged, AC **not met** (CI is not green). Continues as S10-01, S10-02 |
| S9-02 to S9-05, S9-07, S9-08, S9-11, S9-12 | Merged; not proven until S10-02. Review findings: S10-03, S10-04 |
| S9-06 | Partly done: the issues are still open (S10-07) |
| S9-09 | Checklist only; the device run was **not done** (S10-08) |
| S9-10 | ADR-0027 **Proposed**; waits for Run 3 (S10-09) |
| Carry-overs #234, #215, #172, #104 | Not started (S10-11 to S10-14) |

**Stranded work:** S6U-14 (#274) and S6U-15 (#275) are **not** on `main`. They were stacked PRs: #308 went into the branch of #307, and #307 went into `task/273-other-screens-transitions` seconds after that branch had been merged by #306, so the content stayed there. S6U-13 (#273) is on `main`.

## 3. Planning Decisions

| # | Decision | Why |
|---|---|---|
| D1 (planner) | S10-01 is alone in front. Other tasks may start at once, but nothing else merges before it: the `CI` workflow has no path filter, so its .NET job is red on every PR. | Until restore works, CI proves nothing about .NET. |
| D2 (planner) | The two code findings of the PR #346 review are fixed right after S10-01, each with a test that fails without the fix. | They are defects on `main`, and one of them would spoil Run 3 (§10 of its checklist). |
| D3 (planner) | Back to one branch and one PR per task, straight to `main`, with green CI (AGENTS.md workflow). No sprint integration branch and no stacked PRs. The temporary run rules of Sprints 6-UI, 7, and 8 do not apply. | In Sprint 9, CI first ran after 15 branches were merged. In Sprint 6-UI, stacked PRs lost S6U-14 and S6U-15. |
| D4 (planner) | `NU1903` is fixed by a patched version, never by `NoWarn`, by turning off NuGet audit, or by lowering the audit level. | A suppressed high-severity advisory is a weakened check. |
| D5 (planner) | Run 3 takes place after S10-01 to S10-04 are merged. | It must test the build we keep, with a clock warning that is right. |
| D6 (confirmed by the Product Owner, 2026-12-24) | OQ-095: the Product Owner asked to remove the EXERCISE strip and marking from the field UI everywhere ("irrelevant"). FR-217 AC 1 requires a prominent, persistent indication, and FR-217 is unchanged. The plan follows FR-217 with a compact but prominent tag instead of the strip (S10-10), and he confirmed it on 2026-12-24. | A real incident must never be mistaken for a drill, or the reverse. The other choice is his amendment of FR-217. |
| D7 (planner) | The new topic below the cut line is the native app spike (#14), not Team Leader commands. | Tracking with the screen locked is the largest unproven risk (AR-1, AR-2), and the web client cannot do it. Team Leader commands need an ICD-004 revision and FR-112 first (OQ-175 to OQ-178); they are the candidate for Sprint 11. |
| D8 (planner) | The clock fix is made in the client only. ICD-001 stays unchanged; its unclear text is recorded as OQ-200. | ICD-001 §2.3 rule 4 requires a repeated `batchId` to return the original result, so the server is right. |

## 4. Tasks

Every task gets a GitHub issue before it starts (S10-00). "CI" means every job of the PR.

### 4.0 Setup

**S10-00: Issues.** Owner: repo. Create one issue per task S10-01 to S10-10 (#348 to #357), labelled `sprint-10` with its lane. Use the existing issues for S10-11 to S10-15.
- AC: every task of this file has an open issue that links to its section.
- Dependencies: Product Owner approval of this plan.

### 4.1 Trusted green (first)

**S10-01: Fix `NU1903`.** Owner: root `Directory.Packages.props`, `libs/`.
Resolve `Microsoft.Bcl.Cryptography` to a patched version everywhere. The first patched 10.0 version is 10.0.16. The package is transitive (probably through `Microsoft.AspNetCore.Authentication.JwtBearer`; confirm with `dotnet nuget why`). Prefer a newer direct package if one brings the patched version; otherwise pin it centrally. Choose between transitive pinning and direct references by the smaller change to the resolved graph, and state the choice in the PR.
- AC: 1. `dotnet restore` of every solution and every service Docker build passes with no `NU1903`. 2. `dotnet list package --vulnerable --include-transitive` lists no high or critical package. 3. No `NoWarn`, audit setting, or `TreatWarningsAsErrors` change (D4). 4. The PR lists every package whose resolved version changed.
- Dependencies: none.

**S10-02: Everything behind it green.** Owner: CI, `tests/e2e`, and the module of each failure. Two parts: **(a)** green once, **(b)** stable and recorded.
With restore working, read every job and run the three nightly workflows on the branch (`workflow_dispatch`). Fix the cause of each failure in its own PR. If a test seems wrong, stop and record an open question; never skip, disable, or weaken it.
- AC of (a): 1. Every CI job is green on `main`. 2. `e2e-incidents`, `e2e-security`, and `e2e-faults` each pass by dispatch.
- AC of (b): 3. The three pass in two scheduled nightly runs in a row. 4. A table in the issue lists each failure, its cause, and the PR that fixed it. 5. For S9-01 to S9-08, S9-11, and S9-12, the same issue names the evidence for each Sprint 9 AC, or says that it is not met.
- Dependencies: S10-01.

**S10-03: A later hole gets its own reorder window** (PR #346 review). Owner: `services/realtime-gateway`.
In `LiveFeedPipeline.cs`, the timer is armed for the first missing sequence. When that hole fills but events after a later hole are still held, `ReleaseConsecutiveAsync` leaves the old timer running. The later hole then gets only the rest of the first window, and a false `stream.resync-required.v1` can follow. Re-arm the timer when a hole closes and another one remains.
- AC: 1. New test, failing before the fix: hole A opens at 0, hole B opens shortly before A's window ends, A fills in time, and B's missing event arrives after A's window but inside its own. All events leave in order, with no resync. 2. New test: if B never fills, exactly one resync is sent, one full window after the re-arm. 3. A redelivery or a new event after the same hole does not extend its window. 4. The existing pipeline tests pass unchanged.
- Dependencies: S10-01.

**S10-04: No false clock warning from a repeated batch** (PR #346 review). Owner: `apps/field-web/src/core`.
A retry with the same `batchId` returns the stored result, including its old `serverTime` (ICD-001 §2.3 rule 4). `ClockSkewMonitor` compares it with the clock now and warns about a skew that does not exist. Do not use `BatchResult.serverTime` when the batch was sent before; the `Date` header and the hub's `serverTime` stay valid sources (D8, OQ-200).
- AC: 1. New test, failing before the fix: the first answer is lost, the same `batchId` is retried 2 minutes later, the stored result returns, and no warning shows. 2. The same holds when the retry happens after an app reload. 3. A first-time upload with a real skew above 30 s still warns. 4. A warning that is already correct is not cleared by a replayed answer. 5. No contract, ICD, or server change.
- Note: the pending batch has no "already sent" mark today. Store one before the first send, or AC 2 cannot hold.
- Dependencies: none to start; merged before S10-08.

**S10-05: Tests that never run in CI.** Owner: `tools/field-tracks`, `.github/workflows`, `apps/field-web/e2e`.
(a) Make `tools/field-tracks` an npm workspace so that `convert.test.mjs` runs under `npm test` (OQ-190). (b) Run the field-web Playwright specs that assert behavior, `touch-targets.spec.ts` and `field-flow.spec.ts`, on WebKit in CI. The screenshot specs stay manual.
- AC: 1. The CI log shows the converter tests and both Playwright specs. 2. Proof in the PR that each job can fail: a deliberate break on a throwaway commit turns it red, and the commit is then removed. 3. `npm ci` passes with the updated lock file. 4. OQ-190 is resolved.
- Dependencies: none to start.

### 4.2 Close the open ends

**S10-06: Bring S6U-14 and S6U-15 to `main`** (#274, #275). Owner: `tests/e2e`, `apps/c2-web`, `docs/performance`, `docs/runbooks`.
New branch from `main` with the content of `task/273-other-screens-transitions`. Known conflicts: `docs/open-questions.md` and `tests/e2e/package.json`. The stranded OQ-053 (glass default, NFR-106) collides with another OQ-053 on `main`; give it the next free Sprint 10 number and update its references in `c2-ui-fps.md`.
- AC: 1. The C2 view specs, the Sprint 6-UI runbook, and the performance report are on `main`, and CI is green. 2. No open question is lost or numbered twice. 3. #274 closes only if its AC are met. #275 stays open until the Product Owner runs the FPS measurement on the reference workstation; the container numbers do not count for NFR-106.
- Dependencies: S10-02.

**S10-07: Housekeeping.** Owner: repo, `docs/`.
Check #311 to #322 and #273 against `main`, AC by AC, and close those that are met. Give OQ-169, OQ-170, and OQ-180 their missing Status and Resolution cells.
- AC: 1. Each closed issue has a comment with its evidence; an unmet AC stays open with a note. 2. Every open-question row has the seven columns filled correctly.
- Dependencies: S10-02 (b) for the evidence.

### 4.3 Verified on the iPhone

**S10-08: Device Run 3** (was S9-09). Owner: Product Owner, with Claude Code.
Before the run, Claude Code updates the checklist where it still says that S9-07 and S9-08 are not merged, and walks through the setup of the runbook, so that no time is lost outside. The Product Owner follows the [checklist](../research/2026-12-iphone-run-3-checklist-he.md) (about 2 hours, outdoors). Claude Code writes the results into the findings document.
- AC: 1. Every checklist line is passed, failed with a note, or not tested with a reason. 2. The checklist's table of numbers for OQ-063 is filled, or each empty value has a reason. 3. OQ-130 to OQ-132 are updated with the results. 4. Each failure is an issue or an open question.
- Dependencies: S10-01, S10-02 (a), S10-03, S10-04.

**S10-09: Warm-up rule** (OQ-063, ADR-0027, OQ-179). Owner: `docs/adr`, then `services/coverage`.
(a) Put the Run 3 numbers into ADR-0027 and present the choice to the Product Owner. (b) Only if he accepts it: implement it as accepted, with the tests listed in the ADR. Option A also needs his amendment of FR-605; its text, the ADR index row, and the cross-reference in ADR-0018 are committed as part of (b), after his decision.
- AC: 1. ADR-0027 holds measured values, or says which are missing. 2. No code before its status is Accepted. 3. If implemented: the ADR's tests pass, including the shuffled-arrival property tests (FR-607).
- Dependencies: S10-08; the Product Owner's decision.

**S10-10: EXERCISE tag in the field app** (D6, FR-217, OQ-095). Owner: `apps/field-web` UI.
Replace the full strip with a compact tag that is always visible in the status area of every screen of an Exercise incident. Then remove the flag that hides it.
- Two existing tests assert that no marking is shown (`src/ui/exercise-banner.test.tsx` and `src/features/onboarding/onboarding.test.tsx`). They change to the FR-217 behavior; this is an intended change, not a weakened test.
- Claude Code follows with the parts it owns: the `FIELD_FLAGS` export in `src/core/index.ts`, the two READMEs, the title and comment in `e2e/field-flow.spec.ts`, and the "fixed amber strip" text in `docs/design/field-web-direction.md`.
- AC: 1. Component tests: every Exercise incident screen shows the tag and it cannot be dismissed; sign-in and the incident list do not show it. 2. The tag uses the warning color with text and an icon, stays in view while scrolling, and is not covered by the bottom sheet. 3. Text from `packages/i18n` in Hebrew and English; contrast and accessibility checks pass. 4. Screenshots in both languages, approved by the Product Owner. 5. OQ-095 is resolved.
- Dependencies: none to start (§6 row 1 is decided).

### 4.4 Backend carry-overs (after S10-02 (a))

Scope and AC as in the issues; order as listed.

| Task | Issue | Note |
|---|---|---|
| S10-11 | #172 (S5-00) | Coverage latency at 50 searchers (NFR-105). The code change is already on `main`; only the measurement is open. Change code only if p95 is above 5 s |
| S10-12 | #215 (S6-10) | Records the same measurement; its S3-17 part is S10-13 |
| S10-13 | #104 (S3-17) | Coverage resilience tests, nightly |
| S10-14 | #234 (S6-11) | Sprint 6 demo scenario and API end-to-end tests |

The latency measurement needs the full Compose stack with Keycloak on the Product Owner's PC. If that is not available, the task stays open; no numbers are invented.

### 4.5 Below the cut line

**S10-15: Native app spike** (#14, S1-13). Owner: Product Owner, with Claude Code.
The spike app and its runbook are on `main`; no device run was done. Run it on the iPhone first: unsigned build, sideload, and a 30 to 60 minute run with the screen off (the shorter duration that the Product Owner approved in `REPORT.md`). Android follows if a phone is available.
- AC: 1. The iPhone rows of `REPORT.md` hold measured values. 2. Rows without a device stay "Not run yet", and #14 stays open for them. 3. A short recommendation for DD-6 and DD-7 is presented to the Product Owner.
- Dependencies: none.

**Out of scope:** Team Leader commands (OQ-175 to OQ-178), a React Native product app, Web Push (OQ-066), and any ICD revision (OQ-091, OQ-094, OQ-166, OQ-167, OQ-200 wait for the next one).

## 5. Execution Lanes

| Lane | Tasks, in order |
|---|---|
| Claude Code | S10-00, S10-01, S10-02, S10-03, S10-04, S10-05, S10-06, S10-07, support for S10-08, S10-09, S10-11 to S10-14 |
| Antigravity (UI) | S10-10 |
| Product Owner | Merges, the decisions of §6, S10-08, S10-15, the FPS run of #275 |

Run rules (D3): branch `task/<issue>-<slug>` from an up-to-date `main`, one PR per task, reviewed by the `reviewer` subagent, merged by the Product Owner with green CI. The only exception, until S10-02 (a) is done: after S10-01, a PR may merge while a job is red if that failure is already in the S10-02 table and `main` fails in the same way. The PR names it.

### 5.1 File ownership

Two writers never touch the same file.

| Path | Writer |
|---|---|
| `Directory.Packages.props`, `services/**`, `libs/**`, `edge-gateway/**`, `simulator/**`, `tests/**`, `tools/**`, `deploy/**`, `scripts/**`, `.github/**` | Claude Code |
| `apps/field-web/src/core/**`, `apps/field-web/e2e/**`, `apps/field-web/` root config files, root `package.json` and `package-lock.json` | Claude Code |
| `apps/field-web/src/app/**`, `src/ui/**`, `src/map/**`, `src/features/**`, `packages/i18n/locales/*/field-ui.json` | Antigravity |
| `apps/field-web/src/core/flags.ts` | Antigravity, for S10-10 only |
| `apps/field-web/README.md` | Claude Code |
| `apps/c2-web/**` | Claude Code (S10-06) |
| `docs/**` except the row below | Claude Code |
| `docs/open-questions.md` | All: planning OQ-200 to OQ-204, Claude Code OQ-205 to OQ-229, Antigravity OQ-230 to OQ-239 |

`contracts/**` and `docs/icd/**` have no writer in this sprint. In `docs/adr/**`, only ADR-0027 changes. `docs/srs.md`, `docs/adr/README.md`, and ADR-0018 change only through S10-09 (b), after the Product Owner's decision.

## 6. Decisions Needed from the Product Owner

**Status 2026-12-24:** the Product Owner approved the recommendations of rows 1 to 4. Rows 5 and 6 are open.

| # | Question | Recommendation | Blocks |
|---|---|---|---|
| 1 | **OQ-095:** an EXERCISE tag in the field app, or an amendment of FR-217 so that the field app shows no marking? | The tag (D6) | S10-10 |
| 2 | **OQ-160:** may the role-name test keep its closed list of allowed snippets (contract codes such as `team-leader-appointed`)? | Approve. The search pattern is unchanged, each entry has a reason, a stale entry fails, and a new entry needs approval | Closing S9-01 |
| 3 | **OQ-162:** are the narrower scopes of `e2e-incidents` right, and is a short delay acceptable before the subject vault refuses writes to a closed incident? | Approve both. The delay follows from ADR-0022 rule 4 (eventual consistency); closing it would need a new ADR | Closing S10-02 (b) |
| 4 | **OQ-173:** which time reference does the demo setup use, and does a wrong clock stop it? | Keep the current behavior: the Google address, replaceable by a setting, and stop above 30 s. A demo with a wrong clock loses every report | Nothing; the interim works |
| 5 | **Run 3 date** (S10-08) | The first dry day after S10-02 (a), S10-03, and S10-04 are merged | S10-08, S10-09 |
| 6 | **ADR-0027 and FR-605** (OQ-179) | Decide after Run 3 | S10-09 (b) |

## 7. Risks

- **`NU1903` hides more failures.** The Sprint 9 .NET tests have never run in CI. S10-02 has no known size, so the carry-overs are below it in the cut order.
- **The pin becomes stale.** A central pin of a transitive package must be removed when the direct packages bring a patched version. The PR adds a comment with the advisory ID next to the pin.
- **Run 3 depends on weather and on the Product Owner's time.** Everything except S10-09 can go on without it.
- **Some agent environments have no NuGet access or no `dotnet`.** CI is then the only proof, and the PR says so.
- **More PRs to merge (D3).** The Product Owner merges more often, but each PR is small and has its own CI result.
