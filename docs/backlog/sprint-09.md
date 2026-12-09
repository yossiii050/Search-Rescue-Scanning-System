# Sprint 9: Green Baseline, Sprint 8 Closure, Verified Live Field Flow, Team Leader Field Actions

| Field | Value |
|---|---|
| Version | v1.0 (draft plan, 2026-12-09; every choice below was taken by the planner on the Product Owner's delegation "decide everything, the main thing is that it works in the end") |
| Date | 2026-12-09 |
| Related | `docs/backlog/sprint-08.md` (§3 D3, D5, §9), ADR-0026, ADR-0018, ICD-001, ICD-004 §1.21, OQ-063, OQ-091 to OQ-103, OQ-125 to OQ-128, OQ-130 to OQ-136, OQ-145 to OQ-158 |

## 1. Sprint Goal

The product works end to end and every check says so:

1. **Green baseline.** CI on `main` is green again (it was red before Sprint 8 and stayed red), so every later change is judged against a trusted signal.
2. **Sprint 8 is closed honestly.** What Sprint 8 left out or left untested is delivered (S8-15, the S8-10 rejection tests, the C2 contract test, the review nits).
3. **The live field flow is verified on a real iPhone** with the Product Owner (real GPS, screen lock, install to the home screen, alert sound), and the two clock problems that made the live demo fail (OQ-157, OQ-158) are fixed in code or runbook.
4. **Team Leader field actions** (FR-316, FR-305 AC 4, FR-405) on the web field client.

Cut line, last first: (4) Team Leader screens; (3) the second device run beyond the Product Owner's checklist; (2) S9-07 to S9-09; never (1) and never S9-02, S9-03.

## 2. Status at Planning (`main` at `8bfe628`, 2026-12-09)

**Merged:** the four Sprint 8 lane PRs (#341 research Run 2; #342 live M2 backend, S8-09 to S8-11; #343 field web core, S8-00 to S8-07 and S8-12/13; #344 field UI, S8-20 to S8-27). Reviewer verdicts: approve with nits, plus the #342 gaps below.

**Known state of `main` (from the Sprint 8 PR checks):**
- CI red on the same jobs before and after Sprint 8: `.NET build and test` (`Sar.Authorization.Tests.ArchitectureTests.No_production_source_file_refers_to_a_role_name_or_checks_roles`), `Node format, lint, test, build` (Prettier on `tools/demo/scenarios/sprint-07.json`; ESLint `react-hooks/refs` in `apps/c2-web/.../critical-takeover.tsx:176`), and `e2e-smoke` (`stream.resync-required.v1 was sent in a calm run`).
- `apps/c2-web/src/test/lint-rules.test.ts` times out at 5 s under load (passes alone).
- Local runs used Node 22 while some tools require Node 24.
- `dotnet` was not available to the Sprint 8 review, so the C# of #342 was read, not run.

**Gaps against Sprint 8 acceptance criteria (accepted by the Product Owner at merge, now planned):**
- S8-15 (recorded field tracks) is on no branch.
- S8-10 AC 1: no test per rejection of ICD-004 §1.21 rule 3 (`incident.not-found`, `incident.not-open`, `incident.not-accepting-joins`, `participation.already-active`, `participation.rejoin-not-allowed`) and none for the 400 validation branch. S8-10 AC 2: no contract test that a user participation appears in the C2 snapshot and live stream.
- S8-20 AC 1 and AC 3: only 4 primitives have their own tests; the gallery has no smoke test.
- `GET /v1/field/participations/{id}` uses `scan.operate`, ICD-004 says `incidents.join`; `ListFieldIncidentsAsync` has no explicit `openedAt` descending sort.

**Never verified on a real device:** the whole M2 flow, screen lock of 5 minutes, Low Power Mode, install to the home screen, alert sound (Run 2 items still pending).

## 3. Planning Decisions

| # | Decision | Why |
|---|---|---|
| D1 | The first task is a green CI baseline (S9-01). No feature work merges while a failure that existed before it is ignored. | The Product Owner's bar is "it works in the end"; a red baseline hides real regressions. |
| D2 | CI is the merge gate again (the Sprint 6 to 8 "local checks instead of CI" rule ends with this sprint's first task). Runs use Node 24 where the tools require it. | GitHub Actions ran on every Sprint 8 PR. |
| D3 | Sprint 8 gaps are fixed as tasks, not by editing the merged PRs. | Merged history stays untouched (AGENTS.md). |
| D4 | OQ-157: keep the 5-minute tolerance for a phone clock ahead of the server and write it into ICD-004 §1.21 in S9-04. OQ-158: the field app shows a clock-skew warning when `/v1/me` or a response `Date` header differs from the device clock by more than 30 s, and the runbook requires time sync on the demo PC. No change of the 60 s `report.future-time` rule (ICD-001 §5). | A wrong clock silently drops every report; the phone can detect it, the contract stays. |
| D5 | OQ-063 (warm-up fixes): decide in `coverage` only (ADR-0018), using accuracy and time since the start or the last gap; no contract change. Needs the Run 3 data (S9-06) and the Product Owner's confirmation. | Matches the Run 2 interim (OQ-133) and avoids a contract change. |
| D6 | OQ-130 (GPS accuracy readiness item): Warning stays; "Start scan" shows "GPS settling" and the first 10 s are marked. Revisit after Run 3. | Blocking would strand searchers under tree cover. |
| D7 | OQ-095 (EXERCISE strip) and OQ-096 (visual direction) are Product Owner decisions at the sprint start; the interim from Sprint 8 stays until then. | They are design intent, not engineering. |
| D8 | Carry-overs S6-11 (#234), S6-10 (#215), S5-00 (#172), S3-17 (#104) stay in the backend lane, after the baseline and closure tasks. S6U-13 to S6U-15 finish under `sprint-06-ui.md` §7. | Unchanged since Sprint 8 D5. |
| D9 | Lanes: Claude Code (core, backend, CI, docs, reviews); Antigravity (UI only); Codex (S9-04 contract-text drafts, tracks, read-only reviews). Same file-ownership table style as Sprint 8 §8; any file outside a lane's paths needs an open question first. | Sprint 8 showed ownership drift (c2-web hub-feed, package.json, knip.json). |

## 4. Tasks

### 4.1 Baseline and closure (first, Claude Code)

**S9-01: Green CI baseline.** Fix, on one branch, each pre-existing failure:
- the `ArchitectureTests` role-name failure (find the file that mentions a role name and use a capability, ADR-0013, or correct the test if it is a false positive; never weaken the test);
- Prettier for `tools/demo/scenarios/sprint-07.json`;
- the `react-hooks/refs` error in `critical-takeover.tsx` (no ref write during render);
- the `lint-rules.test.ts` 5 s timeout (raise the per-test timeout for that file only, with a reason);
- `e2e-smoke`: find why `stream.resync-required.v1` appears in a calm run and fix the cause (or the test expectation only if the contract allows it; record an open question if not clear).
AC: CI on the PR branch is green on every job; no test is skipped or weakened.

**S9-02: S8-10 test gaps.** A Theory with one case per rejection of ICD-004 §1.21 rule 3 and one for the 400 branch; a contract test that a user participation is in the C2 snapshot and the live stream (`ParticipationUpserted` carries `userId`); explicit `openedAt` descending sort in `ListFieldIncidentsAsync`; align the `GET` capability with the ICD (change the code to `incidents.join` unless it breaks a role, then record an open question). AC: the listed tests exist and pass in CI.

**S9-03: S8-15 recorded field tracks.** As specified in `sprint-08.md` §7.6 (converter, replay schema, three sample tracks, unit tests). Owner `tools/field-tracks`, `apps/field-web/fixtures/tracks/`. AC as in Sprint 8.

**S9-04: ICD revision (docs only).** Write into ICD-004 §1.21 and ICD-001 the decisions already taken: OQ-157 clock tolerance, OQ-125 permissive payload note, OQ-126 to OQ-128 interims, OQ-091 to OQ-094 (follow-up text, cancel join, alert copies, check-out after removal), OQ-145 (single message versus whole downlink). Additive only (ADR-0004). Mark the matching open questions Resolved. AC: each listed OQ is resolved or has a stated reason to stay open.

**S9-05: Field UI review items (Antigravity).** Own tests for `Button`, `StatusChip`, `Card`, `Checkbox`, `Checklist`, `Toast`, `Spinner`; a gallery smoke test in both directions; a Playwright bounding-box assertion for 48 px touch targets; the licence header of the vendored `mapbox-gl-rtl-text.js` kept in `vendor/README.md`; Lighthouse results recorded. AC: tests pass; the S8-27 report is complete.

**S9-06: Housekeeping and ownership record.** Close issues #311 to #322 whose work is merged; record that `apps/c2-web` `hub-feed.ts` changed in Sprint 8 (OQ-156) and add `apps/c2-web/src/features/live-feed/` to the Sprint 9 ownership table for Claude Code; add `knip.json` and `.prettierignore` to the Antigravity table or record an open question.

### 4.2 Verified live field flow

**S9-07: Clock skew warning in the field app (D4, OQ-158).** On sign-in and on each downlink, compare the server time to the device clock; above 30 s show a Warning in the readiness check and the status bar, with i18n strings (Hebrew and English) and a unit test. AC: a skewed fake clock shows the warning; a fixed clock hides it.

**S9-08: Live demo runbook and tool fixes.** `tools/demo` runbook step "sync the PC clock first"; the setup commands (OQ-151, OQ-153, OQ-154) idempotent and documented; one `npm run field-demo-setup` and `field-demo-reset` pair verified on Compose. AC: a clean machine follows the runbook and reaches M2 step 18 without manual fixes.

**S9-09: Device Run 3 (Product Owner with Claude Code).** A written checklist: real GPS cold start and standing-still (OQ-063 data), screen lock 5 minutes, Low Power Mode, install to the home screen, alert sound, SOS and finding to the C2, resume after reload. Results go to the findings document and to OQ-130 to OQ-132, OQ-063. AC: every checklist line has a result (passed, failed with note, or not tested with reason).

**S9-10: OQ-063 decision.** From S9-09 data, propose the `coverage` rule (D5) as a new ADR draft or an ADR-0018 amendment proposal (Proposed; only the Product Owner accepts). AC: a proposal with the measured numbers.

### 4.3 Team Leader field actions (below the cut line)

**S9-11: Team Leader contracts.** Check what FR-316, FR-305 AC 4 and FR-405 need from ICD-004 and ICD-001; list any missing operation as open questions before any code (rule 2). AC: a short design note and OQs, no code.

**S9-12: Team Leader screens (Antigravity, after S9-11 and its answers).** Team roster, simple assignment view, and alert copies (ADR-0025 rule 13) in `apps/field-web`, all strings in `packages/i18n`. AC: set when S9-11 closes.

### 4.4 Backend carry-overs (after S9-01 to S9-03)

S6-11 (#234), S6-10 (#215), S5-00 (#172), S3-17 (#104): scope and AC as in their issues; start only when S9-01 is merged.

## 5. Execution Lanes

| Lane | Branch | Tasks |
|---|---|---|
| Claude Code | `sprint-09/claude-code` | S9-01, S9-02, S9-04, S9-06, S9-07, S9-08, S9-10, S9-11, carry-overs |
| Antigravity | `sprint-09/antigravity` | S9-05, S9-12 |
| Codex | `sprint-09/codex` | S9-03 and optional read-only reviews |

Run rules: as Sprint 8 §8.1, with one change (D2): CI must be green before the Product Owner merges. Merge order: S9-01 first (alone), then the rest.

This run used GitHub Copilot instead of Codex for the Codex lane (orchestrator decision, 2026-12-09); Copilot takes the Codex rows of the ownership table.

### 5.1 File ownership (Sprint 9)

As Sprint 8 §8; two writers never touch the same file. Copilot takes the Codex rows.

| Path | Writer |
|---|---|
| `apps/field-web/src/core/**`, `apps/field-web/fixtures/**` (except `fixtures/tracks/**`), `apps/field-web/` root config files (`package.json`, `vite.config.ts`, `tsconfig.json`, lint configs, `public/manifest.webmanifest`, `public/sw.js`) | Claude Code |
| `apps/field-web/knip.json`, root `.prettierignore` (field-web entries only) | Antigravity |
| `apps/field-web/src/app/**`, `src/ui/**`, `src/map/**`, `src/features/**`, `apps/field-web/e2e/**`, `public/icons/**` | Antigravity |
| `apps/c2-web/src/features/live-feed/**` (including `hub-feed.ts`, changed in Sprint 8, OQ-156) | Claude Code |
| `packages/i18n/locales/*/field-codes.json` | Claude Code |
| `packages/i18n/locales/*/field-ui.json` | Antigravity |
| `deploy/**`, `scripts/**`, `docs/runbooks/**`, `docs/conventions/field-web.md`, `docs/research/**` | Claude Code |
| `services/**`, `edge-gateway/**`, `contracts/**`, `packages/contracts/**`, `packages/api-client/**`, `libs/**`, `tests/**`, `tools/demo/**` | Claude Code |
| `tools/field-tracks/**`, `apps/field-web/fixtures/tracks/**` | Copilot |
| `docs/open-questions.md` | All, append only: Claude Code OQ-160 to OQ-179, Antigravity OQ-180 to OQ-189, Copilot OQ-190 to OQ-199 |

## 6. Decisions Needed from the Product Owner

1. OQ-095: keep or remove the EXERCISE strip (versus FR-217). 2. OQ-096: confirm the visual direction (baseline B). 3. OQ-157: confirm the 5-minute clock tolerance. 4. OQ-158: confirm the warning and runbook approach (D4). 5. OQ-063: confirm the `coverage`-only approach after Run 3. 6. Time for the iPhone Run 3 (S9-09).

## 7. Risks

- **The red baseline has more behind it than known.** S9-01 may uncover real defects (for example the smoke failure); budget for it before anything else.
- **No `dotnet` in some agent environments.** C# work needs CI as the proof; reviews must say what they could not run.
- **iPhone behavior** cannot be proved by WebKit in Playwright (screen lock, GPS, sound); S9-09 is the only proof.
- **Team Leader scope is unclear until S9-11.** It is the first item cut.
