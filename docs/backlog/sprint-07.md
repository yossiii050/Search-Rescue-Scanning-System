# Sprint 7: Alerts and Priority Channel

| Field | Value |
|---|---|
| Version | v1.0 (planned 2026-12-03 with the Product Owner; the architect decided the decisions marked "architect" on the Product Owner's delegation, and the Product Owner may reopen them at the Sprint 7 review) |
| Date | 2026-12-03 |
| Related | `docs/backlog/epics.md` §3 (E10, E11, E8 notifications), `docs/backlog/sprint-06.md` (D7, ADR-0024 rule 18), ADR-0005, ADR-0013, ADR-0014, ADR-0015, ADR-0017, ADR-0021; ADR-0025 (new); ICD-004 v0.6, ICD-002 v0.8, ICD-001 v0.3; `docs/design/ui-direction.md` v1.1 §3.9; FR-211 AC 2, FR-304 AC 4, FR-310 AC 1 and AC 3, FR-313 AC 1, FR-314, FR-318 AC 1, FR-404, FR-408 AC 3, FR-412 AC 2, FR-509, FR-510, FR-511, FR-710, FR-801–811; NFR-102, NFR-103, NFR-104, NFR-107 |

## 1. Sprint Goal

The C2 reacts to emergencies in the field, and the field gets critical messages reliably.

When a simulated searcher presses SOS:
- A pulsing red glass alert takes over the middle of every C2 screen, with a sound.
- An operator acknowledges it. The searcher stays In distress on the map until a commander resolves the SOS with a note.
- The searcher's Team Leader (simulated) gets a copy of the alert through the downlink.

The other alerts and messages:
- **Subject found:** only authorized users see it. One of them verifies or rejects it.
- **Critical finding:** appears on the map until someone handles it.
- **False alarm:** the sender cancels it, and the alert is resolved.
- **Warnings** (Lost contact, Battery critical, Team without a leader, and the rest of the catalog) wait in an Alerts panel until handled, or clear by themselves.
- **Info notifications** appear briefly as toasts.
- **Critical broadcast:** the C2 sends one ("Search ended, return to the assembly point") to all searchers or to one team, and sees pending, delivered, and acknowledged for each recipient.
- **Other incidents:** a top-bar indicator shows unacknowledged Critical alerts in incidents the user is not viewing.

Paths:
- Field to C2: simulator → `edge-gateway` → `telemetry` (priority events) → `sar.telemetry.*` → `operations` (alerts) → `realtime-gateway` → C2.
- C2 to field: C2 → `operations` (downlink queue) → `telemetry` (replica, piggyback and pull) and `realtime-gateway` (`/hubs/field` push) → simulator.

## 2. Status at Planning (repository `main` at `4b09bf9`, 2026-12-01)

**Sprint 6 and 6-UI review (short):**
- **Merged to `main`:**
  - Sprint 6: participation management, teams, tasking, and per-task coverage, with the simulated field answering as the field.
  - Sprint 6-UI: full-screen 3D C2, rail and glass panel, top bar, fly-to selection, glowing track, floating card, role badges, tails, chat dock, and the drone teaser.
- **Still open:**
  - S6U-13 (#273), S6U-14 (#274), and S6U-15 (#275). These finish **outside** this sprint (Product Owner, 2026-12-03).
  - S6-11 (#234) and S6-10 (#215).
  - Two long carry-overs: S5-00 (#172) and S3-17 (#104).
  - S1-13 (#14), the mobile spike. This is a Product Owner task before Sprint 8.
- **Retro points:**
  - The two-lane overnight run worked.
  - Local checks still replace CI.
  - Screenshots taken without a backend hid real screens (OQ-050, OQ-052).
  - Carry-over tasks keep slipping. This sprint keeps them inside, below the cut line (§9).

**Open questions:** OQ-036 to OQ-049 and OQ-051 were decided at this planning session (see `docs/open-questions.md`). OQ-050 and OQ-052 close with S6U-14. OQ-018, OQ-026, and OQ-029 stay deferred.

## 3. Planning Decisions

| # | Decision | Decision taken | Why |
|---|---|---|---|
| D1 (**PO**) | Scope | The whole MVP alert catalog (FR-805), all three levels, the critical broadcast, and the field notifications deferred from Sprint 6 (ADR-0024 rule 18) | Product Owner, 2026-12-03 |
| D2 (**PO**) | Critical alert look | A centered, transparent glass panel that pulses red, with a sound (`ui-direction.md` §3.9) | Product Owner, 2026-12-03 |
| D3 (**PO**) | Lanes and gate | Claude Code first builds everything that blocks the C2 (contracts, generated code, strings, C2 fixture) and then reports to the Product Owner. The Product Owner then starts Antigravity, and the two lanes run in parallel. | Product Owner, 2026-12-03 |
| D4 (**PO**) | Branches and reporting | One branch per agent: `sprint-07/claude-code` and `sprint-07/antigravity`. The agents never work on the same branch. Each agent commits only on its own branch, opens with a short brief, and closes with a short report and one PR to `main`. The Product Owner does two merges: Claude Code first, then Antigravity (§8.1). | Product Owner, 2026-12-03 |
| D5 (**PO**) | Carry-overs | S6-11, S6-10, S5-00, and S3-17 stay in this sprint (Claude Code lane, below the cut line). S6U-13 to S6U-15 are outside the sprint. | Product Owner, 2026-12-03 |
| D6 (architect) | Alert model, triggers, Team Leader delivery, field hub, broadcast, cross-incident view, Incident Commander appointment | ADR-0025 | Delegated by the Product Owner |
| D7 (architect) | Field-side actors | Only the simulator acts as the field. Every field path (priority events, downlink, field hub) is built to the contract, so the mobile app uses it unchanged. | No mobile app before Sprint 8 |
| D8 (architect) | `tl-qualification-revoked` | Catalog entry, hook, and module tests only. Wiring it to identity events is part of the mobile sprint (ADR-0025 rule 11). | User participations do not exist yet |
| D9 | CI | Local checks replace CI while GitHub Actions is unavailable, as in Sprint 6 (D11 there). The integration PR gets a full CI run once it is available again. | Unchanged |

## 4. Planning Deliverables (first commit on `sprint-07/claude-code`, before S7-01)

- **P-1:** ADR-0025 (Proposed) and the ADR index.
- **P-2:** ICD-004 v0.6, ICD-002 v0.8, and ICD-001 v0.3.
- **P-3:**
  - `architecture.md` v0.9.7;
  - `ui-direction.md` v1.1;
  - `epics.md` (Sprint 7 row);
  - `AGENTS.md` (current-work pointer and run rule);
  - `open-questions.md` (resolutions);
  - this file.
  - `srs.md` is unchanged.

## 5. Demo Script

1. `docker compose --profile full up`. Log in as Incident Commander in one browser and as C2 Operator in a second browser. Open an Exercise incident.
2. Start the Sprint 7 simulator scenario (`tools/demo`, S7-11). It runs the Sprint 6 personas plus "Cmdr Dana", a simulated participation with the `incident-commander` appointment. The top bar shows the time since the incident opened, and Dana's marker carries the double-star badge.
3. Searcher "Noam" (team Alpha) presses SOS:
   - Within 5 s both browsers show the centered red takeover, with sound.
   - Noam's marker gets the red pulsing ring.
   - The simulator log shows that Alpha's leader received an `alert` downlink message.
4. The operator acknowledges. The commander's browser shows "Acknowledged by …" and closes the takeover. Noam stays In distress.
5. The commander resolves the SOS with a note. The ring disappears, and Noam's simulator log shows `priority-event-resolved`.
6. The scenario raises three Critical alerts within one second. They come one after another ("1 of 3"), each needing acknowledgement.
7. A Trained searcher reports Subject found. A user without `alerts.subjectfound.receive` sees nothing (checked in the E2E test). The commander verifies it, and the C2 prompts to resolve the subject.
8. A Critical finding appears as a red marker. "Mark handled" removes it.
9. A searcher sends SOS and then a false-alarm cancel. The alert shows as resolved (false alarm), and In distress clears.
10. A searcher goes silent: first No comms, then a Lost contact Warning in the Alerts panel. When the searcher reports again, the Warning clears by itself.
11. A searcher drains to Battery critical (Warning), then goes silent, and shows as Probably battery depleted.
12. Alpha's leader goes silent: a "Team without a leader" Warning appears. Setting "supervised by C2" resolves it.
13. Info toasts appear for a task accepted, an outcome reported, and a check-out.
14. Send a critical broadcast to team Bravo from a template. The recipient list moves from pending to delivered to acknowledged as the simulator answers.
15. Open a second Exercise incident in the other browser. An SOS there makes the cross-incident indicator show "1". Clicking it switches incidents.
16. End the search in the first incident. Every searcher receives "Search ended, return to the assembly point" and acknowledges it. The event log shows every step.

## 6. Out of Scope

- The mobile app and real users joining (Sprints 8–9).
- The Team Leader app UI.
- The finding lifecycle (FR-812–815) and chat (FR-816–819).
- OS push notifications.
- Per-user acknowledgement.
- Wiring `tl-qualification-revoked` to identity (D8).
- S6U-13 to S6U-15.
- Transferring command (future "incident lifecycle" epic).

## 7. Tasks

Every task lists its owner module, AC, and dependencies. Tests are part of every task (Definition of Done). Issue numbers are added by S7-00.

### 7.0 Housekeeping (Claude Code)

**S7-00 (#311): Sprint branch and issues.** Owner: repository (no code).
- Create `sprint-07/claude-code` from `origin/main`.
- Commit the planning deliverables P-1 to P-3 as the first commit, if the Product Owner has not done it yet.
- Create one GitHub issue per S7 task, with title `S7-NN: <title>`, the task text as body, and labels `type:task`, `sprint-07`, and `lane:claude-code` or `lane:antigravity`.
- Add the issue numbers to §7 of this file.
- The carry-over tasks S7-12 and S7-13 reuse their existing issues.
- AC: 1. Every S7 task has exactly one issue. 2. #273–#275 and #14 are untouched.

### 7.1 Gate: what the C2 lane needs (Claude Code)

**S7-01 (#312): Contracts for ICD-004 v0.6, ICD-002 v0.8, and ICD-001 v0.3.** Owner: `contracts`, `packages/i18n`.

Update these specs with every change of the three ICDs:
- `operations.v1.yaml` and `operations.schema.json`: `Alert`, `Broadcast`, the alert commands and reads, the summary, catalogs, snapshot additions, `appointments`, and `batteryPctAtJoin`;
- `bus-operations.v1.yaml`: `alert-upserted`, `broadcast-upserted`, and `downlink-enqueued`;
- `c2-realtime.v1.yaml` and `c2.schema.json`: `alert.upserted.v1`, `broadcast.upserted.v1`, `alerts.summary-changed.v1`, `IncidentSummary.openedAt`, and `ParticipantSummary.appointments`;
- `telemetry.v1.yaml` and `location.schema.json`: the new downlink variants;
- a new `contracts/asyncapi/field-realtime.v1.yaml` for `/hubs/field`.

Then:
- Regenerate `packages/contracts`, `libs/contracts`, and `packages/api-client`.
- Add Hebrew and English strings for every new code: alert types, levels, and resolution causes; field-notification codes; broadcast template codes and template texts (FR-811 AC 1); new log types; new reason codes.

AC:
1. Lint, classification, and breaking-change checks pass. All changes are additive.
2. Valid and `.invalid` examples exist for every new schema. These include:
   - a `subject-found` alert with `hasReportText` and an `AlertReportText` (Sens, outside the snapshot);
   - an Info alert created `resolved`;
   - a broadcast with recipients in all three statuses;
   - each new downlink variant;
   - a verification without a reason when `decision = rejected` (valid at schema level, rejected by the service).
3. The generated TS and .NET code compiles and is committed.
4. The i18n completeness test passes with both languages.

Dependencies: S7-00.

**S7-02 (#313): C2 alert fixture.** Owner: `tools/fixture-gen`, `apps/c2-web` fixtures.

Add a recorded scenario "alerts" (ICD-002 §6) with:
- a snapshot holding one acknowledged open SOS, two open Warnings, one Info alert resolved within the last 10 minutes, a broadcast, and a participant with `appointments = [incident-commander]`;
- messages: three Critical alerts within one second, an acknowledgement by another user, an SOS resolution, a subject-found alert, a critical finding, a false-alarm resolution, a lost contact that auto-clears, Info alerts, broadcast recipient status steps, and an `alerts.summary-changed.v1` hint.

Also extend the contract examples so that the C2 lane can mock every new REST call without a backend.

AC:
1. The fixture validates against the schemas (CI check).
2. `MockFeed` plays it without errors in the existing C2 tests.
3. The fixture's README states which demo step each message covers.

Dependencies: S7-01.

> **Gate report.** When S7-01 and S7-02 are pushed, Claude Code sends the Product Owner a short message: "Gate open: contracts and fixture on `sprint-07/claude-code` at `<sha>`", with what was added and anything the C2 lane must know. The Product Owner then starts Antigravity, which creates `sprint-07/antigravity` from that `<sha>` (§8.1 rule 2). Claude Code continues with §7.2 without waiting.

### 7.2 Backend (Claude Code)

**S7-03 (#314): `operations` Alerts module core.** Owner: `services/operations` (Alerts & Messaging).

Build:
- the `Alert` aggregate and storage, and the catalog configuration (ICD-004 §1.18);
- `IAlerts` (raise, clear, and resolve by cause), used by the other modules inside their transactions;
- the commands (acknowledge, handle, resolve-sos, verification) with `expectedVersion`, and the reads (list, summary);
- the snapshot additions (open alerts, alerts resolved in the last 10 minutes, filtered by capability);
- `alert-upserted` events with `streamseq`, and log entries (§6 of the ICD);
- resolution with cause `incident-closed` when the incident closes.

AC:
1. Every catalog type has exactly one level, and an unknown configured type works without a code change (FR-801 AC 1, FR-805 AC 3).
2. The command rules and error codes of ICD-004 §1.18 are tested, including `409 alert.already-acknowledged` and a version conflict (ADR-0015).
3. Acknowledging does not resolve (FR-802 AC 3). Resolve-SOS requires a note (FR-808 AC 2). Rejection requires a reason (FR-809 AC 3).
4. A caller without `alerts.subjectfound.receive` gets `404` for a subject-found alert, and does not see it in the list, the snapshot, or the summary (FR-809 AC 1).
5. Every raised, acknowledged, and resolved alert is in the log with its level. The subject-found text is stored apart and served only by `report-text`, with an access record, and no Sensitive property appears in `Alert`, the snapshot, or `LogEntry` (FR-801 AC 2, ICD README rule 6 contract check).
6. Architecture tests: other modules reach alerts only through `IAlerts`.

Dependencies: S7-01.

**S7-04 (#315): Alert triggers.** Owner: `services/operations`.

- Consume `priority-event-received` and `comm-status-changed` (ICD-004 §2.14), idempotently.
- Add hooks for: `team-without-leader` (leader missing, and leader communication), `low-battery-at-join`, the Info catalog (joined, join request pending, assignment accepted or rejected, outcome reported, invitation declined, checked out), and `tl-qualification-revoked` (hook and tests only, D8).
- Handle the `check-out` priority event: end the participation and apply `taskOutcome` (FR-317, FR-408).
- Handle false-alarm cancellation (FR-807).

AC:
1. Each catalog entry is raised at its level by its trigger (FR-805 AC 1), with one test per row of the ICD-004 §1.18 table.
2. A repeated priority event creates no second alert. A repeated Warning trigger while the Warning is open creates no second alert (ADR-0025 rule 9).
3. Lost contact clears automatically when data returns (FR-803 AC 2). Probably battery depleted replaces Lost contact after Battery critical (FR-511 AC 3).
4. Team without a leader is raised on each cause and resolved by appointing a leader, by supervision by C2, or when the leader's communication returns (FR-314 AC 1 and AC 4).
5. A false-alarm cancel resolves only the sender's own alert, and In distress clears (FR-807 AC 2, FR-808 AC 1).
6. Priority events for unknown or terminal participations are logged and dropped.

Dependencies: S7-03.

**S7-05 (#316): Downlink queues, broadcasts, and field notifications.** Owner: `services/operations`.

- `IDownlink`: a per-participation queue with contiguous `recipientSeq`, written in the transaction of its cause, publishing `downlink-enqueued`.
- Team Leader `alert` copies (ADR-0025 rule 13) and `priority-event-resolved` to the sender.
- `field-notification` hooks for every code of ICD-004 §1.20.
- The broadcast API, and the end-search broadcast (FR-211 AC 2).
- Delivery status from `downlink-acknowledged`, with `broadcast-upserted` on every change.

AC:
1. `recipientSeq` is contiguous per participation under concurrent commands (test with parallel transactions).
2. Team Leader delivery follows rule 13: own-team-member and sender-team routing; the subject-found capability check; no copy to the sender; no copy when there is no leader.
3. Each notification code is produced by its hook (FR-310 AC 1 and AC 3, FR-313 AC 1, FR-318 AC 1, FR-412 AC 2).
4. Broadcast recipients are exactly the non-terminal, approved participations in scope. `422 broadcast.no-recipients`.
5. The end-search transaction contains the `search-ended-return` broadcast, and the message carries no incident details (FR-211 AC 2).
6. Delivery status moves pending → delivered → acknowledged from the acknowledgement event only, never from a send (FR-509 AC 3).

Dependencies: S7-03.

**S7-06 (#317): Incident Commander appointment and `openedAt`.** Owner: `services/operations`.

- `appointments` on simulated participations, with at most one `incident-commander` per incident.
- `openedAt` in `IncidentSummary`, in the snapshot and in `incident-updated`.

AC:
1. A second commander gets `409 participation.appointment-taken`.
2. Outside Exercise, the field is rejected like other simulation-only fields.
3. The gateway mapping forwards `appointments` and `openedAt` (contract test).

Dependencies: S7-01.

**S7-07 (#318): `telemetry` priority events and downlink.** Owner: `services/telemetry`.

- `POST /v1/telemetry/priority-events` (ICD-001 §3): persisted before `202`, idempotent by `eventId`, publishing `priority-event-received`.
- A replicated downlink store fed from `downlink-enqueued`.
- The downlink section in batch responses, the pull, and the acknowledgement, publishing `downlink-acknowledged`.
- Probably battery depleted after Battery critical (FR-511 AC 3).

AC:
1. A repeated `eventId` returns the original response (NFR-802, NFR-303).
2. A restart between persisting and publishing loses no event (outbox test).
3. Pull without `afterSeq` uses the last acknowledged `throughSeq`, and only the contiguous prefix is served.
4. The batch response carries pending messages (ADR-0005 rule 5).
5. The acknowledgement publishes `throughSeq` and the user acknowledgements.
6. The classification test covers Battery critical followed by silence.

Dependencies: S7-01.

**S7-08 (#319): `realtime-gateway` alerts and field hub.** Owner: `services/realtime-gateway`.

- Forward `alert.upserted.v1` and `broadcast.upserted.v1`.
- Apply the recipient capability `alerts.subjectfound.receive` for subject-found alerts, without false gaps (ICD-002 §2.2 rule 6).
- Send the `alerts.summary-changed.v1` hint to every `c2.view` connection.
- Serve `/hubs/field` (ICD-001 §4.4) and push `downlink-enqueued` messages to the participation group.

AC:
1. A C2 connection without the capability receives no subject-found message and sees no gap.
2. The hint reaches connections subscribed to other incidents.
3. Field hub authorization: the `simulator-client` only for simulated participations in Exercise incidents; any other caller gets `auth.capability-missing`.
4. A pushed message is identical to the pulled one (contract test).
5. NFR-104 for an acknowledgement is measured with two C2 connections (test harness).

Dependencies: S7-03, S7-05.

**S7-09 (#320): `edge-gateway` routes.** Owner: `edge-gateway`.

Add the routes for the new `operations` endpoints, `POST /v1/telemetry/priority-events`, the downlink endpoints, and `/hubs/field` (WebSocket).

AC:
1. Every new route passes authentication through unchanged.
2. Route tests cover WebSocket upgrade on `/hubs/field`.

Dependencies: S7-01.

**S7-10 (#321): Simulator field actions.** Owner: `simulator`.

Scenario steps (scripted and configurable):
- SOS, subject found, critical finding, false-alarm cancel;
- battery drain to the critical threshold, then silence;
- a leader going silent;
- "Cmdr Dana" with `appointments = [incident-commander]`, `batteryPctAtJoin`.

Field behavior:
- Every simulated participation consumes the downlink: push through `/hubs/field` when connected, plus piggyback and pull, processed by `recipientSeq`.
- It acknowledges delivery, and acknowledges `requiresAck` messages after a configurable delay.
- It logs `alert` copies for Team Leaders.

All location input still goes through the scanner interface (ADR-0011).

AC:
1. Priority events go through `telemetry` only (no direct `operations` call).
2. A message pushed and then pulled is processed once.
3. The user-acknowledgement delay and the probability of not acknowledging are configurable (to show "delivered, not acknowledged").
4. The unit tests cover every new step.

Dependencies: S7-07, S7-08.

**S7-11 (#322): Sprint 7 demo scenario, Compose, and backend E2E.** Owner: `tools/demo`, `deploy/compose`, `tests`.

Finish S7-12 first, because it holds the Sprint 6 base of this task. Then:
- add the scenario of §5;
- add backend E2E tests for demo steps 3–16;
- measure NFR-102 and NFR-103 at MVP capacity, into `docs/performance/alerts-latency.md`.

AC:
1. The E2E tests pass on Compose.
2. The latency document gives p95 for both requirements, with the method used.
3. The runbook describes the demo in at most one page.

Dependencies: S7-04, S7-05, S7-06, S7-08, S7-09, S7-10, S7-12.

### 7.3 Carry-over (Claude Code, below the cut line)

**S7-12 = S6-11 (#234): Sprint 6 Compose, demo scenario, and backend E2E.** The task text and AC are in `sprint-06.md`. It is done before S7-11.

**S7-13 = S6-10 (#215), S5-00 (#172), and S3-17 (#104): NFR-105 re-measurement and coverage resilience E2E.** The task texts and AC are in `sprint-06.md` and `sprint-05.md`. If the reference host is not available, the task records the measurement on the container baseline and leaves the issues open with that result.

### 7.4 C2 (Antigravity, after the gate report)

All C2 tasks follow `docs/conventions/c2-web.md` and `ui-direction.md` §3.9. All text comes from `packages/i18n`, and all actions are gated by capability, never by role (ADR-0013). Tests use the S7-02 fixture and the contract examples, so no backend is needed.

**S7-20 (#323): Alerts state.** Owner: `apps/c2-web` (`incident-state`, new feature `alerts`).
- Alerts and broadcasts from the snapshot and live messages, kept by id with higher `version`.
- Selectors for: the takeover queue, open Warnings, the In distress set, the Info toast stream (ICD-002 §5.14 rule 4), and the summary for other incidents (hint, debounce, reload on reconnect).
- Commands through the generated client, with `expectedVersion` and conflict handling (FR-709).

AC:
1. Selector unit tests cover every rule of ICD-002 §5.14.
2. A version conflict shows the standard conflict notice and reloads.
3. The summary reload runs at most once per second.

Dependencies: gate.

**S7-21 (#324): Critical takeover and sound.** Owner: `alerts`, `shared/ui`.

The centered, pulsing glass panel, the queue, Acknowledge, "Acknowledged by …", the Web Audio two-tone sound with mute, and the "click to enable sound" chip, as in `ui-direction.md` §3.9.

AC:
1. Three alerts within one second are shown in order, each needing acknowledgement (FR-802 AC 2).
2. NFR-107: the panel is shown within 1 s of the message, in a test with a busy animation loop. The panel lives in a portal outside the animated containers.
3. The pulse is at most 1 Hz, and steady under reduced motion (WCAG 2.3.1).
4. Escape does not close the panel. Focus goes to Acknowledge. The panel is announced with `role="alertdialog"`.
5. Muting is remembered in the browser and never hides the panel.
6. RTL and LTR, with Hebrew and English screenshots.

Dependencies: S7-20.

**S7-22 (#325): Alerts view, Warnings, and Info toasts.** Owner: `alerts`, `app-shell` (rail item).
- The rail item with a bell icon and a count badge.
- The list of open Warnings with "Mark handled" (FR-803).
- Auto-cleared Warnings leave the list.
- Toasts: at most 3, each gone after 6 s, never over the takeover (FR-804).

AC:
1. Mark handled records the user (the response is shown).
2. Lost contact disappears when cleared.
3. Info toasts are not replayed from the snapshot.
4. Component tests cover the empty, loaded, and error states.

Dependencies: S7-20.

**S7-23 (#326): Resolution actions.** Owner: `alerts`.
- The Resolve SOS dialog, with a required note.
- Verify or Reject for subject found, with a reason required for Reject. After Verify, a prompt that opens the subject's resolve flow (FR-809 AC 2, FR-210).
- Mark handled for a critical finding.
- Each action is shown only with its capability.

AC:
1. One test per action for the capability gating.
2. Required fields are validated before sending.
3. Version conflicts are handled as in S7-20.

Dependencies: S7-20.

**S7-24 (#327): Alerts on the map.** Owner: `map-rendering`, `map-layers`.
- The In distress pulsing ring, never dimmed by selection (`ui-direction.md` §4.4).
- The critical-finding marker.
- Clicking either opens the alert.
- "Focus" from the panel flies to the position.

AC:
1. The descriptor tests show the ring only for participants with an open SOS.
2. The ring is never dimmed.
3. Reduced motion gives a steady ring.
4. Only `map-rendering` imports MapLibre or deck.gl.

Dependencies: S7-20.

**S7-25 (#328): Critical broadcast.** Owner: `alerts`.

The composer (all or one team, template or free text, confirmation step), and the recipients list with live pending, delivered, and acknowledged chips (FR-811 AC 3, FR-509 AC 3).

AC:
1. The template "Search ended, return to the assembly point" is available, with its text filled from i18n and `templateCode` sent (FR-811 AC 1).
2. `422 broadcast.no-recipients` is shown as a clear notice.
3. The statuses update from `broadcast.upserted.v1`.

Dependencies: S7-20.

**S7-26 (#329): Top bar alerts slot, cross-incident indicator, elapsed time, and commander badge.** Owner: `app-shell`, `map-layers`.
- The alerts slot (bell count and mute).
- The cross-incident indicator, with a count per other incident; clicking it switches incidents (FR-710).
- Elapsed time from `IncidentSummary.openedAt`; the `useIncidentTimes` fallback is kept only for older fixtures (OQ-044).
- The Incident Commander double-star badge from `appointments` (OQ-042).

AC:
1. The indicator counts only other incidents (FR-710 AC 1).
2. Selecting the indicator switches incidents (FR-710 AC 2).
3. The badge shows only for `incident-commander`.
4. The elapsed time uses the server clock (ICD-002 §2.1).

Dependencies: S7-20.

**S7-27 (#330): Event log formatting.** Owner: `event-log`.

Formatting for the new log types (ICD-004 §6 v0.6), including references to alerts and broadcasts.

AC:
1. Every new type has a Hebrew and an English line.
2. No subject-found text appears in the log view.

Dependencies: gate.

**S7-28 (#331): C2 E2E specs and screenshots.** Owner: `apps/c2-web` E2E.

Playwright specs on the alerts fixture for demo steps 3–15 (C2 side), and screenshots in Hebrew and English of the takeover, the Alerts view, the broadcast, and the indicator.

AC:
1. The specs pass.
2. The screenshots are in the final report (§8.1).

Dependencies: S7-21 to S7-27.

### 7.5 Integration (Claude Code)

**S7-14 (#332): Lane PRs to `main`.** Owner: each lane for its own branch.

At the end of its lane, each agent opens one PR from its own branch to `main`: `sprint-07/claude-code` → `main` (merged first) and `sprint-07/antigravity` → `main` (merged second). Each PR holds:
- the tasks and their AC status;
- the local check results;
- the open items and new open questions.

Do not merge. Before opening its PR, Antigravity merges the latest `origin/main` into its branch only if the Claude Code PR is already merged; otherwise it states in the PR that it must be merged second.

AC: Both PRs exist, and their descriptions are complete and honest about skipped or failed checks.

Dependencies: every other task of the lane (runs with what exists).

## 8. Execution Lanes

| Lane | Tasks, in order |
|---|---|
| Claude Code (`sprint-07/claude-code`) | S7-00 → S7-01 → S7-02 → **gate report** → S7-03 → S7-06 → S7-04 → S7-05 → S7-07 → S7-09 → S7-08 → S7-12 → S7-10 → S7-11 → S7-13 → S7-14 (its PR) |
| Antigravity (`sprint-07/antigravity`) | (starts after the Product Owner forwards the gate report) S7-20 → S7-21 → S7-22 → S7-23 → S7-24 → S7-25 → S7-26 → S7-27 → S7-28 → S7-14 (its PR) |
| Product Owner | Forward the gate report to Antigravity; check the end reports; merge the two PRs (Claude Code first); finish S6U-13 to S6U-15; S1-13 mobile spike before Sprint 8 |

The two branches touch the same files only here, so the second merge has at most small, mechanical conflicts:
- `packages/i18n`: S7-01 adds every new code. The C2 lane only adds new UI keys and never edits keys from S7-01.
- `docs/open-questions.md`: append only. To avoid duplicate IDs, Claude Code uses OQ-053 to OQ-069 and Antigravity uses OQ-070 to OQ-089. A conflict at the end of the table is resolved by keeping both sets of rows.
- the generated contract code: written only by S7-01, which Antigravity already has from its starting point. Antigravity never edits it.

### 8.1 Run rules (both lanes; Product Owner decision D4)

1. **Start brief.** Before the first task, send the Product Owner a short brief: what you will build, in which order, and anything you already see as unclear. Then start; do not wait for an answer.
2. **Own branch.** Each agent works only on its own branch, and there are no task branches and no task PRs.
   - Claude Code: `sprint-07/claude-code`, created from `origin/main` by S7-00.
   - Antigravity: `sprint-07/antigravity`, created from the gate `<sha>` of `sprint-07/claude-code` given in the gate report. It does not pull later Claude Code commits.
   - Never commit to or push to the other agent's branch. Push after each finished task.
3. **Per task:**
   - Follow `AGENTS.md` (contract-first, module boundaries, tests per AC, formatting).
   - Commit messages carry the task ID, its issue, and the FR/NFR IDs, for example `feat(operations): S7-03 alert commands (#NNN, FR-802)`.
   - Before pushing a finished task, run the review checklist of `.claude/agents/reviewer.md` on its commits. Claude Code uses the `reviewer` subagent. Antigravity runs the checklist itself and keeps the result for the report.
4. **Local checks** (D9): `npm run format:check && npm run lint && npm test && npm run build` for TS; `dotnet build && dotnet test` for the touched .NET solutions; contract checks for S7-01.
5. Never push to `main`, never force-push, never delete branches, and never bypass hooks.
6. Do not stop to ask. When something is unclear, add an open question with your interim choice, follow that choice, and list it in the report.
7. A task whose AC cannot be met is reported as such and left out of the push; continue with the next task.
8. **End report.** When the lane is done, send the Product Owner a short report:
   - what was done and what was not, per task, one line each;
   - what was produced (commits, files, measurements);
   - screenshots where possible (C2 lane always);
   - "What to check": at most 5 short steps the Product Owner should try;
   - the new open questions.

   No long explanations.

## 9. Risks and Notes

- **Sprint size.** 24 tasks. The cut line, in order:
  1. S7-13 (carry-over);
  2. S7-12, if S7-11 can run on its own;
  3. the field hub push in S7-08 and S7-10 (the pull and piggyback paths are enough for correctness, ADR-0005);
  4. the S7-28 screenshots beyond the takeover.

  The sprint goal does not depend on these.
- **Two branches, two merges.** The C2 lane tests against the gate contracts and the fixture, never against a running backend, so it does not need the later Claude Code commits. Merge conflicts are limited to the shared files of §8. The generated code is written once, by S7-01, before the C2 lane starts. The end-to-end check of the C2 with the real backend happens after both merges (the Product Owner's "What to check" steps of the Claude Code report, run again after the second merge).
- **NFR-107** depends on the takeover living outside the animated containers. S7-21 AC 2 tests this with a busy animation loop.
- **Browser sound** needs a first user interaction. The chip of `ui-direction.md` §3.9 makes this visible instead of failing silently.
- **Downlink ordering** is the most error-prone part of the backend. S7-05 AC 1 and S7-10 AC 2 test it.
- **CI (D9).** Local checks are weaker than CI. The integration PR needs a full CI run before it is merged.

## 10. Dependency Overview

```mermaid
flowchart LR
  P[P-1..P-3 Planning docs] --> S700[S7-00 Branch + issues] --> S701[S7-01 Contracts] --> S702[S7-02 C2 fixture]
  S702 --> G{{Gate report to PO}}
  S701 --> S703[S7-03 Alerts core] --> S704[S7-04 Triggers]
  S703 --> S705[S7-05 Downlink + broadcasts]
  S701 --> S706[S7-06 Commander + openedAt]
  S701 --> S707[S7-07 Telemetry priority + downlink]
  S701 --> S709[S7-09 Edge routes]
  S703 & S705 --> S708[S7-08 Gateway + field hub]
  S707 & S708 --> S710[S7-10 Simulator]
  S712[S7-12 = S6-11] --> S711[S7-11 Demo + E2E + latency]
  S704 & S705 & S706 & S709 & S710 --> S711
  S713[S7-13 carry-over NFR-105]
  G --> S720[S7-20 Alerts state]
  S720 --> S721[S7-21 Takeover + sound]
  S720 --> S722[S7-22 Warnings + toasts]
  S720 --> S723[S7-23 Resolution actions]
  S720 --> S724[S7-24 Map]
  S720 --> S725[S7-25 Broadcast]
  S720 --> S726[S7-26 Top bar]
  G --> S727[S7-27 Log formatting]
  S721 & S722 & S723 & S724 & S725 & S726 & S727 --> S728[S7-28 C2 E2E + screenshots]
  S711 & S728 & S713 --> S714[S7-14 Two lane PRs]
```
