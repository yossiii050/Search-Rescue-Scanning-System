# Team Leader Field Actions: Contract Check (S9-11)

| Field | Value |
|---|---|
| Version | v1.0 (design note, no code) |
| Date | 2026-12-09 |
| Task | Sprint 9 S9-11 (`docs/backlog/sprint-09.md` §4.3); scope of S9-12 in §4 |
| Related | FR-316, FR-305 AC 4, FR-405, FR-112, FR-404; ICD-004 v0.7 §1.14–§1.21, §4; ICD-001 v0.4 §4; ICD-005 §3; ADR-0013, ADR-0024 rules 7, 12, 15; ADR-0025 rules 13, 15; ADR-0026; `docs/design/field-web-direction.md`; OQ-093, OQ-175 to OQ-178 |

## 1. Summary

The field web client can show a Team Leader **only what the server already sends to the leader's own participation**: the team header and the team's current assignment (`FieldParticipationView`, ICD-004 §1.21), and the Team Leader alert copies (downlink `alert`, ICD-001 §4.2, ADR-0025 rule 13). Every Team Leader **command**, the **member roster**, and the **pending join requests** are missing from the contracts. ICD-004 §1.21 rule 7 says so ("not part of v0.7"), and ICD-004 §4 lists them as planned. A fourth gap is in the code, not the contract: the incident-scoped Team Leader capabilities (FR-112, scope `T`) are never granted to a user (§2.4).

S9-12 therefore builds read-only screens from existing data (§4). Everything else waits for an ICD-004 revision. The four gaps are recorded as OQ-175 to OQ-178 (§3).

## 2. Requirement by Requirement

### 2.1 FR-316: Team Leader field view

**Needed on the field client:** the leader's own team members with their state, overlay statuses (communication status, in distress), last position, and time since last update (FR-316). AC 1: only their own team. AC 2: pending Casual join requests for approval (FR-305).

| Item | Existing source | Status |
|---|---|---|
| "I lead team X" | `GET /v1/field/participations/{participationId}` → `FieldParticipationView.team { teamId, name, isLeader }` (ICD-004 §1.21; `operations.schema.json#/$defs/FieldTeam`); core `useParticipation()` → `view.team` | **Available** |
| Member list (ids, names, FR-307 state) | Only on C2 paths: operations snapshot `GET /v1/c2/incidents/{incidentId}/operations-snapshot` (`c2.view`) and `GET /v1/incidents/{incidentId}/accountability` (`accountability.view`, ICD-004 §1.11). A Team Leader holds neither: `c2.view` is not in the TL column of SRS Appendix A, and `accountability.view` is scope `T`, which is not evaluated (§2.4). The accountability list is incident-wide, not filtered by team (AC 1). | **Missing** |
| Communication status, last position, time since update | Telemetry snapshot and `positions` stream of ICD-002 (C2 only, `c2.view`). ICD-004 §1.11 notes that these are joined in the C2, because services make no synchronous calls to each other (ADR-0002 rule 2). | **Missing** |
| Live updates of the team | The field hub `/hubs/field` pushes only the leader's own downlink (ICD-001 §4.4). ADR-0025 rule 15 says that team-wide groups are not needed, and its revisit triggers name "field hub groups, when the Team Leader app needs live team data". | **Missing** |
| Member in trouble (SOS, lost contact, battery critical; subject found, critical finding) | Downlink `alert` copies, `own-team-member` and `sender-team` delivery (ADR-0025 rule 13; ICD-004 §1.18 catalog, ICD-001 §4.2 `AlertPayload`): `alertId, type, level, state, isAcknowledged, concernsParticipationId?, position?, raisedAt`. These copies carry no display name. | **Partly available** (no name) |
| Pending join requests (AC 2) | See §2.2. | **Missing** |

### 2.2 FR-305 AC 4: Team Leader approves a Casual join request into their team

**Needed on the field client:** a list of the incident's pending Casual requests, and an Approve command that moves the requester straight into the leader's team in state `joined`. A Reject command (AC 5) follows from the same screen.

| Item | Existing source | Status |
|---|---|---|
| Pending requests visible to the TL | `join-request-pending` is an Info alert with TL delivery `none` (ICD-004 §1.18). No field read lists participations. | **Missing** |
| Approve into the TL's team | `POST /v1/participations/{participationId}/approve` (`participants.approve`, ICD-004 §1.14; OpenAPI `operations.v1.yaml` `/v1/participations/{participationId}/approve`, `ApproveParticipationRequest { expectedVersion }`). It always moves `pending-approval` to `awaiting-team` (the C2 path, AC 3); it has no "into my team" variant. ADR-0024 rule 7 defers the TL path to the mobile app. | **Missing** |
| Reject | `POST /v1/participations/{participationId}/reject` (`participants.approve`). The endpoint exists, but `T` scope is not evaluated (§2.4), and the TL has no list to pick from. | **Exists, unusable from the field** |
| Capability | `participants.approve`, TL column `T` (SRS Appendix A). `libs/authorization/.../bundles.default.json` `team-leader` grants it with `Scope: ownTeam`, which never allows (§2.4). | **Not effective** |

### 2.3 FR-405: Team Leader distributes the team's task

**Needed on the field client:** the team's accepted task, the member roster, and a command that assigns members to the task and reassigns them at any time (AC 2). AC 1: assigned members see the task (FR-406). Before distribution, a team assignment must be *accepted*, and for a team the respondent is its leader (ADR-0024 rule 15, FR-404).

| Item | Existing source | Status |
|---|---|---|
| The team's current assignment and task area | `FieldParticipationView.assignment { assignmentId, taskId, taskName, geometry, sweepWidthM, instructions?, state }` (ICD-004 §1.21, `FieldAssignment`); core `useParticipation()` → `view.assignment` and `useMapData()` → `taskArea`. The core reads the view again on every `field-notification` (`assignment-offered`, `assignment-ended`, `task-closed`, `task-suspended`, `team-changed`). | **Available** |
| Accept or reject a team assignment (FR-404, precondition of FR-405) | `POST /v1/assignments/{assignmentId}/response` (`tasks.respond`, ICD-004 §1.17) needs `expectedVersion` = the **task** version. `FieldAssignment` has no task version, and no field read returns the task. The endpoint also accepts only simulated respondents today: it is declared with `simulation.manage` and answers any user with `403 auth.capability-missing` (`OperationsEndpoints.cs`, `RespondAsAsync`; ICD-004 §1.1 "mobile sprint"). The same holds for `/v1/assignments/{assignmentId}/outcome` and `/v1/team-invitations/{invitationId}/response`. `tasks.respond` itself is granted unrestricted by the `trained` bundle, so FR-112 does not block FR-404. | **Missing** (user path not implemented; version not readable by the field) |
| Distribute members to the task | No endpoint, no event, no `field-notification` code. ICD-004 §4 lists it as planned. `tasks.distribute` is granted (`T`) but used by no endpoint. | **Missing** |
| Who works on a team task today | ADR-0024 rule 12: every non-terminal member of the team works on the accepted team task, including later joiners, "until Team Leader distribution exists". `operations` sets `taskId` on each member. | **Decided default** (no contract change) |
| Member roster to choose from | See §2.1. | **Missing** |

### 2.4 Cross-cutting: incident-scoped Team Leader capabilities (FR-112)

ADR-0013 rule 3 and ICD-005 §3 rules 2–3 make effective capabilities include active incident-scoped appointments, with qualifier `T` evaluated against the user's own team. In the code today:
- `CapabilityEvaluator.Evaluate` (`libs/authorization/src/Sar.Authorization/CapabilityEvaluator.cs`) allows only grants with scope `Unrestricted`, or `Exercise` in an Exercise incident. A grant with `CapabilityScope.OwnTeam` never allows.
- The `team-leader` bundle is assigned only to a synthetic principal inside `AlertDelivery` (for the `subject-found` copy check). It is never assigned to a real user.
- `GET /v1/me` (ICD-005 §1.3) returns global capabilities only. Its `CapabilityGrant` already has the scope `own-team`, but it carries no incident or team id, so a client could not tell where such a grant applies.

So no `T`-scoped Team Leader command (`participants.approve`, `teams.invite`, `tasks.distribute`, `accountability.view`) succeeds for a user, and the field client cannot gate Team Leader screens on a capability (ADR-0013 rule 5). The contracts are correct; the implementation of FR-112 is missing (OQ-178).

## 3. Open Questions (added to `docs/open-questions.md`)

| ID | Gap | Interim choice (no contract change) |
|---|---|---|
| OQ-175 | FR-316: no field read of the leader's team roster (members, state, comm status, last position, time since update). The alert copy carries no member name. | S9-12 shows only the team header and the members it learns from alert copies, as "Team member" with distance and direction. The full roster waits for an ICD-004 revision. |
| OQ-176 | FR-305 AC 4: no pending list for the TL and no "approve into my team" command. | Deferred. C2 approves (`awaiting-team`) and then moves the participant into the team (`PUT /v1/participations/{participationId}/team`) or invites it. No TL approval UI in S9-12. |
| OQ-177 | FR-405 (and FR-404 for a team): no distribute command, and the field cannot answer a team assignment: `FieldAssignment` has no task version, and the `/response` endpoints accept only simulated respondents (403 for users). | ADR-0024 rule 12 stays: every member works on the team's accepted task. S9-12 shows the assignment read-only. In demos, C2 assigns tasks to individual participants, or to teams whose leader is simulated. |
| OQ-178 | FR-112: incident-scoped TL capabilities (`T`) are never effective for a user (§2.4). | The field client shows its read-only Team Leader screens when `view.team.isLeader` is `true` (ADR-0026 rule 10 asks for capability gating, but FR-316 names no capability and none can be granted today). This is data about the caller's own participation, not a role name, and the server already addresses these copies to the leader. No TL command is offered until FR-112 is implemented. |

The presentation of alert copies (§4.3) is a design choice within the existing contract and ADR-0026 rule 8, so it is not an open question. It is listed under the decisions of S9-11 in the Sprint 9 report. OQ-093 (alert copies processed but not shown) is closed by S9-12 in practice; its status is left to S9-04 or the Product Owner.

## 4. S9-12 Scope and Acceptance Criteria

### 4.1 Rules

- **Read-only.** S9-12 sends no new request to the server. It adds no endpoint, contract, ICD, or `packages/api-client` change.
- **Shown only to the leader.** The Team Leader screens appear only while `useParticipation()` is `participating`, `view.fieldDataAvailable` is `true`, and `view.team?.isLeader === true` (OQ-178).
- **Ownership** (Sprint 8 §8 table):
  - The core part (§4.2) and `field-codes.json` belong to the Claude Code lane and land first.
  - Screens, `field-ui.json`, and screenshots belong to the Antigravity lane.

### 4.2 Core prerequisite (Claude Code lane, reads existing data only)

| Addition | Source | Behavior |
|---|---|---|
| `stores.teamAlerts` + hook `useTeamAlerts(): TeamAlertsSnapshot` | Downlink `alert` messages, which `engine/downlink.ts` handles silently today. Their sequence is acknowledged as now. | The latest copy per `alertId` (highest `recipientSeq`): `{ alertId, type, level, state, isAcknowledged, concernsParticipationId, position, raisedAt, updatedAt }`, where `updatedAt` is the `createdAt` of the downlink message that carried the copy (`AlertPayload` has no such field). Persisted with the downlink checkpoint. Cleared on every purge-type message, on check-out confirmation, and on a new participation (FR-1008, FR-1012). |
| Toast on a copy | Same messages | A new copy, or a change of `state` or `isAcknowledged`, queues a toast of a new `kind: 'alert'` with `code` = alert type. The existing toast rules apply: at most 2, 5 s each, none over a takeover. |
| Selector `teamAlertPlace(copy, ownPosition)` | `copy.position`, `useMapData().ownPosition`, `core/geo.ts` | `{ distanceM, bearingDeg }`, or `null` when either position is missing. |
| Code groups in `FIELD_CODE_CATALOG` and `field-codes.json` | ICD-004 §1.18 catalog (open catalog, OQ-061) | `alertType`: `sos`, `subject-found`, `critical-finding`, `lost-contact`, `battery-critical`, `unknown`. `alertLevel`: `critical`, `warning`, `info`, `unknown`. `alertState`: `open`, `resolved`, `unknown`. |
| Loopback fixture events | `fixture/field-fixture.ts` | The demo fixture can make the user a team leader and emit alert copies, for the gallery, the tests, and the screenshots. |

### 4.3 Screens

| Screen | Entry | Content | Data source |
|---|---|---|---|
| **My team** (simple roster) | A "My team" row in the expanded bottom sheet (field-web-direction §4.3), leader only | Team name and a "You lead this team" chip. A "Needs attention" list: one row per `concernsParticipationId` with an open copy, showing the alert type label, a level color, "Team member", time since `raisedAt`, and distance and direction when known. Empty state: "No open alerts in your team". A plain line says that the member list is not available in this version (OQ-175). | `view.team`, `useTeamAlerts()`, `teamAlertPlace`, `core.now()` |
| **Team assignment** (card on My team) | Same screen | Task name, assignment state (`field-codes:assignmentState.*`), sweep width in meters, and instructions. "All team members work on this task" (ADR-0024 rule 12). In state `offered`: "Accepting from the field app is not available yet. Contact C2" (OQ-177). Without an assignment: "No task for your team yet". No action buttons. The map already draws the task area. | `view.assignment`, `view.team` |
| **Team alerts** | "Team alerts" link on My team; tap on the strip | All copies, open ones first, then resolved ones, newest first: type, level, state, "C2 acknowledged" when `isAcknowledged`, time since `raisedAt`, distance and direction. Unknown types show a generic label. No Acknowledge button: acknowledgement belongs to C2 (`alerts.acknowledge`). | `useTeamAlerts()` |
| **Team alert strip** (field screen) | Automatic | A persistent red strip under the status bar while any open `critical` copy exists, for example "SOS · Team member · 2 min". It leaves when the copy is resolved. It is not a takeover, because the copies have `requiresAck = false` (field-web-direction §4.5). | `useTeamAlerts()` |

### 4.4 i18n keys (Hebrew and English)

`field-codes` (Claude Code), added to the existing namespace:

| Key | English | Hebrew |
|---|---|---|
| `alertType.sos` | SOS | SOS |
| `alertType.subject-found` | Subject found | הנעדר נמצא |
| `alertType.critical-finding` | Critical finding | ממצא קריטי |
| `alertType.lost-contact` | Lost contact | אין קשר |
| `alertType.battery-critical` | Battery critical | סוללה קריטית |
| `alertType.unknown` | Alert | התראה |
| `alertLevel.critical` / `.warning` / `.info` / `.unknown` | Critical / Warning / Info / Alert | קריטי / אזהרה / מידע / התראה |
| `alertState.open` / `.resolved` / `.unknown` | Open / Resolved / Unknown | פתוחה / טופלה / לא ידוע |
| `downlinkType.alert` (exists) | unchanged | unchanged |

`field-ui` (Antigravity), new `team` group:

| Key | English | Hebrew |
|---|---|---|
| `team.entry` | My team | הצוות שלי |
| `team.title` | Team {{name}} | צוות {{name}} |
| `team.youLead` | You lead this team | הצוות בהובלתך |
| `team.needsAttention` | Needs attention | דורש תשומת לב |
| `team.noOpenAlerts` | No open alerts in your team | אין התראות פתוחות בצוות |
| `team.member` | Team member | חבר צוות |
| `team.memberListUnavailable` | The member list is not available in this version. | רשימת חברי הצוות עדיין לא זמינה בגרסה הזו. |
| `team.place` | {{distance}} m {{direction}} | {{distance}} מ' {{direction}} |
| `team.direction.n` … `team.direction.nw` (8 keys) | N, NE, E, SE, S, SW, W, NW | צפון, צפון־מזרח, מזרח, דרום־מזרח, דרום, דרום־מערב, מערב, צפון־מערב |
| `team.ago` | {{time}} ago | לפני {{time}} |
| `team.assignment.title` | Team task | משימת הצוות |
| `team.assignment.allMembers` | All team members work on this task | כל חברי הצוות עובדים על המשימה |
| `team.assignment.offeredNoAnswer` | Accepting from the field app is not available yet. Contact C2. | עדיין אי אפשר לאשר מהאפליקציה. פנו לחמ״ל. |
| `team.assignment.none` | No task for your team yet | עדיין אין משימה לצוות |
| `team.assignment.sweepWidth` | Sweep width {{value}} m | רוחב סריקה {{value}} מ' |
| `team.alerts.title` | Team alerts | התראות הצוות |
| `team.alerts.acknowledgedByC2` | C2 acknowledged | החמ״ל אישר קבלה |
| `team.alerts.empty` | No team alerts | אין התראות צוות |
| `team.alerts.strip` | {{type}} · Team member · {{ago}} | {{type}} · חבר צוות · {{ago}} |
| `team.alerts.toast` | Team alert: {{type}} | התראת צוות: {{type}} |

The Hebrew text follows the existing field namespaces: gender-neutral wording, plural imperatives (פעלו, פנו), and חמ״ל with gershayim for C2. The UI lane may refine the wording, but not the keys.

### 4.5 Acceptance criteria of S9-12

1. With a participation view where `team.isLeader` is `true`, the field screen offers "My team", and My team shows the team name and the leader chip. With `isLeader` `false`, with no team, or with `fieldDataAvailable` `false`, neither the entry nor the Team Leader screens nor the strip appear (component tests for each case).
2. The Team assignment card shows the task name, the assignment state from `field-codes`, the sweep width, the instructions, and "All team members work on this task". In state `offered` it shows the "not available yet" line, and without an assignment it shows the empty state. No control on any Team Leader screen sends a request (component test with a gateway spy).
3. A downlink `alert` copy (fixture or loopback) appears in Team alerts and in "Needs attention" with its type, level, time since `raisedAt` (core clock), and distance and direction when both positions exist. A later copy with the same `alertId` replaces it: `isAcknowledged` shows "C2 acknowledged", and `resolved` moves it out of "Needs attention". An unknown `type` shows the generic label (core unit tests and component tests).
4. While an open `critical` copy exists, the red strip shows on the field screen, and it disappears when the copy is resolved. A new copy or a changed copy also shows a toast under the existing toast rules (at most 2, none over a takeover).
5. After any purge-type downlink message, a check-out, or a new participation, the store and the device storage hold no alert copies, and the Team Leader screens are unreachable (core tests, FR-1008, FR-1012).
6. Every new key exists in Hebrew and English (the i18n parity test passes). The screenshots of My team (with and without a task, with an open SOS copy) and of Team alerts are in Hebrew and English at 393×852, WebKit, deviceScaleFactor 2, under `docs/design/screenshots/s9/`.
7. No file under `contracts/`, `docs/icd/`, `packages/api-client/`, or `services/` changes, and no roster member, pending-request, approval, distribution, or assignment-response feature is added (scope check in the review).

**Out of scope for S9-12** (each needs a missing contract or FR-112):
- The member roster with names, states, comm status, and positions (OQ-175).
- Pending join requests and approval into the team (OQ-176).
- Accepting or rejecting a team assignment, and distributing or reassigning members (OQ-177).
- Any capability-gated Team Leader command (OQ-178).
- A sound or a takeover for alert copies.
