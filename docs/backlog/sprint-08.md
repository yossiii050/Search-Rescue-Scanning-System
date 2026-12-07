# Sprint 8: Field Web App on the iPhone

| Field | Value |
|---|---|
| Version | v1.0 (planned 2026-12-07; every decision was taken by the architect on the Product Owner's delegation of 2026-12-07, and the Product Owner may reopen any of them at the Sprint 8 review) |
| Date | 2026-12-07 |
| Related | `docs/backlog/epics.md` §3 (E12, E14), ADR-0026 (new), ADR-0004, ADR-0007, ADR-0008, ADR-0010, ADR-0011, ADR-0013, ADR-0017, ADR-0018, ADR-0025; ICD-001 v0.3 (unchanged); `docs/design/field-web-direction.md` (new); `docs/research/2026-12-searcher-web-prototype-findings.md`; FR-217, FR-301–307, FR-317, FR-503–505, FR-508, FR-509, FR-512, FR-515, FR-806, FR-807, FR-811, FR-1008–1012; NFR-301, NFR-303, NFR-606, NFR-903, NFR-905, NFR-1001, NFR-1002 |

## 1. Sprint Goal

A searcher opens a polished, installable web app on the iPhone and goes through the whole field flow with real GPS:

- signs in with a real account (Keycloak);
- picks an incident, accepts the data notice, passes the readiness check;
- starts scanning: sees the own position, accuracy, and track on a field map, inside the assigned task area;
- sees at a glance whether location is being collected and whether data is getting through (or being saved on the phone);
- sends SOS with press-and-hold and sees it delivered, then cancels it as a false alarm;
- receives a critical broadcast as a full-screen message with sound and acknowledges it;
- checks out with a task outcome.

**What is real and what is not:** login, `/v1/me`, GPS, the device buffer, the priority outbox, and the downlink processing are real and built to ICD-001. The server side of join, upload, priority events, and downlink is a local loopback (`LoopbackFieldGateway`, ADR-0026 rule 5) driven by a field fixture, because the user participation flows are not yet in ICD-004 (OQ-065). Sprint 9 swaps the loopback for the real backend without changing the screens or the core.

## 2. Status at Planning (repository `main` at `a2d3234`, 2026-12-07)

**Sprint 7 review (short):**
- **Merged to `main`:** both Sprint 7 lanes (#333, #334): the alert catalog, Critical takeover, Warnings, Info toasts, critical broadcast with per-recipient status, Team Leader copies, field notifications, the field hub, the simulator field actions, and the Sprint 7 demo. After the merge: the C2 mobile layout (#336), Tailscale Serve support for the dev environment, and demo fixes.
- **Not merged:** the searcher web prototype spike (`claude/bold-curie-fdxjox`, findings, OQ-062, OQ-063). It is merged with this planning PR.
- **Housekeeping:** issues #311 to #322 are still open although their work is merged. S8-00 closes those whose AC are met.

**Still open:**
- **S1-13 (#14), the React Native feasibility spike:** never run on a device. It no longer blocks this sprint because Sprint 8 builds the interim web client (ADR-0026). It still blocks the React Native app (Sprint 10 or later).
- S6U-13 to S6U-15 (#273–#275): finish separately under `sprint-06-ui.md` §7, unchanged.
- Backend carry-overs S6-11 (#234), S6-10 (#215), S5-00 (#172), S3-17 (#104): out of this sprint (D5).
- Items left for the field app by Sprint 7 (FR-305 AC 4, FR-405, FR-319 AC 1, FR-211 AC 2/3 remainders, user field hub subscription): they need the user participation contract and are planned for Sprint 9 (D3).

**Open questions:** OQ-053 to OQ-061 decided at this planning session (§3, D8); OQ-062 resolved by ADR-0026; OQ-063 deferred to Sprint 9 planning (needs the second coverage-lab run); OQ-064 to OQ-067 added. OQ-018, OQ-026, OQ-029 stay deferred; OQ-050, OQ-052 close with S6U-14.

## 3. Planning Decisions

| # | Decision | Decision taken | Why |
|---|---|---|---|
| D1 | Field client for Sprint 8 | The interim web field client `apps/field-web` (ADR-0026). The React Native app stays the product field app (ADR-0010 unchanged). OQ-062 resolved. | Product Owner's goal (2026-12-07); the iOS React Native path is unproven (S1-13 not run); ADR-0010 and ADR-0004 rule 8 already foresee a browser client |
| D2 | Sprint size | Full field UI and device logic on a loopback server; real login only. Sending to the real backend is Sprint 9. | The user join and ownership contract does not exist (ICD-004 §4). Writing it, building it in `operations` and `telemetry`, and building the UI in one sprint is too much for one increment; the UI goal must not wait for it |
| D3 | Roadmap | Sprint 9: ICD-004 v0.7 (user participation flows), backend for user join, ownership, user field hub subscription; `HttpFieldGateway`; the Sprint 7 field leftovers. Sprint 10+: React Native app after S1-13 | Keeps one demoable increment per sprint (`epics.md` §3 updated) |
| D4 | Contract values for the web client | `sourceType = phone`, `precisionClass = consumer-gnss`, `clientInfo.platform = web`. ICD1-OP-2 resolved as proposed, no contract change | ADR-0026 rule 4 |
| D5 | Carry-overs | S6-11, S6-10, S5-00, S3-17 are not in Sprint 8 (no backend work in this sprint). They are first in the Sprint 9 backend lane. S6U-13 to S6U-15 unchanged | This sprint has no backend lane; Sprint 9 has |
| D6 | Lanes and gate | As in Sprint 7 (D3, D4 there): Claude Code builds the app skeleton, the core public API, the fixture, and the strings first, sends the gate report, then continues with the device core; Antigravity builds the UI from the gate. One branch per agent, one PR each, the Product Owner merges Claude Code first | Worked in Sprint 7 |
| D7 | Device results | The Product Owner's results from the prototype page (follow-ups 1 to 6 of the findings) do not block the sprint. They are recorded by S8-08 and can change the readiness item list (S8-23) | Lets both lanes start now |
| D8 | Sprint 7 open questions | OQ-053, OQ-057, OQ-060: interim kept as the decision. OQ-058, OQ-061: proposals accepted; the web client follows them now; ICD-001 text added in the Sprint 9 ICD revision. OQ-054, OQ-055, OQ-056, OQ-059: proposals accepted, built in Sprint 9 with user participations | Architect, on delegation |
| D9 | CI | Local checks replace CI while GitHub Actions is unavailable (as Sprint 7 D9) | Unchanged |
| D10 | Map in the field | MapLibre GL JS in the `map` module of `apps/field-web` only; 2D by default with a tilt toggle; OpenFreeMap tiles with a field style | ADR-0026 rule 9; `field-web-direction.md` §4.1 |

## 4. Planning Deliverables (this PR, merged before S8-00)

- **P-1:** ADR-0026 (Proposed) and the ADR index.
- **P-2:** `docs/design/field-web-direction.md` v1.0.
- **P-3:** `architecture.md` v0.9.8 (§7.3 `apps/field-web`, §14 notes); `epics.md` (Sprint 7 status, Sprints 8, 9, 10 rows); `AGENTS.md` (current-work pointer and the Sprint 8 run rule); `open-questions.md` (decisions D8, OQ-062 resolution, OQ-064 to OQ-067); ICD-001 §6 (ICD1-OP-2 marked resolved, no contract change); this file.
- **P-4:** the searcher web prototype spike and its findings (branch `claude/bold-curie-fdxjox`, included in this PR).
- `srs.md` is unchanged. No ICD contract changes.

## 5. Demo Script

Run on the Product Owner's iPhone, with the dev stack on the PC and Tailscale Serve (S8-07 runbook).

1. On the PC: `docker compose --profile full up` (for Keycloak and `identity`), then `npm run dev -w apps/field-web` and `tailscale serve` for the field port.
2. On the iPhone: open the field URL in Safari, Add to Home Screen, open it from the icon. The splash and the app icon show the product mark.
3. Sign in with a real account (or create one on the Keycloak page). The app greets the user by display name from `/v1/me`. Switch the language to English and back to Hebrew: the layout mirrors.
4. The incident list (fixture) shows two incidents: "Exercise – Ben Shemen forest" (Exercise, accepting joins) and one in Demobilizing (not accepting joins).
5. Choose the Exercise incident: the EXERCISE strip appears. Accept the data notice and request to join. The fixture answers `joined` (Trained user).
6. The readiness check: grant location, wait for the fix and the "GPS settling" value to drop under the threshold, confirm "Keep the app open", enable sound.
7. Start scan. Walk 2 minutes: own dot, accuracy circle, cyan track, the task area from the fixture; the status bar shows Scanning and Sent; the sheet shows time and distance.
8. Turn on airplane mode for 30 s and keep walking: the link chip shows "Saving locally · N". Turn it off: N drops to 0 (the loopback accepts the batches per ICD-001).
9. Lock the phone for 30 s, unlock: the app shows "Tracking paused for 30 s while the app was closed".
10. Hold SOS for 1.5 s: Sending → Delivered; a red strip stays. Add a short text. Then "Cancel – false alarm": the strip clears after the fixture's `priority-event-resolved`.
11. The fixture sends a critical broadcast "Search ended, return to the assembly point": full screen, sound, Acknowledge.
12. Check out with "Partially completed": pending, then confirmed (`check-out-confirmed`); the summary shows "All data sent"; incident data is purged (developer panel shows an empty incident store).
13. Repeat from step 5 and let the fixture send `participation-removed`: the app purges first and shows only the general message, own state, check-out, and the critical actions.

## 6. Out of Scope

- Any change to backend services, ICDs, or the SRS; real join, upload, priority events, or downlink against the backend (Sprint 9).
- Team Leader screens (FR-316, FR-305 AC 4, FR-405) (Sprint 9 or later).
- Web Push and notifications while the app is closed (OQ-066).
- Background location in the web client (impossible on iPhone; ADR-0026 rule 1).
- The React Native app, S1-13.
- Subject profile in the field (FR-1001, FR-1002) and the field chat (FR-816–819).
- A daylight (light) theme. Recorded as an idea for the field UX backlog.
- Backend carry-overs (D5), S6U-13 to S6U-15.

## 7. Tasks

Every task lists its owner module, AC, and dependencies. Tests are part of every task (Definition of Done). Issue numbers are added by S8-00. In `apps/field-web`, `core/` means `apps/field-web/src/core/` and `features/` means `apps/field-web/src/features/`.

### 7.0 Housekeeping (Claude Code)

**S8-00: Sprint branch and issues.** Owner: repository (no code).
- Create `sprint-08/claude-code` from `origin/main` after this planning PR is merged.
- Create one GitHub issue per S8 task, title `S8-NN: <title>`, the task text as body, labels `type:task`, `sprint-08`, and `lane:claude-code` or `lane:antigravity`. Add the issue numbers to §7 of this file.
- For #311 to #322 (Sprint 7, merged): close each issue whose AC the merged code meets, with a one-line comment naming the merge commit; leave open, with a comment, any whose AC are not met. Same check for #234 (S6-11, scheduled in Sprint 7 as S7-12): close only if its AC are met.
- AC: 1. Every S8 task has exactly one issue. 2. Every Sprint 7 issue is either closed with a reference or has a comment saying what is missing. 3. #14 and #273–#275 are untouched.

Dependencies: planning PR merged.

### 7.1 Gate: what the UI lane needs (Claude Code)

**S8-01: `apps/field-web` skeleton and PWA shell.** Owner: `apps/field-web` (skeleton), root workspace, `docs/conventions`.
- Vite + React + TypeScript strict app in the npm workspace, same versions and lint and test setup as `apps/c2-web` (Vitest, ESLint with the i18next plugin, Stylelint with logical properties, knip).
- Folders: `src/core/` (device logic and the public `core/index.ts`), `src/features/` (screens), `src/ui/` (primitives, tokens, icons), `src/map/` (the only importer of `maplibre-gl`), `src/app/` (routes, providers). Architecture tests enforce: features import `core` only through `core/index.ts`; only `src/map` imports `maplibre-gl`; `core` imports no React and no DOM-only APIs outside its platform adapters.
- PWA: `manifest.webmanifest` (name, short name, icons 192/512 and Apple touch icon from a placeholder mark, `display: standalone`, portrait, dark theme color), a service worker that serves the network first, versions its caches, and reports the app version (lessons of the spike).
- `src/app/` holds a minimal router with placeholder routes for every screen of `field-web-direction.md` §3, so the UI lane only fills them.
- i18n wiring with `packages/i18n` (namespaces `field-codes` and `field-ui`), language switch, `dir` on the root.
- `docs/conventions/field-web.md`: the folder rules above and what is shared with `c2-web.md`.
- AC:
  1. `npm run lint && npm test && npm run build` pass for the workspace.
  2. The architecture tests fail on a deliberate violation (tested).
  3. The built app is installable (manifest and service worker served; a Playwright check reads the manifest and the registered worker).
  4. Hebrew and English switch the direction of the root.

Dependencies: S8-00.

**S8-02: Core public API, field fixture, and loopback gateway.** Owner: `apps/field-web` `core/` (gateway, fixture), `packages/i18n` (`field-codes`).
- `core/index.ts`: the public API that the screens use, as React-independent stores with a small subscription interface plus thin hooks in `core/react.ts`: `session`, `participation` (provisional view model, OQ-065), `collection` (state, mode, accuracy, settling, hidden-time), `link` (buffer count, last upload, online), `outbox` (each priority event and its delivery state), `downlink` (takeover queue, toasts, purge state), `map data` (own track, own position, task area, search area). Commands: `join`, `cancelJoin`, `startScan`, `pause`, `resume`, `sendPriority`, `addPriorityText`, `cancelAsFalseAlarm`, `acknowledge`, `checkOut`.
- `FieldGateway` interface (ADR-0026 rule 5) with operations mapped to ICD-001 (`uploadBatch`, `sendPriorityEvent`, `pullDownlink`, `ackDownlink`) and provisional operations for the missing contract (`listIncidents`, `requestJoin`, `cancelJoin`, `changeState`), each marked `// provisional: OQ-065`.
- `LoopbackFieldGateway`: answers per ICD-001 §2.3 to §4.3 (idempotent `batchId` and `eventId`, `BatchResult` with the downlink, collection mode, config, `recipientSeq` order) using types from `packages/contracts`. Network loss is simulated by a switch (and follows `navigator.onLine`).
- Field fixture `apps/field-web/fixtures/field-demo.json` with a script of timed or triggered events: incidents for demo step 4, the join answer, the task assignment and area, a critical broadcast with `templateCode = search-ended-return`, a field notification, `priority-event-resolved` for an SOS and for a false alarm, `check-out-confirmed`, `participation-removed`, and an unknown downlink type (OQ-061 test). A developer panel (only in dev builds) triggers each event.
- Every `LocationBatch`, `PriorityEvent`, `DownlinkMessage`, and ack the core produces or consumes validates against `contracts/schemas/location.schema.json` (test).
- `field-codes` strings in Hebrew and English for every code the field shows: participation states, collection modes, downlink types, `field-notification` codes, broadcast template texts, priority event types, priority delivery states, reason codes of ICD-001 §2.5 and §2.6.
- AC:
  1. A UI written against `core/index.ts` and the fixture runs without a backend (the placeholder screens show live store values in a test).
  2. Schema validation of every produced and consumed message passes; an `.invalid` sample fails.
  3. The loopback returns the original result for a repeated `batchId` and `eventId`.
  4. The i18n completeness test passes for both languages.

Dependencies: S8-01.

> **Gate report.** When S8-01 and S8-02 are pushed, Claude Code sends the Product Owner: "Gate open: field-web skeleton, core API, and fixture on `sprint-08/claude-code` at `<sha>`", with the list of stores and commands and anything the UI lane must know. The Product Owner then starts Antigravity, which creates `sprint-08/antigravity` from that `<sha>`. Claude Code continues with §7.2 without waiting. The core stores keep their public shape after the gate; S8-03 to S8-06 fill them with real behavior behind the same API.

### 7.2 Device core (Claude Code)

**S8-03: Location provider.** Owner: `core/location`.
- `LocationProvider` interface (ADR-0011 §3, ADR-0026 rule 3) and two implementations: `BrowserGeolocationProvider` and `ReplayLocationProvider` (plays a recorded track from the coverage-lab JSON format of the spike, with real-time or fast playback).
- Browser provider: `watchPosition` with high accuracy; screen wake lock while collecting, reacquired on `visibilitychange`; keeps the best-accuracy fix per device timestamp (spike finding); maps fields to `LocationReport` (`speedMps`, `headingDeg`, `altitudeM` with `altitudeReference = unknown` unless known, `positionSource = gnss`); records hidden intervals (start, end) for the hidden-time notice.
- Settling state: true while accuracy is worse than `lowAccuracyThresholdM` of the downlink config (indicator only; no filtering, OQ-063).
- AC:
  1. Unit tests with a fake geolocation cover: same-timestamp fixes, permission denied, fix timeout, hidden and visible again (wake lock reacquired), settling on and off at the threshold.
  2. The pipeline produces identical batches from the browser provider and the replay provider for the same samples (scanner abstraction test, FR-501 AC 2 spirit).
  3. No other module imports a provider implementation directly; they get the interface (architecture test).

Dependencies: S8-02.

**S8-04: Telemetry pipeline and local store.** Owner: `core/pipeline`, `core/store`.
- IndexedDB store (one small wrapper, `persist()` requested): buffer of reports, per-source `seq` that survives reloads (`sourceId` generated once per installation), participation and incident cache, downlink sequence state.
- Sampling at `samplingIntervalSec` and upload at `uploadIntervalSec` from the downlink config (never hard-coded, ICD-001 §5); batches of one participation and one source, ascending `seq`, at most 500 reports; delete every report of a batch on `200` (ICD-001 §2.4); retry with exponential backoff and jitter on network errors and `5xx`; `404 participation.not-found` retried for 60 s; `403` stops collection.
- Collection follows the downlink `collection.mode` (`scanning`, `safety`, `stop`) and the participation state (FR-515).
- `purgeIncidentData(incidentId)`: one operation, keeps only own unsent reports (FR-1009, FR-1010, FR-1012, NFR-606).
- AC:
  1. Reports buffered while offline are uploaded in order after reconnection, also after a page reload in between (FR-505 AC 2, AC 3).
  2. 8 hours of reports at the default interval fit and upload (NFR-301, simulated clock test).
  3. No report is produced in `joined` or `paused` outside safety mode, or after check-out (FR-515 AC 1, AC 3).
  4. After purge, the store holds no incident data except own unsent reports (test per FR-1009, FR-1010, FR-1012).

Dependencies: S8-03.

**S8-05: Priority outbox and downlink processor.** Owner: `core/outbox`, `core/downlink`.
- Outbox: priority events persisted before sending, sent immediately, retried until `202` or a non-retryable `4xx`, also after reload; delivery state per event (`pending`, `delivered`) (FR-508, NFR-303). Check-out uploads buffered reports first (FR-317 AC 3) and stays pending until `check-out-confirmed` (AC 4).
- Downlink: processed by `recipientSeq`; a gap triggers a pull from the last contiguous sequence; `incident-disconnect`, `participation-removed`, `user-blocked`, `purge-incident-data` are processed first and purge immediately (ICD-001 §4.2 rules 1 to 3); unknown types are kept by `recipientSeq` and shown generically (OQ-061 decision); delivery ack by `throughSeq` and user ack for `requiresAck` messages (FR-811 AC 2).
- The field hub (`/hubs/field`) is not connected in Sprint 8 (user subscription is Sprint 9); the loopback delivers by piggyback and pull only.
- AC:
  1. An SOS created offline, followed by a reload, is delivered after reconnection (NFR-303 AC 1, browser-level test).
  2. A repeated send of the same event returns the original result and shows one event.
  3. Messages arriving out of order are applied in `recipientSeq` order, once each.
  4. A purge-type message is processed before any other message in the same response.
  5. An unknown type does not stall later messages.

Dependencies: S8-04.

**S8-06: Sign-in with Keycloak.** Owner: `core/session`, `deploy/keycloak`, `deploy/compose`.
- New public client `field-web` in `deploy/keycloak/realm-sar.json` (Authorization Code + PKCE), redirect URIs and web origins from a `${FIELD_PUBLIC_ORIGIN}` placeholder (default `http://localhost:5174`), like `c2-web`; the edge gateway `AllowedOrigins` gets the field origin.
- `oidc-client-ts` session: sign in, create account (Keycloak registration page), token refresh, logout (FR-103 AC 2: blocked while participating, the UI asks to check out first), `session.revoked` and `401` handling.
- `/v1/me` through the generated `packages/api-client` for display name and capabilities; the UI gates the critical actions and scanning by `reports.critical.send` and `scan.operate` (ADR-0013).
- AC:
  1. With Compose running, a new account registers and signs in on the iPhone over Tailscale (manual check, recorded in the report) and in a Playwright test against Compose.
  2. A token without `scan.operate` hides Start scan (unit test).
  3. `tools/keycloak-check` passes with the new client.

Dependencies: S8-02.

**S8-07: Field runbook and demo helper.** Owner: `deploy/compose`, `docs/runbooks`.
- `docs/runbooks/field-web-demo.md`: start the stack, run the field app, Tailscale Serve for the field port, install on the iPhone, the developer panel, the demo steps of §5. At most one page.
- `scripts/field-serve.sh` (or an npm script): starts the dev server and prints the `tailscale serve` command and the URL.
- AC: the Product Owner can run §5 from the runbook alone.

Dependencies: S8-04, S8-05, S8-06.

**S8-08: Device results record (Product Owner, with Claude Code).** Owner: `docs/research`.
- The Product Owner sends the prototype page results (findings follow-ups 1 to 6: 5-minute lock, Low Power Mode, notification test, standing-still and pattern walk). Claude Code adds them to the findings document and lists any effect on the readiness items (`field-web-direction.md` §5) or on OQ-063 as new open questions.
- AC: the findings document has a "Run 2" section; any proposed change is an open question, not an edit of a decision.

Dependencies: none (any time in the sprint).

### 7.3 Field UI (Antigravity, after the gate report)

All UI tasks follow `docs/design/field-web-direction.md`, `docs/conventions/field-web.md`, and ADR-0026. All text comes from `packages/i18n` (`field-ui` for UI keys, `field-codes` read-only); actions are gated by capability (ADR-0013). Screens use only `core/index.ts` and `core/react.ts`; they never call the gateway or the store directly. Every task delivers Hebrew and English screenshots at iPhone 15 Pro size (393 × 852).

**S8-20: Field design foundation.** Owner: `src/ui`.
- Tokens (`field-web-direction.md` §2), Heebo self-hosted, Tabler icons through one `Icon` wrapper, safe-area handling.
- Primitives: `Button` (primary 56 px, secondary 48 px), `StatusChip`, `Card`, `BottomSheet` (two heights), `Toast`, `FullScreenMessage`, `HoldToConfirm` (1.5 s ring, accessible alternative), `ExerciseBanner`, `Checklist`.
- AC:
  1. Component tests for each primitive, including `HoldToConfirm` releasing early (nothing sent) and the keyboard path.
  2. Contrast pairs at 4.5:1 or more (automated check, as in the C2).
  3. A gallery route in dev builds shows every primitive in both directions.

Dependencies: gate.

**S8-21: Sign-in, incidents, join, and waiting screens.** Owner: `features/onboarding`.
- Sign-in, Incidents (FR-301), Join with the data notice (FR-303), Waiting (FR-305, FR-306 with cancel), EXERCISE banner rules (FR-217), language switch.
- AC:
  1. Join cannot be requested without the notice checkbox (FR-303 AC 1).
  2. "Not accepting joins" incidents cannot be joined (FR-301 AC 2).
  3. The banner shows on incident screens only (FR-217 AC 2).
  4. Empty, loading, and error states have tests.

Dependencies: S8-20.

**S8-22: Map module.** Owner: `src/map`.
- MapLibre map with the field dark style (OpenFreeMap tiles), follow mode and re-center, 2D with a tilt toggle; layers of `field-web-direction.md` §4.1 from the core `map data` store: search area, task area, own track, own position with heading and accuracy circle (amber above the threshold, FR-512).
- AC:
  1. Descriptor tests for every layer, including the accuracy color switch.
  2. Only `src/map` imports `maplibre-gl` (architecture test from S8-01 passes).
  3. Smooth on the iPhone (Product Owner check in the report: no visible stutter while walking).

Dependencies: S8-20.

**S8-23: Readiness check.** Owner: `features/readiness`.
- The checklist of `field-web-direction.md` §5, with fix instructions per item, the "Add to Home Screen" guide, enabling sound, and the live GPS settling value. Runs before join and before Start scan (FR-304); a blocking item that appears while scanning shows a fix banner (AC 5).
- AC:
  1. Each blocking item prevents the action and shows its instruction (FR-304 AC 1–2); nothing is sent (AC 3).
  2. Warning items allow the action (AC 4).
  3. Battery shows "not available" on iOS instead of a value.

Dependencies: S8-20.

**S8-24: Field screen.** Owner: `features/field`.
- Map (from S8-22), top status bar, bottom sheet with Start scan, Pause, Resume, task and team details, time and distance, hidden-time notice, Check out entry (`field-web-direction.md` §4.2, §4.3).
- AC:
  1. The collection chip shows the state at all times (FR-515 AC 4); the link chip shows "Saving locally · N" while offline (FR-505 AC 1).
  2. Start scan only from `joined` after readiness (FR-503 AC 1).
  3. Primary controls sit in the lower third; targets ≥ 48 px (NFR-905 audit in the report).

Dependencies: S8-22, S8-23.

**S8-25: Critical actions.** Owner: `features/critical-actions`.
- The SOS button on every participating screen, the action panel with hold-to-send SOS, Subject found, Critical finding; Sending → Delivered; Add details; Cancel as false alarm; the persistent SOS strip until resolved (FR-806, FR-807, FR-508 AC 3).
- AC:
  1. Reachable in one interaction from every field screen (NFR-903, UI test per screen).
  2. Available from `awaiting-team` until check-out, also when paused and after a disconnect (FR-806 AC 2).
  3. A short tap sends nothing (FR-806 AC 1).

Dependencies: S8-20.

**S8-26: Critical messages, toasts, disconnect, and check-out.** Owner: `features/messages`, `features/checkout`.
- Full-screen critical message with queue, sound, Acknowledge (FR-811 AC 2); toasts for field notifications and resolved events; the disconnected or removed screen (FR-1008 AC 3); check-out with the optional task outcome, pending state, and the summary (FR-317).
- AC:
  1. A `requiresAck` message stays until acknowledged; Escape and back do not close it.
  2. Two queued messages show "1 of 2".
  3. After a purge-type message, no incident data is visible on any screen (test with the fixture).
  4. Check-out shows pending until confirmed (FR-317 AC 4).

Dependencies: S8-20, S8-24.

**S8-27: Field E2E, screenshots, and audit.** Owner: `apps/field-web` E2E.
- Playwright on WebKit with the iPhone device profile, against the fixture: demo steps 3 to 13 (the sign-in step mocked), offline and reload cases, RTL and LTR.
- Screenshots of every screen in Hebrew and English; an accessibility scan (axe) and a Lighthouse PWA and accessibility run, scores in the report.
- AC:
  1. The specs pass.
  2. The screenshots and scores are in the end report (§8.1).

Dependencies: S8-21 to S8-26.

### 7.4 Integration

**S8-14: Lane PRs to `main`.** Owner: each lane for its own branch. Same rules as S7-14: one PR per lane, Claude Code merged first, then Antigravity; tasks with AC status, local check results, open items, and new open questions in each PR. Do not merge.

Dependencies: every other task of the lane.

## 8. Execution Lanes

| Lane | Tasks, in order | Why this lane |
|---|---|---|
| Claude Code (`sprint-08/claude-code`) | S8-00 → S8-01 → S8-02 → **gate report** → S8-03 → S8-04 → S8-05 → S8-06 → S8-07 → S8-08 (when results arrive) → S8-14 | Contract-bound logic, schema validation, storage, ordering and retry rules, Keycloak and Compose changes: the parts where a subtle bug breaks data and where the repo rules and contracts matter most |
| Antigravity (`sprint-08/antigravity`) | (after the gate report) S8-20 → S8-21 → S8-22 → S8-23 → S8-24 → S8-25 → S8-26 → S8-27 → S8-14 | Visual work with fast iteration and screenshots; works only against the stable core API and the fixture, so it needs no backend |
| Product Owner | Merge this planning PR; forward the gate report; send the device results (S8-08); run the demo on the iPhone; merge the two PRs (Claude Code first) | |

**File ownership (two writers never touch the same file):**

| Path | Writer |
|---|---|
| `apps/field-web/src/core/**`, `apps/field-web/fixtures/**`, `apps/field-web/` root config files (`package.json`, `vite.config.ts`, `tsconfig.json`, lint configs, `public/manifest.webmanifest`, `public/sw.js`) | Claude Code |
| `apps/field-web/src/app/**` | Claude Code until the gate (skeleton); Antigravity after the gate |
| `apps/field-web/src/ui/**`, `src/map/**`, `src/features/**`, `apps/field-web/e2e/**`, `public/icons/**` | Antigravity |
| `packages/i18n/locales/*/field-codes.json` | Claude Code |
| `packages/i18n/locales/*/field-ui.json` | Antigravity (Claude Code creates the empty file in S8-01) |
| `deploy/**`, `scripts/**`, `docs/runbooks/**`, `docs/conventions/field-web.md`, `docs/research/**` | Claude Code |
| `docs/open-questions.md` | Both, append only: Claude Code uses OQ-090 to OQ-099, Antigravity OQ-100 to OQ-119 |

A new dependency that the UI lane needs (for example `@fontsource/heebo`, `@tabler/icons-react`) is listed in the Antigravity start brief; Claude Code adds it to `apps/field-web/package.json` in S8-01 so the lock file has one writer. If Antigravity still needs a new package later, it records an open question with its interim choice and adds the package in its own PR; the Product Owner resolves the lock-file conflict at the second merge.

### 8.1 Run rules (both lanes)

Sprint 7 §8.1 applies unchanged, with `sprint-07` replaced by `sprint-08`, S7 task IDs by S8 IDs, and the OQ ranges of the table above. In short: start brief, own branch only, reviewer checklist before each push, local checks (`npm run format:check && npm run lint && npm test && npm run build`; `dotnet build && dotnet test` only if a .NET project is touched; no Sprint 8 task plans to), never push to `main`, never stop to ask (record an open question with an interim choice), short end report with screenshots and at most five "What to check" steps.

**End report (both lanes and the autopilot, Product Owner request 2026-12-07):** in addition to Sprint 7 §8.1 rule 8, the final report is written **in simple, clear Hebrew** (what was built, what works, what does not, what to check, in plain words without jargon) and includes **screenshots**: every field screen in Hebrew and English at 393 × 852, saved under `docs/design/screenshots/s8/` and embedded in the PR description. The report is posted as the first section of each lane PR and sent as the last chat message.

### 8.3 Autopilot mode (one orchestrator, Product Owner decision 2026-12-07)

The Product Owner gave the sprint a free hand. Instead of starting two tools by hand, one Claude Code session (in T3 Code) may run the whole sprint as an **orchestrator**:

1. It runs the Claude Code lane itself, in order (§8 table), on `sprint-08/claude-code`.
2. When S8-01 and S8-02 are pushed (the gate), it starts the UI lane itself as a subagent in its own git worktree on `sprint-08/antigravity` (the branch keeps this name whichever agent runs it), created from the gate `<sha>`, with the Antigravity brief of §8.2 as its instructions. No Product Owner action is needed at the gate; the gate report goes into the final report instead.
3. **Models:** the orchestrator picks the model per piece of work: the strongest model for contract-bound core logic (S8-02 to S8-06) and for reviews; a fast model for housekeeping (S8-00), runbooks, and screenshot runs; a balanced model for the UI tasks. It records which model did which task in the report.
4. **Parallel work:** the core lane and the UI lane run in parallel after the gate. Inside a lane, tasks run in order. Extra helper subagents are allowed only read-only (reviews with the `reviewer` subagent, test writing with the `qa` subagent in the lane's own worktree), so two writers never touch the same files (§8 ownership table still applies).
5. Everything else of §8.1 applies: no waiting for approval, open questions with interim choices, local checks, reviewer checklist before each push, never push to `main`, never merge. It ends with the two lane PRs (S8-14) and the Hebrew end report with screenshots.
6. If a usage limit or an error stops the run, the orchestrator writes a short "where I stopped" note (task, branch, last commit, next step) as a comment on the planning PR, so a new session can continue from it.

### 8.2 Lane briefs (paste into T3 Code)

**Claude Code brief:**

> You run the Claude Code lane of Sprint 8 (field web app). Read `AGENTS.md`, `docs/backlog/sprint-08.md` (whole file; your tasks are §7.0 to §7.2 and S8-14; run rules §8.1), `docs/adr/0026-interim-web-field-client.md`, `docs/design/field-web-direction.md`, ICD-001, and `docs/research/2026-12-searcher-web-prototype-findings.md`. Work only on `sprint-08/claude-code` (create it from `origin/main` in S8-00). Order: S8-00, S8-01, S8-02, then send me the gate report (§7.1), then S8-03, S8-04, S8-05, S8-06, S8-07, S8-14; S8-08 when I send device results. Respect the file ownership table of §8: never touch `src/ui`, `src/map`, `src/features`, `e2e`, or `field-ui.json` after the gate. Contract-first: every batch, priority event, downlink message, and ack validates against `contracts/schemas/location.schema.json`. Do not change any ICD, ADR, or SRS requirement; record open questions OQ-090 to OQ-099 with your interim choice and continue. Start with a short brief to me, end with a short report.

**Antigravity brief:**

> You run the Antigravity lane of Sprint 8 (field web app UI). Start only after I forward the gate report; create `sprint-08/antigravity` from the gate `<sha>` and never pull later Claude Code commits. Read `AGENTS.md`, `docs/backlog/sprint-08.md` (your tasks are §7.3 and S8-14; run rules §8.1; file ownership §8), `docs/design/field-web-direction.md` (the visual spec, binding), `docs/conventions/field-web.md`, `docs/adr/0026-interim-web-field-client.md`, and `docs/design/ui-direction.md` §2 for the shared look. Order: S8-20 to S8-27, then S8-14. Screens use only `core/index.ts` and `core/react.ts` and the field fixture; never call the gateway or IndexedDB directly; never edit `src/core`, `fixtures`, root config files, or `field-codes.json`. All text from `packages/i18n` (`field-ui`), Hebrew and English, RTL and LTR from logical CSS properties. Every task ends with Hebrew and English screenshots at 393 × 852. Record open questions OQ-100 to OQ-119 with your interim choice and continue. Start with a short brief to me, end with a short report with screenshots.

## 9. Risks and Notes

- **Sprint size.** 17 tasks. The cut line, in order: (1) S8-27 Lighthouse and axe runs (keep the E2E specs); (2) the tilt toggle and the gallery route; (3) S8-07 helper script (keep the runbook). The sprint goal does not depend on them.
- **The loopback can hide contract gaps.** Mitigation: every message the core sends or receives validates against the real schemas (S8-02 AC 2), and the provisional operations are marked in code and listed in OQ-065, which drives the Sprint 9 ICD revision.
- **iPhone-only behavior** (wake lock, hidden page, sound gesture, install). The Product Owner's device check in the Claude Code report covers it; WebKit Playwright covers layout only.
- **Sunlight readability of a dark UI.** Higher contrast and opaque cards (`field-web-direction.md` §1); a light theme is a backlog idea.
- **Expectations.** The web client is foreground-only. The demo and the runbook say so; it never replaces the React Native app for real searches (ADR-0026).
- **CI (D9).** Local checks only; a full CI run before merge when available.

## 10. Dependency Overview

```mermaid
flowchart LR
  P[Planning PR: ADR-0026, design, docs] --> S800[S8-00 Branch + issues + S7 closing]
  S800 --> S801[S8-01 field-web skeleton + PWA] --> S802[S8-02 Core API + fixture + loopback]
  S802 --> G{{Gate report to PO}}
  S802 --> S803[S8-03 Location provider] --> S804[S8-04 Pipeline + store] --> S805[S8-05 Outbox + downlink]
  S802 --> S806[S8-06 Keycloak sign-in]
  S804 & S805 & S806 --> S807[S8-07 Runbook]
  S808[S8-08 Device results]
  G --> S820[S8-20 Design foundation]
  S820 --> S821[S8-21 Onboarding screens]
  S820 --> S822[S8-22 Map]
  S820 --> S823[S8-23 Readiness]
  S822 & S823 --> S824[S8-24 Field screen]
  S820 --> S825[S8-25 Critical actions]
  S824 --> S826[S8-26 Messages + check-out]
  S821 & S825 & S826 --> S827[S8-27 E2E + screenshots]
  S807 & S827 --> S814[S8-14 Two lane PRs]
```
