# ICD-004: Operations Bus Events and Minimal API

| Field | Value |
|---|---|
| Version | Draft v0.16 (Sprint 16, accepted by delegation) |
| Date | 2027-01-02 |
| Provider | `operations` |
| Consumers | Bus events: `telemetry`, `coverage`, `realtime-gateway`, `subject-vault` (v0.4). API: C2 web (v0.4), `realtime-gateway` (incident lookup, v0.4), `simulator`, demo tooling, later the mobile app (through the edge gateway) |
| Spec | `contracts/openapi/operations.v1.yaml` (API, extends the existing snapshot spec); `contracts/asyncapi/bus-operations.v1.yaml` (events, new); shared schemas in `contracts/schemas/` |
| Related | ADR-0002, ADR-0003, ADR-0004, ADR-0011, ADR-0013, ADR-0015, ADR-0016, ADR-0021, ADR-0022, ADR-0023, ADR-0024 (v0.5), ADR-0025 (v0.6); ICD-006; ICD-001 §2.3, ICD-002 §4, §5.4, §5.5, ICD-003 §1, §4; ADR-0018; FR-201–216, FR-705, FR-707, FR-901–906, FR-1001, FR-1011, FR-307, FR-308, FR-513, FR-515, FR-516, FR-601, FR-612; FR-302, FR-305–315, FR-318, FR-319, FR-401–412, FR-608 (v0.5); FR-211 AC 2, FR-304 AC 4, FR-509, FR-710, FR-801–811 (v0.6); NFR-104, NFR-402, NFR-803; architecture DD-4 |

This ICD resolves **DD-4a**: the `sar.operations.*` events that `telemetry` and `realtime-gateway` need in Sprint 2, and the minimal `operations` API needed to run an Exercise incident with simulated searchers. **DD-4b** (field real-time hub `/hubs/field`, alerts, teams, tasks, incident closure) was resolved step by step: closure in v0.4, teams and tasks in v0.5, alerts, downlink, and the field hub in v0.6 (ADR-0025).

### Change Log

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-11-25 | Sprint 2 subset (DD-4a). |
| 0.2 | 2026-11-26 | Sprint 3 planning (additive): per-incident coverage settings with history (§2.2, NFR-402, FR-612), optional initial values when opening an incident (§1.2), new endpoint to change them (§1.6), `coverage` added as a consumer. |
| 0.3 | 2026-11-26 | Sprint 4 planning (no wire change): actor identifiers for `changedBy` (§1.7, ICD-005 §1.8; resolves the open item of OQ-017); bearer authentication with Keycloak tokens on every endpoint; `401`/`403` reason codes shared with ICD-005 §1.9. |
| 0.4 | 2026-11-27 | Sprint 5 planning (all changes additive): incident list, lookup, edit, search area, catalogs (§1.8); reference points (§1.9); subjects with visibility tiers and photo (§1.10, ADR-0022); end search, accountability, close (§1.11); event log API (§1.12, ADR-0021); effects on existing endpoints and the actor of simulated participations (§1.13, OQ-034); `incident-updated` produces `closedAt` and adds lifecycle fields, `participation-upserted` adds `endReason` (§2.2, §2.3); new events `subject-upserted`, `reference-point-upserted`, `log-entry-appended` (§2.4–§2.6); log entry type catalog (§6). Opening is now recorded in the log (§1.2 step 4). |
| 0.5 | 2026-11-28 | Sprint 6 planning (all changes additive, ADR-0024): participation management (§1.14: trust level and qualifications for simulated participations, approval, rejection, release, removal, accounted-for marking, team rule for Casual scanning); teams (§1.15); tasks and assignments (§1.16, §1.17); catalogs add `taskTypes` and `taskSweepWidthM`; end search closes or suspends tasks (§1.11, FR-211 AC 1); accountability adds removed participations and `teamId` (§1.11, FR-212 AC 2–3); `participation-upserted` produces `teamId`, `taskId`, adds `qualifications`, `accountedFor` and end reasons `released`, `removed`, `rejected` (§2.3); new events `team-upserted`, `task-upserted` (§2.8, §2.9); `operations` consumes `sar.coverage.updated.v1` task statistics (§2.10); new log types (§6). |
| 0.6 | 2026-12-03 | Sprint 7 planning (all changes additive, ADR-0025; closes DD-4b): alerts (§1.18), critical broadcasts (§1.19), downlink queues and field notifications (§1.20), cross-incident alert summary (§1.18); simulated participations add `batteryPctAtJoin` and `appointments` (§1.3, OQ-042); `Participation` adds `appointments` (§1.5); `IncidentSummary` adds `openedAt`, filled by `operations` in the snapshot and in `incident-updated` (§2.2, ICD-002 v0.8, OQ-044); end search sends the `search-ended-return` broadcast (§1.11, FR-211 AC 2); catalogs add `alertTypes` and `broadcastTemplates`; operations snapshot adds `alerts` and `broadcasts`; new events `alert-upserted`, `broadcast-upserted`, `downlink-enqueued` (§2.11–§2.13); consumed telemetry events (§2.14); new log types (§6). |
| 0.7 | 2026-12-07 | Sprint 8 planning (all changes additive, ADR-0026; resolves OQ-065): user participation for field clients (§1.21): field incident list, join request with data notice, owned participation read with field context, owned state change (`scan.operate`, planned since v0.1); `check-out-confirmed` downlink on a check-out priority event (§1.21 rule 6); new reason codes. |
| 0.8 | 2026-12-09 | Sprint 9 S9-04 (clarifications from the Sprint 8 implementation, no wire change, no schema change; resolves OQ-092, OQ-093, OQ-126, OQ-127, OQ-157; adds the ICD pointer for OQ-125): §1.21 rules 8–13: 5-minute tolerance for a `dataNoticeAcceptedAt` ahead of the server clock; only `trained` and `tl-qualified` as qualification codes of a user participation until identity provides sensitivity; `incident.name` stays present when field data is unavailable; no own endpoint or gateway operation for cancelling a join; `alert` copies on a client without Team Leader screens; `check-out-confirmed` payload stays permissive in v1. |
| 0.9 | 2026-12-26 | Sprint 11 (all changes additive, accepted by delegation): Team Leader actions of field clients (§1.22): own-team capabilities, answering an assignment, team roster (ADR-0028), join requests into the team, task distribution (ADR-0029). |
| 0.10 | 2026-12-26 | Sprint 12 (accepted by delegation): subject data by participation state (§1.10, §1.21; FR-1002). No schema change. |
| 0.11 | 2026-12-26 | Sprint 12 (accepted by delegation): `FieldParticipationView.invitations` (§1.21; FR-310). Additive. |
| 0.12 | 2026-12-26 | Sprint 12 (accepted by delegation): `FieldRosterMember.assignment` (§1.22; FR-408). Additive. |
| 0.13 | 2026-12-27 | Sprint 12 (accepted by delegation): the Team Leader's invitable participants and invitations (§1.22; FR-310); an invitation records the inviting leader, who alone is told of a decline (§1.20). Additive. |
| 0.14 | 2026-12-27 | Accepted by delegation: the roster's `batteryCritical` also follows an open alert that no newer report contradicts (§1.22; FR-316, OQ-212); the `battery-critical` alert keeps the device time of its event in `data` (§1.18). Additive. |
| 0.15 | 2026-12-29 | Sprint 13 (all changes additive, accepted by delegation): the incident-wide disconnect (§1.23; FR-1008), safety tracking with the optional `CollectionWindow.kind` (FR-515), `IncidentSummary.disconnectedAt`, `participation-removed` downlink on removal (§1.14), reason codes `incident.already-disconnected` and `incident.disconnected`, log type `incident-disconnected`. |
| 0.16 | 2027-01-02 | Sprint 16 (additive, accepted by delegation): `phone` on the accountability list from the contact events of `identity` (§1.11); `FieldRosterMember.phone`, `FieldTeam.leaderName` and `leaderPhone` (§1.21, §1.22; FR-1004). Alert `addedTexts`, report-text `addedTexts`, and log type `alert-text-added` (§1.18, §6). A block ends the user's participation (`removed`, `endReason = blocked`) and `AccountabilityItem.blocked` marks it (§1.11, §1.14; FR-113 AC 4-5). |

Common conventions (time, coordinates, catalogs, errors, classification) follow the ICD README. Req. column rule: a field that is not marked optional is required.

---

## 1. API

### 1.1 Endpoints

| Method | Path | Capability | Purpose |
|---|---|---|---|
| `POST` | `/v1/incidents` | `incidents.create` | Open an incident (FR-201, FR-202, FR-207 AC 1). |
| `GET` | `/v1/c2/incidents/{incidentId}/operations-snapshot` | `c2.view` | Operations snapshot (ICD-002 §4, unchanged). |
| `POST` | `/v1/incidents/{incidentId}/simulated-participations` | `simulation.manage` (scope `E`) | Create a simulated participation (FR-513 AC 3, AC 5; ADR-0011 §4). |
| `PUT` | `/v1/incidents/{incidentId}/coverage-settings` | `incidents.settings.edit` | Change the incident's coverage settings (FR-612, NFR-402). Added in v0.2. |
| `POST` | `/v1/participations/{participationId}/state` | `simulation.manage` (scope `E`) for simulated participations; `scan.operate` on an owned participation (active since v0.7, §1.21) | Change the participation state (FR-307 subset). |
| `GET` | `/v1/incidents` | `incidents.view` | Incident list (FR-216). v0.4, §1.8. |
| `GET` | `/v1/incidents/{incidentId}` | `incidents.view` | One incident (FR-216 AC 2; lookup by `realtime-gateway`, ICD-002 §2.2 rule 3). v0.4. |
| `PATCH` | `/v1/incidents/{incidentId}` | `incidents.edit` | Edit name, type, sensitivity (FR-204). v0.4. |
| `PUT` | `/v1/incidents/{incidentId}/search-area` | `incidents.searcharea.edit` | Change the search-area radius (FR-207). v0.4. |
| `GET` | `/v1/catalogs` | `c2.view` | Catalog codes and search-area limits (FR-203, FR-205). v0.4. |
| `POST` | `/v1/incidents/{incidentId}/reference-points` | `incidents.refpoints.manage` | Add a reference point (FR-206). v0.4, §1.9. |
| `PATCH` | `/v1/reference-points/{referencePointId}` | `incidents.refpoints.manage` | Edit or move a reference point (FR-206). v0.4. |
| `POST` | `/v1/incidents/{incidentId}/subjects` | `subjects.manage` | Add a subject (FR-208). v0.4, §1.10. |
| `GET` | `/v1/incidents/{incidentId}/subjects` | `subjects.view.basic` | Subjects of the incident, filtered by tier (FR-1001). v0.4. |
| `PATCH` | `/v1/subjects/{subjectId}` | `subjects.manage` | Edit non-sensitive fields (FR-209). v0.4. |
| `POST` | `/v1/subjects/{subjectId}/resolve` | `subjects.resolve` | Resolve a subject (FR-210). v0.4. |
| `PUT`, `DELETE` | `/v1/subjects/{subjectId}/photo` | `subjects.manage` | Upload or remove the photo (FR-208, ADR-0022 rules 11–13). v0.4. |
| `GET` | `/v1/subjects/{subjectId}/photo` | `subjects.view.basic` | Photo (JPEG). v0.4. |
| `POST` | `/v1/incidents/{incidentId}/end-search` | `incidents.endsearch` | End the search (FR-211 subset). v0.4, §1.11. |
| `GET` | `/v1/incidents/{incidentId}/accountability` | `accountability.view` | Accountability list (FR-212 subset). v0.4. |
| `POST` | `/v1/incidents/{incidentId}/close` | `incidents.close`; `incidents.close.override` with an override | Close the incident (FR-213, FR-214). v0.4. |
| `GET` | `/v1/incidents/{incidentId}/log` | `log.view` | Event log page (FR-901, FR-905, FR-906). v0.4, §1.12. |
| `POST` | `/v1/incidents/{incidentId}/log` | `log.write` | Manual entry (FR-903). v0.4. |
| `POST` | `/v1/incidents/{incidentId}/log/{entryId}/corrections` | `log.write` | Correction (FR-904 AC 2). v0.4. |
| `POST` | `/v1/participations/{participationId}/approve` | `participants.approve` | Approve a pending participation (FR-305 AC 3). v0.5, §1.14. |
| `POST` | `/v1/participations/{participationId}/reject` | `participants.approve` | Reject a pending participation (FR-305 AC 5). v0.5. |
| `POST` | `/v1/participations/{participationId}/release` | `participants.release` | Release (FR-318). v0.5. |
| `POST` | `/v1/participations/{participationId}/remove` | `participants.remove` | Remove (FR-319). v0.5. |
| `POST` | `/v1/participations/{participationId}/accounted-for` | `participants.remove` | Mark a removed participation accounted for (FR-212 AC 2), also one that a block removed. v0.5. |
| `PUT` | `/v1/participations/{participationId}/team` | `teams.manage` | Move into, between, or out of teams (FR-313). v0.5, §1.15. |
| `POST` | `/v1/incidents/{incidentId}/teams` | `teams.manage` | Create a team (FR-309). v0.5. |
| `PATCH` | `/v1/teams/{teamId}` | `teams.manage` | Rename; set supervision mode (FR-314 AC 3). v0.5. |
| `PUT` | `/v1/teams/{teamId}/leader` | `teams.manage` | Appoint or replace the Team Leader (FR-309, FR-314). v0.5. |
| `POST` | `/v1/teams/{teamId}/invitations` | `teams.invite` | Invite a participation (FR-310). v0.5. |
| `POST` | `/v1/team-invitations/{invitationId}/response` | `incidents.join` on an owned participation; `simulation.manage` (scope `E`) for a simulated invitee | Accept or decline (FR-310 AC 1–3). v0.5. |
| `POST` | `/v1/incidents/{incidentId}/tasks` | `tasks.manage` | Create a task (FR-401, FR-402). v0.5, §1.16. |
| `PATCH` | `/v1/tasks/{taskId}` | `tasks.manage` | Re-task: name, geometry, sweep width, instructions (FR-410). v0.5. |
| `POST` | `/v1/tasks/{taskId}/close` | `tasks.manage` | Close a reported task (FR-412). v0.5. |
| `POST` | `/v1/tasks/{taskId}/suspend` | `tasks.manage` | Suspend a task (FR-412). v0.5. |
| `POST` | `/v1/tasks/{taskId}/assignments` | `tasks.manage` | Assign (FR-403). v0.5, §1.17. |
| `POST` | `/v1/assignments/{assignmentId}/cancel` | `tasks.manage` | Cancel an assignment (FR-410 reassignment). v0.5. |
| `POST` | `/v1/assignments/{assignmentId}/response` | `tasks.respond` (mobile sprint); `simulation.manage` (scope `E`) for a simulated respondent | Accept or reject (FR-404). v0.5. |
| `POST` | `/v1/assignments/{assignmentId}/outcome` | `tasks.respond` (mobile sprint); `simulation.manage` (scope `E`) for a simulated respondent | Report the outcome (FR-408). v0.5. |
| `POST` | `/v1/incidents/{incidentId}/disconnect` | `incidents.killswitch` | Cut field access to the incident; it cannot be undone (FR-1008). v0.15, §1.23. |
| `GET` | `/v1/field/incidents` | `incidents.join` | Field incident list with the caller's active participation (FR-301). v0.7, §1.21. |
| `POST` | `/v1/incidents/{incidentId}/participations` | `incidents.join` | Join request by the calling user (FR-302, FR-303, FR-305). v0.7, §1.21. |
| `GET` | `/v1/field/participations/{participationId}` | `incidents.join` on an owned participation | The caller's participation with its field context (FR-306, FR-406 subset). v0.7, §1.21. |
| `GET` | `/v1/incidents/{incidentId}/alerts?state=` | `c2.view` | Alerts of the incident; `subject-found` only with `alerts.subjectfound.receive` (FR-801, FR-809). v0.6, §1.18. |
| `POST` | `/v1/alerts/{alertId}/acknowledge` | `alerts.acknowledge` | Acknowledge a Critical alert (FR-802). v0.6. |
| `POST` | `/v1/alerts/{alertId}/handle` | `alerts.acknowledge` | Mark a Warning or a Critical finding handled (FR-803, FR-810). v0.6. |
| `POST` | `/v1/alerts/{alertId}/resolve-sos` | `sos.resolve` | Resolve an SOS with a note (FR-808). v0.6. |
| `POST` | `/v1/alerts/{alertId}/verification` | `reports.verify` | Verify or reject a Subject found report (FR-809). v0.6. |
| `GET` | `/v1/alerts/{alertId}/report-text` | `alerts.subjectfound.receive` | Sensitive text of a Subject found report (FR-809). v0.6. |
| `GET` | `/v1/c2/alerts/summary` | `c2.view` | Unacknowledged Critical alerts per open incident (FR-710). v0.6. |
| `POST` | `/v1/incidents/{incidentId}/broadcasts` | `broadcast.critical.send` | Send a critical broadcast (FR-811). v0.6, §1.19. |
| `GET` | `/v1/incidents/{incidentId}/broadcasts` | `c2.view` | Broadcasts with per-recipient delivery status (FR-509 AC 3, FR-811 AC 3). v0.6. |

All mutating endpoints of v0.4 reject a change to a closed incident with `422 incident.not-open` (FR-214 AC 1). Capabilities with qualifier E (SRS Appendix A) are evaluated against the incident's `mode`.

Synchronous calls between services (ADR-0002 rule 2): only `realtime-gateway` → `GET /v1/incidents/{incidentId}`, on an incident-cache miss, with the `realtime-gateway` client credentials (v0.4, ICD-002 §2.2 rule 3). The gateway degrades to `incident.lookup-unavailable` when `operations` does not answer within 2 s.

### 1.2 `POST /v1/incidents`

Request `OpenIncidentRequest`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `name` | string (1–200) | Yes | Pers | Incident name. |
| `primaryReferencePoint` | `{ lat, lon }` | Yes | Pers | Location of the primary reference point (type, time, and source are completed later, FR-201 AC 3). |
| `mode` | string | Optional | Int | `exercise` or `real`. When absent, the deployment's default mode is used. |
| `type` | string | Optional | Int | Incident type code (§1.8 catalogs, FR-203). Default `other`. Added in v0.4. |
| `sensitivity` | string | Optional | Int | `standard` (default) or `sensitive` (FR-203 AC 2). Added in v0.4. |
| `coverageSettings` | `CoverageSettingsInput` | Optional | Int | Initial coverage settings (§1.6). Absent fields take the deployment defaults. Added in v0.2. |

Processing:
1. The incident is created in state `open`, with a new `incidentId`, `openedAt`, mode, and the default search area: a circle centered on the primary reference point with the configured default radius (FR-201 AC 1, FR-207 AC 1).
2. Incident settings are initialized from the deployment defaults (NFR-402), see §2.2; coverage settings from `coverageSettings` where given. Values outside the allowed limits are rejected (`422 settings.out-of-range`).
3. The incident and its `incident-updated` event are committed in one transaction (outbox, ADR-0003). The operations-stream sequence is assigned in the same transaction (§3).
4. The opening is recorded in the event log in the same transaction (`incident-opened`, FR-201 AC 4; ADR-0021 rule 2). Since v0.4.

Response `201 Created`: `IncidentSummary` (ICD-002 §5.5), `Location: /v1/incidents/{incidentId}`.

| Status | `reasonCode` | Meaning |
|---|---|---|
| `400` | `request.schema-invalid` | Missing name or reference point, or malformed body (FR-201 AC 2). |
| `422` | `incident.mode-not-allowed` | The requested mode is not allowed by deployment configuration (FR-202 AC 1; v1 allows only `exercise`). |
| `422` | `settings.out-of-range` | A coverage setting is outside its allowed limits (FR-612 AC 2). Problem Details include `field`. Added in v0.2. |

### 1.3 `POST /v1/incidents/{incidentId}/simulated-participations`

Request `CreateSimulatedParticipationRequest`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `displayName` | string (1–100) | Yes | Pers | Shown in the C2 participant list. |
| `requestId` | uuid | Yes | Int | Client-generated idempotency key; a repeated `requestId` returns the original result. |
| `trustLevel` | string | Optional | Int | v0.5. `casual`, `trained` (default), `tl-qualified`. |
| `qualifications` | string[] | Optional | Int | v0.5. Qualification codes (identity qualification catalog, ICD-005); default empty. Unknown codes are accepted as given (the C2 shows an unknown code as is). |
| `batteryPctAtJoin` | number (0–100) | Optional | Int | v0.6. Battery level reported by the (simulated) device when joining. Below the incident's `lowBatteryPct` it raises the `low-battery-at-join` Warning (FR-304 AC 4, ADR-0025 rule 10). |
| `appointments` | string[] | Optional | Int | v0.6. Incident appointments; only `incident-commander` (ADR-0025 rule 19, OQ-042). At most one participation per incident holds it: `409 participation.appointment-taken`. |

Processing: the participation is created with `isSimulated = true` (FR-513 AC 3, AC 5; A-SRS-25), version 1, in state `joined`, or in `pending-approval` when `trustLevel = casual` (v0.5, FR-305 AC 1–2).

Response `201 Created`: `Participation` (§1.5).

| Status | `reasonCode` | Meaning |
|---|---|---|
| `404` | `incident.not-found` | |
| `422` | `incident.not-exercise` | The incident is not in Exercise mode (FR-513 AC 1). |
| `422` | `incident.not-open` | The incident is not open. |

### 1.4 `POST /v1/participations/{participationId}/state`

Request `ChangeParticipationStateRequest`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `targetState` | string | Yes | Int | Sprint 2 subset: `joined`, `scanning`, `paused`, `checked-out`. |
| `expectedVersion` | int | Yes | Int | ADR-0015 rule 2. |

Allowed transitions (FR-307 AC 1 subset): `joined` ↔ `scanning`; `scanning` ↔ `paused`; any non-terminal state → `checked-out`. `checked-out` is terminal. v0.5: the other FR-307 transitions are made by the commands of §1.14 and §1.15; a `casual` participation without a team cannot enter `scanning` (`422 participation.team-required`, FR-311 AC 1).

Response `200 OK`: `Participation` (§1.5).

| Status | `reasonCode` | Meaning |
|---|---|---|
| `404` | `participation.not-found` | |
| `409` | `concurrency.version-conflict` | `expectedVersion` differs from the current version. Problem Details include `currentVersion`, `changedAt`, and `changedBy` (ADR-0015 rule 3). |
| `422` | `participation.transition-not-allowed` | Transition not in the allowed set (FR-307 AC 2). |

### 1.5 `Participation`

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `participationId` | uuid | Yes | Int | |
| `incidentId` | uuid | Yes | Int | |
| `displayName` | string | Yes | Pers | |
| `state` | string | Yes | Int | FR-307 codes: `pending-approval`, `awaiting-team`, `joined`, `scanning`, `paused`, `checked-out`, `removed`, `rejected`. |
| `trustLevel` | string | Yes | Int | `casual`, `trained`, `tl-qualified`. |
| `isSimulated` | boolean | Yes | Int | |
| `qualifications` | string[] | Optional | Int | v0.5. Always sent by v0.5+ producers (empty when none). |
| `teamId`, `taskId` | uuid | Optional | Int | v0.5 (ADR-0024 rules 2, 12). |
| `endReason` | string | Optional | Int | v0.4 codes plus `released`, `removed`, `rejected` (v0.5), `blocked` (v0.16). |
| `accountedFor` | `{ note, by, at }` | Optional | Pers | v0.5. Set by §1.14 accounted-for; `note` 1–1000 characters, `by` actor identifier. |
| `appointments` | string[] | Optional | Int | v0.6. Incident appointments (`incident-commander`, ADR-0025 rule 19). Always sent by v0.6+ producers (empty when none). The Team Leader appointment stays on `Team.leaderParticipationId`. |
| `version` | int | Yes | Int | ADR-0015. |

### 1.6 `PUT /v1/incidents/{incidentId}/coverage-settings`

Added in v0.2. Request `ChangeCoverageSettingsRequest`: `{ settings: CoverageSettingsInput, expectedVersion }` (incident `version`, ADR-0015).

`CoverageSettingsInput` (all fields optional; an absent field keeps its current value):

| Field | Type | Default (NFR-402 *initial*) | Allowed range (deployment configuration, initial) | Description |
|---|---|---|---|---|
| `sweepWidthM` | number | 20 | 2–200 | Incident default sweep width (FR-601, FR-612). |
| `rejectionAccuracyM` | number | 50 | 5–500, and > `lowAccuracyThresholdM` | Reports with worse accuracy add no coverage (FR-603). |
| `onFootSpeedThresholdKmh` | number | 10 | 2–50 | FR-604. |
| `maxPlausibleSpeedKmh` | number | 150 | 20–1000, and > `onFootSpeedThresholdKmh` | FR-603. |
| `gapTimeSec` | number | 120 | 10–3600 | FR-606. |
| `gapDistanceM` | number | 100 | 5–5000 | FR-606. |

Processing: the change is committed with a new entry in the coverage settings history, `effectiveFrom` = commit time (server), and the incident `version` is incremented. The change applies to coverage recorded after `effectiveFrom`; earlier coverage keeps its values (FR-612 AC 1). The `lowAccuracyThresholdM` stays in `IncidentTelemetrySettings` (§2.2): it is applied at ingestion by `telemetry`, and `coverage` uses each report's `lowAccuracy` flag (ADR-0018 rule 2). Changing telemetry settings is not part of v0.2.

Response `200 OK`: `IncidentSummary` (ICD-002 §5.5).

| Status | `reasonCode` | Meaning |
|---|---|---|
| `404` | `incident.not-found` | |
| `409` | `concurrency.version-conflict` | As in §1.4. |
| `422` | `settings.out-of-range` | As in §1.2. |
| `422` | `incident.not-open` | |

---

### 1.7 Actor Identifiers and Authentication (v0.3)

- `changedBy` (in 409 Problem Details, ADR-0015 rule 3, and wherever a change records its author) is an optional non-empty string holding an **actor identifier** (ICD-005 §1.8): the token `sub` for a user, `client:<clientId>` for a service client (for example `client:simulator`), `system` for actions the service takes itself. The schema type is unchanged.
- Every endpoint requires `Authorization: Bearer <access token>` from realm `sar` (ADR-0007). Authentication and authorization failures use the shared codes `401 auth.unauthenticated`, `403 auth.capability-missing`, `403 auth.user-blocked` (ICD-005 §1.9). Capability scope qualifier E is evaluated against the incident's `mode` (ICD-005 §3 rule 3).

### 1.8 Incident List, Lookup, Edit, Search Area, Catalogs (v0.4)

`IncidentListItem` (response of `GET /v1/incidents` items and of `GET /v1/incidents/{incidentId}`):

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `incident` | `IncidentSummary` | Yes | Pers | ICD-002 §5.5 (v0.6 adds `type`, `sensitivity`). |
| `openedAt` | time | Yes | Int | |
| `closedAt` | time | Optional | Int | |
| `outcome` | string | Optional | Int | Incident outcome code, once closed (FR-213). |
| `activeParticipantCount` | int ≥ 0 | Yes | Int | Participations not in a terminal state (FR-216). |

`GET /v1/incidents?state=open|closed&cursor=&limit=`: newest `openedAt` first; `state` optional (both when absent); `limit` 1–100, default 50. Response `{ items: [IncidentListItem], nextCursor? }`.

`PATCH /v1/incidents/{incidentId}`, request `EditIncidentRequest`: `{ name?, type?, sensitivity?, expectedVersion }` (at least one field). `mode` is not editable (FR-202 AC 2): a body containing `mode` is rejected with `400 request.schema-invalid`. Log entry `incident-details-changed` with `changes` old and new (FR-204 AC 2). Response `200`: `IncidentSummary`.

`PUT /v1/incidents/{incidentId}/search-area`, request `{ shape: { type: "circle", radiusM }, expectedVersion }`. `radiusM` must lie in the configured limits (initial 50–50,000 m; `422 search-area.out-of-range`); another `type` is `422 search-area.shape-not-supported` in MVP (FR-207 AC 4). Log entry `search-area-changed`. Response `200`: `IncidentSummary`.

`GET /v1/catalogs` response (codes only, ADR-0017; the C2 resolves labels in `packages/i18n` and shows an unknown code as is):

| Field | Type | Description |
|---|---|---|
| `incidentTypes` | string[] | Initial `adult`, `child`, `elderly-dementia`, `other` (FR-203 AC 1). |
| `sensitivityLevels` | string[] | `standard`, `sensitive`. |
| `referencePointTypes` | string[] | Initial `ipp`, `pls`, `lkp`, `family-report`, `verified-finding`, `other` (FR-205 AC 1). |
| `referencePointConfidences` | string[] | Initial `low`, `medium`, `high`. |
| `subjectOutcomes` | string[] | `found-alive`, `found-deceased`, `other` (FR-210). |
| `incidentOutcomes` | string[] | `found-alive`, `found-deceased`, `stopped-without-finding`, `false-alarm`, `exercise`, `other` (FR-213). |
| `logEntryTypes` | string[] | §6. |
| `searchArea` | `{ defaultRadiusM, minRadiusM, maxRadiusM }` | Deployment configuration (FR-207 AC 1, ICD4-OP-2). |
| `taskTypes` | string[] | v0.5. Initial `area-scan` (FR-402 AC 1). Optional in the v1 schema, always sent by v0.5+ producers. |
| `taskSweepWidthM` | `{ minM, maxM }` | v0.5. Allowed task sweep width; initial 2–200 m, the same limits as the incident setting (FR-401 AC 2). Optional in the v1 schema, always sent by v0.5+. |
| `alertTypes` | `[{ code, level }]` | v0.6. The alert catalog of §1.18 (FR-805 AC 3). Optional in the v1 schema, always sent by v0.6+. |
| `broadcastTemplates` | string[] | v0.6. Template codes of §1.19 (FR-811 AC 1). Optional in the v1 schema, always sent by v0.6+. |

All catalogs are deployment configuration (NFR-1103); adding a code needs no code change. Every catalog field in a request is validated against the current catalog (`422 catalog.unknown-code` with `field` and `value`).

### 1.9 Reference Points (v0.4)

`ReferencePoint`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `referencePointId` | uuid | Yes | Int | |
| `incidentId` | uuid | Yes | Int | |
| `type` | string | Yes | Int | §1.8 catalog. |
| `location` | `{ lat, lon }` | Yes | Pers | |
| `time` | time | Optional | Int | When the subject was at this point, if known. |
| `source` | string | Optional | Pers | Free text, 1–200 (for example "mother, by phone"). |
| `confidence` | string | Optional | Int | §1.8 catalog. |
| `isPrimary` | boolean | Yes | Int | Exactly one per incident (FR-205). |
| `version` | int | Yes | Int | ADR-0015, per reference point. |

Opening an incident creates its primary reference point with type `ipp` (FR-205 AC 2); its id appears in the operations snapshot (ICD-002 v0.6 §4).

`POST /v1/incidents/{incidentId}/reference-points`: `{ type, location, time?, source?, confidence?, requestId }` (idempotent by `requestId`); the new point is never primary. Response `201`: `ReferencePoint`. Log entry `reference-point-added`.

`PATCH /v1/reference-points/{referencePointId}`: `{ type?, location?, time?, source?, confidence?, expectedVersion }`; a field set to `null` clears an optional field. Moving the primary (a new `location`) moves the search-area center and increments the incident `version` in the same transaction, publishing both `reference-point-upserted` and `incident-updated` (FR-206 AC 2). Tasks and recorded coverage are not changed (FR-206 AC 3); `coverage` keeps its projection origin (ADR-0018 rule 1). Log entry `reference-point-moved` (location changed) or `reference-point-changed` (other fields). Response `200`: `ReferencePoint`.

Changing which point is primary is not part of v0.4.

### 1.10 Subjects (v0.4)

`Subject` (non-sensitive fields only; sensitive fields are in `subject-vault`, ICD-006, ADR-0022):

| Field | Type | Req. | Class | Tier (FR-1001 initial) | Description |
|---|---|---|---|---|---|
| `subjectId` | uuid | Yes | Int | basic | |
| `incidentId` | uuid | Yes | Int | basic | |
| `displayLabel` | string (1–100) | Yes | Pers | basic | "Unknown" is acceptable (FR-208 AC 2). |
| `firstName` | string | Optional | Pers | basic | |
| `lastName` | string | Optional | Pers | extended | |
| `age` | int 0–130 | Optional | Pers | basic | |
| `description` | string (≤ 2000) | Optional | Pers | basic | General description. |
| `clothing` | string (≤ 2000) | Optional | Pers | extended | |
| `equipment` | string (≤ 2000) | Optional | Pers | extended | |
| `circumstances` | string (≤ 4000) | Optional | Pers | extended | Circumstances of disappearance. |
| `hasPhoto` | boolean | Yes | Int | basic | |
| `photoVersion` | int | Optional | Int | basic | Present when `hasPhoto`; used as `ETag`. |
| `resolution` | `{ outcome, outcomeText?, resolvedAt, resolvedBy }` | Optional | Pers | C2 only | FR-210. `outcomeText` required when `outcome` is `other`. Returned only to callers holding `c2.view` (A-SRS-18: outcomes reach only C2, the Incident Commander, and Team Leaders through FR-809). |
| `version` | int | Yes | Int | basic | ADR-0015. |

Tier rule (ADR-0022 rule 10): fields above the caller's tier are omitted, not masked (FR-1001 AC 1). The field-to-tier mapping is configuration (FR-1001 AC 2). Holders of `subjects.view.extended` get the extended tier; holders of only `subjects.view.basic` get the basic tier.

**Participation state (FR-1002, v0.10; accepted by delegation, 2026-12-26).** A caller with `c2.view` in the incident reads by capability alone. Any other caller receives subject data only as a participant of that incident: `joined`, `scanning`, or `paused` at their tier; `awaiting-team` at the Casual (basic) tier. In every other case (no participation, `pending-approval`, `rejected`, `checked-out`, `removed`) the list is empty and the photo answers `404 subject.not-found`.

`GET /v1/incidents/{incidentId}/subjects` response: `{ items: [Subject], allSubjectsResolved? }` (`allSubjectsResolved` only for callers holding `c2.view`, like `resolution`). `allSubjectsResolved` is true when the incident has at least one subject and every subject is resolved (FR-210 AC 3: the C2 prompts to end the search; nothing ends automatically).

`POST /v1/incidents/{incidentId}/subjects`: `{ displayLabel, firstName?, lastName?, age?, description?, clothing?, equipment?, circumstances?, requestId }`. At most 20 subjects per incident (configuration; FR-208 AC 3 requires 5; `422 subjects.limit-reached`). Response `201`: `Subject`. Log entry `subject-added`.

`PATCH /v1/subjects/{subjectId}`: any of the editable fields, `null` clears, plus `expectedVersion`. Log entry `subject-changed` with old and new values (all non-sensitive). Response `200`: `Subject`.

`POST /v1/subjects/{subjectId}/resolve`: `{ outcome, outcomeText?, expectedVersion }`. A resolved subject cannot be resolved again (`422 subject.already-resolved`); a mistaken resolution is corrected by a log correction and a later revision (not v0.4). Tasks and participations are not affected (FR-210 AC 2). Log entry `subject-resolved`.

Photo endpoints: ADR-0022 rules 11–13. `PUT` body is the raw image (`Content-Type` `image/jpeg`, `image/png`, or `image/webp`), at most 5 MB, with `If-Match` optional; response `200`: `Subject`. `GET` returns `image/jpeg`. `DELETE` response `200`: `Subject`. Log entries `subject-photo-changed`, `subject-photo-removed`.

### 1.11 End Search, Accountability, Close (v0.4)

`POST /v1/incidents/{incidentId}/end-search`: `{ expectedVersion }`. The incident stays `open` with `subStatus = demobilizing` (FR-211). Effects in v0.4: new simulated participations are rejected (`422 incident.not-accepting-joins`, FR-211 AC 3); telemetry continues for participations that have not checked out (FR-211 AC 4). v0.5 (AC 1, ADR-0024 rule 16): in the same transaction every `reported` task is closed and every other non-terminal task is suspended, and their active assignments end with `endReason = search-ended`; new tasks are rejected with `422 incident.not-accepting-tasks` (AC 3). v0.6 (AC 2): the same transaction sends the `search-ended-return` critical broadcast to every recipient (§1.19). A second call is `422 incident.already-demobilizing`. Log entry `search-ended`. Response `200`: `IncidentSummary`.

`GET /v1/incidents/{incidentId}/accountability` response `{ items: [AccountabilityItem] }`, every participation not in a terminal state (`checked-out`, `rejected`), in v0.4 (FR-212 AC 1, AC 3):

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `participationId` | uuid | Yes | Int | |
| `displayName` | string | Yes | Pers | |
| `state` | string | Yes | Int | |
| `isSimulated` | boolean | Yes | Int | |
| `teamId` | uuid | Optional | Int | Produced from v0.5 (FR-212 AC 3). |
| `endReason` | string | Optional | Int | v0.5: `removed` for a removed participation not yet accounted for; v0.16: `blocked` when a block removed it. |
| `phone` | string | Optional | Pers | Absent for simulated participations; for user participations, from the contact events of `identity` (ICD-005 §2.4, Sprint 16). Only `GET …/accountability` returns it: the event log and the close refusal never carry it. |

Last known position and last update time come from the telemetry snapshot, joined in the C2 by `participationId` (no synchronous call between services, ADR-0002 rule 2). v0.5: the list also holds every `removed` participation without `accountedFor` (FR-212 AC 2, §1.14). Sprint 16 (FR-113 AC 4): an item that a block removed carries `blocked: true` (Int).

`POST /v1/incidents/{incidentId}/close`: `{ outcome, outcomeText?, override?: { reason }, expectedVersion }`.
1. Without `override`, a non-empty accountability list rejects the close with `409 incident.accountability-not-empty`; Problem Details include `unaccounted: [{ participationId, displayName }]` (FR-213 AC 1).
2. With `override`, the caller needs `incidents.close.override`, and `reason` must be 1–1000 characters (`400 request.schema-invalid` otherwise, FR-213 AC 2).
3. On success: `state = closed`, `closedAt` = commit time, `outcome` stored; every non-terminal participation moves to `checked-out` with `endReason = incident-closed` and `endedAt = closedAt` (FR-214); all in one transaction with `incident-updated` and the `participation-upserted` events. Log entries `incident-closed` and, with override, `incident-close-overridden` with the reason and the unaccounted list (FR-213 AC 3).
4. Response `200`: `IncidentSummary`.
5. v0.6: the same transaction resolves every open alert of the incident with cause `incident-closed` (§1.18).

### 1.12 Event Log API (v0.4, ADR-0021)

`LogEntry`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `entryId` | uuid | Yes | Int | |
| `incidentId` | uuid | Yes | Int | |
| `logSeq` | int64 | Yes | Int | Contiguous per incident, from 1. |
| `serverTime` | time | Yes | Int | |
| `actor` | string | Yes | Int | Actor identifier (ICD-005 §1.8). |
| `type` | string | Yes | Int | §6. |
| `refs` | array of `{ kind, id }` | Yes | Int | May be empty. `kind`: `incident`, `subject`, `reference-point`, `participation` (open catalog). |
| `data` | object | Yes | Pers | Type-specific (§6). Codes and values only. Never contains a Sensitive property (contract check). |
| `text` | string (1–4000) | Optional | Pers | Manual entries and corrections. |
| `location` | `{ lat, lon }` | Optional | Pers | Manual entries. |
| `correctsEntryId` | uuid | Optional | Int | Corrections. |

`GET /v1/incidents/{incidentId}/log?type=&type=&actor=&from=&to=&beforeSeq=&limit=`: filters combine with AND (`type` values with OR); `beforeSeq` pages backwards; `limit` 1–200, default 100. Response `{ items: [LogEntry], nextBeforeSeq? }`, newest first. Without `log.view`: `403 auth.capability-missing` (FR-906 AC 1).

`POST /v1/incidents/{incidentId}/log`: `{ text, location?, ref?: { kind, id }, requestId }`. Response `201`: `LogEntry` of type `manual-entry`.

`POST /v1/incidents/{incidentId}/log/{entryId}/corrections`: `{ text, requestId }`. Response `201`: `LogEntry` of type `correction`, `correctsEntryId = entryId`. `404 log-entry.not-found` when the entry is not in that incident.

Manual entries and corrections are rejected on a closed incident with `422 incident.not-open`, like every other v0.4 mutation (FR-214 AC 1: any change to a closed incident is rejected).

No endpoint edits or deletes entries (FR-904 AC 1).

### 1.13 Effects on Existing Endpoints and Additional Errors (v0.4)

- `POST /v1/incidents/{incidentId}/simulated-participations`: `422 incident.not-accepting-joins` while `subStatus = demobilizing`. The created participation records the caller's actor identifier (for the simulator, `client:simulator`), not a fixed label (resolves OQ-034). Log entry `participation-created`.
- `POST /v1/participations/{participationId}/state`: log entry `participation-state-changed` with old and new state.
- `PUT /v1/incidents/{incidentId}/coverage-settings`: log entry `coverage-settings-changed` with old and new values.

| Status | `reasonCode` | Meaning |
|---|---|---|
| `404` | `incident.not-found`, `subject.not-found`, `reference-point.not-found`, `log-entry.not-found`, `photo.not-found` | |
| `409` | `concurrency.version-conflict` | As in §1.4. |
| `409` | `incident.accountability-not-empty` | §1.11. |
| `413` | `photo.too-large` | Over 5 MB. A body over the edge-gateway limit (6 MB) is rejected by the gateway with `413 request.too-large`. |
| `415` | `photo.unsupported-type` | |
| `422` | `incident.not-open` | The incident is closed. |
| `422` | `incident.not-accepting-joins`, `incident.already-demobilizing` | §1.11, §1.13. |
| `422` | `catalog.unknown-code` | Problem Details include `field`, `value`. |
| `422` | `search-area.out-of-range`, `search-area.shape-not-supported` | §1.8. |
| `422` | `subjects.limit-reached`, `subject.already-resolved`, `subject.outcome-text-required` | §1.10. |
| `422` | `photo.undecodable` | The image cannot be decoded. |

### 1.14 Participation Management (v0.5, ADR-0024 rules 6–8)

All requests carry `expectedVersion` of the participation (ADR-0015); responses are `200 Participation` (§1.5). Each command appends its log entry (§6) and publishes `participation-upserted` in the same transaction.

| Endpoint | Request | Rule |
|---|---|---|
| `approve` | `{ expectedVersion }` | `pending-approval` → `awaiting-team` (FR-305 AC 3). Other states: `422 participation.not-pending`. |
| `reject` | `{ reason?, expectedVersion }` | `pending-approval` → `rejected`, `endReason = rejected`, `endedAt` set (FR-305 AC 5). `reason` 1–500 characters, Pers. Other states: `422 participation.not-pending`. |
| `release` | `{ expectedVersion }` | Any non-terminal state → `checked-out`, `endReason = released`, `endedAt` set (FR-318). |
| `remove` | `{ reason?, expectedVersion }` | Any non-terminal state → `removed`, `endReason = removed`, `endedAt` set; team membership ends (`teamId` cleared, ADR-0024 rule 4 if leader) (FR-319 AC 2–4). `reason` 1–500 characters, Pers, stored in the log only. v0.15: the removal queues `participation-removed` (ICD-001 §4.2, empty payload) in the same transaction (FR-319 AC 1, FR-1009). |
| `accounted-for` | `{ note, expectedVersion }` | Only a `removed` participation without `accountedFor`: sets `accountedFor` (FR-212 AC 2). `note` 1–1000 characters (`400 request.schema-invalid` otherwise). Other states: `422 participation.not-removed`; repeated: `422 participation.already-accounted-for`. |

**Block (v0.16, FR-113 AC 4 and 5; architecture §8.4).** `operations` consumes the `IDENTITY` stream (ICD-005 §2) and, for every user event with `status = blocked`, ends the user's non-terminal participation in the way of `remove`, with `endReason = blocked` and actor `system` (log type `participation-removed`, data `{ endReason }`). An unblock restores nothing: the stream keeps only a user's latest event, so `user-unblocked` also ends a participation that last changed before it. The user may join again as a new participation.

A terminal participation (`checked-out`, `removed`, `rejected`) rejects every command except `accounted-for` with `422 participation.terminal`. Ending a participation that works on a task applies ADR-0024 rules 12–13 (assignee left) in the same transaction.

### 1.15 Teams (v0.5, ADR-0024 rules 2–6)

`Team`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `teamId` | uuid | Yes | Int | |
| `incidentId` | uuid | Yes | Int | |
| `name` | string (1–60) | Yes | Int | Unique per incident, case-insensitive (`409 team.name-taken`). |
| `leaderParticipationId` | uuid | Optional | Int | |
| `supervisionMode` | string | Yes | Int | `team-leader` (default) or `c2` (FR-314 AC 3). |
| `leaderMissingSince` | time | Optional | Int | Set while the team has no leader and `supervisionMode = team-leader` after having had one (FR-314). Absent for a new team that never had a leader. |
| `invitations` | `[{ invitationId, participationId, invitedBy, invitedAt }]` | Yes | Int | Pending invitations only. |
| `createdAt` | time | Yes | Int | |
| `version` | int | Yes | Int | ADR-0015. |

Members are not listed in `Team`: they are the participations whose `teamId` is the team (ADR-0024 rule 2).

- `POST /v1/incidents/{incidentId}/teams`: `{ name, requestId }` → `201 Team`. Rejected while the incident is closed (`422 incident.not-open`).
- `PATCH /v1/teams/{teamId}`: `{ name?, supervisionMode?, expectedVersion }` → `200 Team`. Setting `c2` clears `leaderMissingSince`.
- `PUT /v1/teams/{teamId}/leader`: `{ participationId, replace?, expectedVersion }` (team version) → `200 Team`. Errors: `422 team.leader-not-qualified` (not `tl-qualified`, FR-309 AC 1); `409 team.leader-already-appointed` (a leader exists and `replace` is not `true`, FR-309 AC 2); `422 team.member-of-other-team`; `422 participation.terminal`. A non-member appointee becomes a member (its `participation-upserted` is published in the same transaction).
- `POST /v1/teams/{teamId}/invitations`: `{ participationId, expectedVersion }` (team version) → `200 Team`. Errors: `422 team.member-of-other-team` (the invitee is in a team, FR-310 AC 4; this includes this team); `409 team.invitation-pending`; `422 participation.terminal`; `422 participation.not-approved` (the invitee is `pending-approval`).
- `POST /v1/team-invitations/{invitationId}/response`: `{ accept, expectedVersion }` (team version) → `200 Team`. Accept: the invitation is removed, the participation gets `teamId`, and an `awaiting-team` participation becomes `joined` (FR-310 AC 2). Decline: the invitation is removed (FR-310 AC 3; notification: §1.20). An unknown or answered invitation: `404 team-invitation.not-found`. For a simulated invitee the caller needs `simulation.manage` in an Exercise incident; for a user participation, `incidents.join` and ownership (mobile sprint), otherwise `403 auth.capability-missing`.
- `PUT /v1/participations/{participationId}/team`: `{ teamId | null, expectedVersion }` (participation version) → `200 Participation`. Direct move by C2 (FR-313). Pending invitations of the participation are withdrawn. `null` removes it from its team: rejected for a `casual` participation in `scanning` or `paused` (`422 participation.casual-must-stay-in-team`, FR-311 AC 3). Moving the leader out applies ADR-0024 rule 4. An `awaiting-team` participation moved into a team becomes `joined`. A `pending-approval` participation: `422 participation.not-approved`.

### 1.16 Tasks (v0.5, ADR-0024 rules 9, 11, 13)

`Task` (schema definition `IncidentTask` in `operations.schema.json`, OQ-036):

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `taskId` | uuid | Yes | Int | |
| `incidentId` | uuid | Yes | Int | |
| `name` | string (1–100) | Yes | Int | |
| `type` | string | Yes | Int | `taskTypes` catalog (§1.8). |
| `geometry` | GeoJSON Polygon, LineString, or Point | Optional | Pers | FR-402. `area-scan` requires a Polygon. |
| `sweepWidthM` | number | Yes | Int | Within `taskSweepWidthM`; default the incident's current sweep width. |
| `instructions` | string (0–2000) | Optional | Pers | |
| `state` | string | Yes | Int | `created`, `assigned`, `accepted`, `in-progress`, `reported`, `closed`, `suspended` (FR-407). |
| `extendsBeyondSearchArea` | boolean | Yes | Int | FR-401 AC 3 warning. |
| `queue` | `{ reason, since }` | Optional | Int | ADR-0024 rule 13 (FR-409 AC 1). |
| `assignments` | `Assignment[]` | Yes | Int | §1.17; ended assignments stay in the list. |
| `createdAt`, `createdBy` | time, string | Yes | Int | |
| `closedAt`, `suspendedAt` | time | Optional | Int | |
| `suspendReason` | string (1–500) | Optional | Pers | |
| `version` | int | Yes | Int | ADR-0015. Every assignment command carries it (FR-403 AC 3). |

- `POST /v1/incidents/{incidentId}/tasks`: `{ name, type, geometry?, sweepWidthM?, instructions?, requestId }` → `201 Task` in state `created` with `queue.reason = unassigned` (FR-401 AC 4). Errors: `422 task.geometry-invalid` (self-intersecting, zero area, fewer than 4 positions, or not a Polygon for `area-scan`; Problem Details include `detail` code `self-intersection`, `zero-area`, `wrong-type`; FR-401 AC 1); `422 task.sweep-width-out-of-range` (FR-401 AC 2); `422 catalog.unknown-code`; `422 incident.not-accepting-tasks` (demobilizing, FR-211 AC 3); `422 incident.not-open`.
- `PATCH /v1/tasks/{taskId}`: `{ name?, geometry?, sweepWidthM?, instructions?, expectedVersion }` → `200 Task` (FR-410). Same validation. A `closed` or `suspended` task: `422 task.not-active`. Recorded coverage is not changed (FR-410 AC 2; `coverage` applies a new sweep width only to segments that start after the change, ADR-0024 rule 17).
- `POST /v1/tasks/{taskId}/close`: `{ expectedVersion }`. Only `reported` (`422 task.not-reported`) → `closed` (FR-412).
- `POST /v1/tasks/{taskId}/suspend`: `{ reason?, expectedVersion }`. Any non-terminal state → `suspended`; active assignments end with `endReason = task-suspended`. Terminal: `422 task.not-active`.

### 1.17 Assignments (v0.5, ADR-0024 rules 10–15)

`Assignment`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `assignmentId` | uuid | Yes | Int | |
| `assignee` | `{ kind, id }` | Yes | Int | `kind`: `team` (id = `teamId`) or `participation` (id = `participationId`). |
| `state` | string | Yes | Int | `waiting`, `offered`, `accepted`, `rejected`, `reported`, `ended`. |
| `assignedAt`, `assignedBy` | time, string | Yes | Int | |
| `respondedAt` | time | Optional | Int | |
| `rejectReason` | string (1–500) | Optional | Pers | |
| `outcome` | `{ code, reason?, coveredPct?, reportedAt }` | Optional | Pers | `code`: `completed`, `partially-completed`, `not-completed` (FR-408). `coveredPct` per ADR-0024 rule 14. `reason` 1–1000 characters. |
| `endedAt` | time | Optional | Int | |
| `endReason` | string | Optional | Int | `cancelled`, `assignee-left`, `task-closed`, `task-suspended`, `search-ended`. |

- `POST /v1/tasks/{taskId}/assignments`: `{ assignee, expectedVersion }` → `200 Task`. New state `offered`, or `waiting` when the assignee holds an `accepted` assignment of another task (FR-403 AC 2). Errors: `422 assignment.assignee-casual` (FR-403 AC 1); `422 assignment.assignee-invalid` (unknown, other incident, terminal, `pending-approval`, or `awaiting-team`); `409 assignment.duplicate` (a non-ended assignment of this task for the same assignee); `422 task.not-active`; `409 concurrency.version-conflict` (FR-403 AC 3, FR-709).
- `POST /v1/assignments/{assignmentId}/cancel`: `{ expectedVersion }` (task version). `waiting`, `offered`, or `accepted` → `ended`, `endReason = cancelled`. Otherwise `422 assignment.not-active`.
- `POST /v1/assignments/{assignmentId}/response`: `{ accept, reason?, expectedVersion }` (task version). Only `offered` (`422 assignment.not-offered`). Accept → `accepted` (ADR-0024 rule 12 sets `taskId` on the working participations). Reject → `rejected` with `rejectReason` (FR-404 AC 2). Respondent: the participation itself, or the team's leader; a simulated respondent needs `simulation.manage` in an Exercise incident.
- `POST /v1/assignments/{assignmentId}/outcome`: `{ outcome, reason?, expectedVersion }` (task version). Only `accepted` (`422 assignment.not-accepted`). `reason` required for `partially-completed` and `not-completed` (`422 assignment.outcome-reason-required`, FR-408 AC 1). → `reported`; `taskId` cleared on the working participations.

Assignment resolution after each change (same transaction): when an `accepted` assignment ends or is reported, the assignee's oldest `waiting` assignment becomes `offered`; the task state and `queue` are derived again (ADR-0024 rules 11, 13); when every working participation of an `accepted` assignment has ended without an outcome, the assignment ends with `endReason = assignee-left` (FR-411).

Additional errors (v0.5): `404 team.not-found`, `task.not-found`, `assignment.not-found`, `team-invitation.not-found`; `422 incident.not-accepting-tasks`; the codes named in §1.14–§1.17.

### 1.18 Alerts (v0.6, ADR-0025 rules 1–11, 17)

`Alert`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `alertId` | uuid | Yes | Int | |
| `incidentId` | uuid | Yes | Int | |
| `type` | string | Yes | Int | Open catalog, table below (`alertTypes` in `GET /v1/catalogs`). |
| `level` | string | Yes | Int | `critical`, `warning`, `info` (FR-801). Fixed per type by the catalog. |
| `state` | string | Yes | Int | `open`, `resolved`. Info alerts are created `resolved` (ADR-0025 rule 3). |
| `raisedAt` | time | Yes | Int | Server time. Critical alerts are presented in `raisedAt` order (FR-802 AC 2). |
| `participationId` | uuid | Optional | Int | The participation the alert concerns (sender of a priority event, silent participant, joiner). |
| `teamId` | uuid | Optional | Int | Team of the participation when raised, or the team itself for `team-without-leader`. |
| `taskId` | uuid | Optional | Int | For task Info alerts. |
| `position` | `{ lat, lon, horizontalAccuracyM? }` | Optional | Pers | Position of the priority event, or last known position for `lost-contact` (FR-511 AC 2). |
| `sourceEventId` | uuid | Optional | Int | The priority event that raised it; idempotency key (ADR-0025 rule 9). |
| `text` | string (1–1000) | Optional | Pers | Text sent with an `sos` or `critical-finding` priority event, or an assignment rejection reason. Never set for `subject-found`. |
| `addedTexts` | `[{ text, at }]` | Optional | Pers | v0.16. Texts added after an `sos` or `critical-finding` event (`priority-event-details`, ICD-001 §3.2), oldest first; `text` is unchanged. Never set for `subject-found`. |
| `hasReportText` | boolean | Optional | Int | `subject-found` only: `true` when the report came with text. The text is Sensitive (ICD-001 §3.2) and is read on demand (below), so that no Sensitive property enters `Alert`, the snapshot, or the log (ICD README rule 6). |
| `data` | object | Yes | Int | Type-specific, codes and numbers only, table below. May be empty. |
| `acknowledgement` | `{ by, at }` | Optional | Int | Critical only (FR-802 AC 1). `by` actor identifier. |
| `resolution` | `{ cause, by?, at, note? }` | Optional | Pers | Present when `resolved`. `cause`: `resolved`, `verified`, `rejected`, `false-alarm`, `handled`, `auto-cleared`, `incident-closed`, `info`. `note` 1–1000 (rejection reason 1–500). `by` absent for automatic causes. |
| `version` | int | Yes | Int | ADR-0015. |

Catalog (MVP, FR-805; Team Leader delivery per ADR-0025 rule 13):

| `type` | Level | Raised by | Auto-clear | TL delivery | `data` |
|---|---|---|---|---|---|
| `sos` | critical | priority event `sos` | — | own-team-member | `{ batteryPct? }` |
| `subject-found` | critical | priority event `subject-found` | — | sender-team (capability) | `{}` |
| `critical-finding` | critical | priority event `critical-finding` | — | sender-team | `{}` |
| `lost-contact` | warning | `comm-status-changed` → `lost-contact` | status back to `ok` or `no-comms` | own-team-member | `{ lastDataReceivedAt, hasPhone }` |
| `battery-critical` | warning | priority event `battery-critical` | — (handled only) | own-team-member | `{ batteryPct?, deviceTime? }` |
| `probably-battery-depleted` | warning | `comm-status-changed` → `probably-battery-depleted` | status back to `ok` or `no-comms` | none | `{ lastDataReceivedAt }` |
| `team-without-leader` | warning | `leaderMissingSince` set, or leader `lost-contact` / `probably-battery-depleted` | leader appointed, `supervisionMode = c2`, or leader comm back | none | `{ cause }` (`checked-out`, `released`, `removed`, `moved`, `lost-contact`, `probably-battery-depleted`) |
| `low-battery-at-join` | warning | participation created with `batteryPctAtJoin` < `lowBatteryPct` | — | none | `{ batteryPct }` |
| `tl-qualification-revoked` | warning | `IAlerts` hook (wired to identity in the mobile sprint, ADR-0025 rule 11) | — | none | `{}` |
| `participant-joined` | info | participation reaches `joined` or `awaiting-team` (simulated creation or approval) | — | none | `{}` |
| `join-request-pending` | info | participation created in `pending-approval` | — | none | `{}` |
| `assignment-accepted`, `assignment-rejected` | info | §1.17 response | — | none | `{ assignmentId }` (rejection reason in `text`, Pers) |
| `task-outcome-reported` | info | §1.17 outcome | — | none | `{ assignmentId, outcome, coveredPct? }` |
| `team-invitation-declined` | info | §1.15 invitation response, decline (FR-310 AC 3) | — | none | `{ invitationId }` |
| `participant-checked-out` | info | priority event `check-out`, or release (§1.14) | — | none | `{ endReason }` |

`hasPhone` tells the C2 whether the participation details (accountability, §1.11) hold a phone number (FR-511 AC 2); the number itself is not on the alert (NFR-702).

One open alert per cause (ADR-0025 rule 9): Warnings are unique per `(type, participationId)`, `team-without-leader` per `(type, teamId)`; Critical alerts are unique per `sourceEventId`. A `false-alarm-cancel` priority event (ICD-001 §3.2) resolves the alert whose `sourceEventId` equals `cancelsEventId` and whose `participationId` is the sender, with cause `false-alarm`; otherwise it is only logged. In distress (FR-808, FR-511 AC 4) is not a field: a participation is In distress while it has an open `sos` alert.

Commands (all carry `expectedVersion` of the alert; response `200 Alert`):

- `POST /v1/alerts/{alertId}/acknowledge`: `{ expectedVersion }`. Only `critical` (`422 alert.not-critical`); already acknowledged: `409 alert.already-acknowledged`; resolved: `422 alert.not-open`. Does not resolve (FR-802 AC 3).
- `POST /v1/alerts/{alertId}/handle`: `{ note?, expectedVersion }`. Allowed for `warning` alerts and `critical-finding`; otherwise `422 alert.not-handleable`. → `resolved`, cause `handled`.
- `POST /v1/alerts/{alertId}/resolve-sos`: `{ note, expectedVersion }`. Only `sos` (`422 alert.not-sos`); `note` 1–1000 (FR-808 AC 2). → `resolved`, cause `resolved`.
- `POST /v1/alerts/{alertId}/verification`: `{ decision, reason?, expectedVersion }`. Only `subject-found` (`422 alert.not-subject-found`); `decision` `verified` or `rejected`; `reason` required for `rejected` (`422 alert.reason-required`, FR-809 AC 3). → `resolved`, cause `verified` or `rejected`. The subject is not resolved by this call (FR-809 AC 2: the C2 prompts for FR-210).
- Every command on a `resolved` alert: `422 alert.not-open`; on a closed incident: `422 incident.not-open`. A `subject-found` alert is `404 alert.not-found` for a caller without `alerts.subjectfound.receive` (FR-809 AC 1).

Reads:

- `GET /v1/incidents/{incidentId}/alerts?state=open|all&limit=&beforeRaisedAt=` → `{ items: [Alert], nextBeforeRaisedAt? }`, newest first; default `state=open`, `limit` 1–200, default 100. Filtered by `alerts.subjectfound.receive`.
- `GET /v1/alerts/{alertId}/report-text` (`alerts.subjectfound.receive`) → `AlertReportText` `{ alertId, text, addedTexts? }`, texts Sens (`addedTexts`, v0.16: texts added after the event; a text added to a report that had none becomes `text`, and sets `hasReportText`). Only for `subject-found` with `hasReportText`; otherwise `404 alert.not-found`. Each read is recorded as an access entry like subject-vault reads (ADR-0022), not as a log `data` field.
- `GET /v1/c2/alerts/summary` → `{ items: [{ incidentId, unacknowledgedCritical }] }`: every open incident visible to the caller (FR-119) with at least one open, unacknowledged Critical alert that the caller may receive (FR-710 AC 1).

Every alert change appends its log entry (§6) and publishes `alert-upserted` (§2.11) in the same transaction (FR-801 AC 2). Closing the incident (§1.11) resolves its open alerts with cause `incident-closed` in the close transaction.

### 1.19 Critical Broadcasts (v0.6, ADR-0025 rule 16)

`Broadcast`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `broadcastId` | uuid | Yes | Int | |
| `incidentId` | uuid | Yes | Int | |
| `scope` | `{ kind, teamId? }` | Yes | Int | `kind`: `all` or `team`. |
| `templateCode` | string | Optional | Int | `broadcastTemplates` catalog: `search-ended-return` (FR-811 AC 1), `stop-and-hold-position`, `return-to-assembly-point`. |
| `text` | string (1–500) | Yes | Pers | The message as sent; for a template, the template text in the sender's language (ADR-0017). |
| `createdAt`, `createdBy` | time, string | Yes | Int | `createdBy` = `system` for the end-search broadcast. |
| `recipients` | `[{ participationId, messageId, status, deliveredAt?, acknowledgedAt? }]` | Yes | Int | `status`: `pending`, `delivered`, `acknowledged` (FR-509 AC 3). |
| `version` | int | Yes | Int | Increases on every recipient status change. |

- `POST /v1/incidents/{incidentId}/broadcasts`: `{ scope, templateCode?, text, requestId }` → `201 Broadcast`. Recipients: the participations in scope that are not terminal and not `pending-approval` at send time. Empty recipient set: `422 broadcast.no-recipients`. Unknown team: `404 team.not-found`. Closed incident: `422 incident.not-open`. Allowed in `demobilizing`.
- `GET /v1/incidents/{incidentId}/broadcasts` → `{ items: [Broadcast] }`, newest first.
- End search (§1.11, FR-211 AC 2) creates, in its transaction, a broadcast with scope `all`, `templateCode = search-ended-return`, `createdBy = system`, and `text` = the code itself (the backend has no display text, ADR-0017; the C2 and field app render the template from the code). It carries no incident details. With no recipients, no broadcast is created.

### 1.20 Downlink Queues and Field Notifications (v0.6, ADR-0025 rules 12–15)

`operations` owns one queue per participation (ADR-0005). Each message gets the next `recipientSeq` of that participation in the transaction of its cause and is published as `downlink-enqueued` (§2.13); `telemetry` serves it (ICD-001 §4). Message types produced in v0.6 (shapes in ICD-001 §4.2):

| Type | Produced when | `requiresAck` |
|---|---|---|
| `critical-broadcast` | §1.19, one per recipient | `true` |
| `alert` | Team Leader copy of an alert, and again on acknowledgement and resolution (ADR-0025 rule 13) | `false` |
| `priority-event-resolved` | The sender's own `sos`, `subject-found`, or `critical-finding` alert is resolved (cause in payload) | `false` |
| `field-notification` | ADR-0024 rule 18 hooks, codes below | `false` |

`field-notification` codes (open catalog): `team-invitation` (to the invitee, FR-310 AC 1), `team-invitation-declined` (to the inviting Team Leader, when the inviter was one, FR-310 AC 3), `team-changed` (to the moved participation and to the leaders of the old and new team, FR-313 AC 1), `participation-released` (FR-318 AC 1), `assignment-offered` (to the assignee, or the team's leader), `assignment-ended` (to the working participations, with `endReason`), `task-part-assigned` and `task-part-removed` (to a member put on or left off the team's task, ADR-0029), `task-closed` and `task-suspended` (to the working participations, FR-412 AC 2), `team-without-leader` (to the members, FR-314). Payload: `{ code, refs: { teamId?, taskId?, assignmentId?, invitationId? }, data: {} }`, codes only.

Delivery status: `operations` consumes `sar.telemetry.downlink-acknowledged.v1` (§2.14) and sets `delivered` for every message up to `throughSeq`, and `acknowledged` for every id in `userAcknowledgedMessageIds`. A broadcast recipient status change publishes `broadcast-upserted`.


### 1.21 User Participation for Field Clients (v0.7, ADR-0026)

The owner of a participation is the user whose `sub` created it (`Participation` keeps `userId`, already carried by `participation-upserted`, §2.3). "Owned" below means: `userId` equals the caller's `sub`. Everything a user participation does after joining uses the existing paths: uploads and priority events through ICD-001 (owner check of ICD-001 §2.3 rule 1), the downlink (§1.20), and the field hub (ICD-001 §4.4).

**`GET /v1/field/incidents`** (`incidents.join`) → `200 { items: FieldIncident[] }`, open incidents only (FR-301 AC 1), ordered by `openedAt` descending.

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `incidentId` | uuid | Yes | Int | |
| `name` | string | Yes | Pers | As `IncidentSummary.name`. |
| `type` | string | Yes | Int | Incident type code (FR-203). |
| `mode` | string | Yes | Int | `exercise` or `real` (FR-301 AC 3). |
| `acceptingJoins` | boolean | Yes | Int | False while `subStatus = demobilizing` or after an incident-wide disconnect (FR-301 AC 2). |
| `openedAt` | time | Yes | Int | |
| `myParticipation` | `{ participationId, state, version }` | Optional | Int | The caller's non-terminal participation in this incident, if any (lets a client resume after a restart). |

**`POST /v1/incidents/{incidentId}/participations`** (`incidents.join`). Request `JoinRequest`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `requestId` | uuid | Yes | Int | Idempotency key; a repeated `requestId` of the same user returns the original result. |
| `dataNoticeAcceptedAt` | time | Yes | Int | When the user accepted the data notice (FR-303 AC 1–2); stored with the participation. |
| `batteryPctAtJoin` | number (0–100) | Optional | Int | As §1.3 (FR-304 AC 4, `low-battery-at-join` Warning). |

Processing:
1. `userId` = caller `sub`; `displayName` and `trustLevel` from the identity read model (ICD-005 §3); `qualifications` = the user's **non-sensitive** qualification codes only (FR-1003); `isSimulated = false`.
2. State `joined` for `trained` and `tl-qualified`, `pending-approval` for `casual` (FR-305 AC 1–2), exactly as §1.3 for simulated participations; the same events, log entry (`participation-created`), Info alerts, and Warnings follow.
3. Rejections, in this order: `404 incident.not-found`; `422 incident.not-open`; `422 incident.not-accepting-joins` (FR-211 AC 3, FR-1008 AC 5); `409 participation.already-active` when the user has a non-terminal participation in any incident (FR-302 AC 1); `403 participation.rejoin-not-allowed` when the user was removed from this incident (FR-319 AC 5; not when a block ended the participation, `endReason = blocked`, v0.16). A user whose earlier participation here ended by check-out may join again as a new participation (FR-320).
4. Response `201 Created`: `Participation` (§1.5), `Location: /v1/field/participations/{participationId}`.

**`GET /v1/field/participations/{participationId}`** (owned; otherwise `404 participation.not-found`, so existence is not revealed) → `200 FieldParticipationView`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `participation` | `Participation` | Yes | — | §1.5. |
| `incident` | `{ incidentId, name, mode, subStatus?, searchArea, searchAreaShape }` | Yes | Pers (name, searchArea), rest Int | As `IncidentSummary` fields. `subStatus`, `searchArea`, `searchAreaShape`, and also `team` and `assignment`, are left out for a `pending-approval` or `checked-out` participation (FR-1002, FR-1010; v0.10). |
| `team` | `{ teamId, name, isLeader, leaderName?, leaderPhone? }` | Optional | Int (names and phone Pers) | The participation's team; `isLeader` when it is the Team Leader. A member also gets the leader's display name and phone number, and no other number (FR-1004, Sprint 16). |
| `assignment` | `{ assignmentId, taskId, taskName, geometry, sweepWidthM, instructions?, state }` | Optional | geometry and instructions Pers, rest Int | The current assignment of the participation or of its team (ADR-0024), for the field map (FR-406 subset). |
| `fieldDataAvailable` | boolean | Yes | Int | False after an incident-wide disconnect, removal, or block: `incident`, `team`, and `assignment` then hold only what FR-1008 AC 3 allows (`incident.incidentId` and `mode`; no search area, team, or assignment; see rule 10). |
| `invitations` | `[{ invitationId, teamId, teamName, teamVersion }]` | Optional | Int (teamName Pers) | Pending team invitations of the participation, oldest first (FR-310 AC 1; v0.11, accepted by delegation, 2026-12-26). `teamVersion` is the `expectedVersion` of the answer (§1.15). Left out for a `pending-approval` or `checked-out` participation. |

**Owned state change.** `POST /v1/participations/{participationId}/state` (§1.4) accepts an owned participation with `scan.operate`; the allowed transitions are those of §1.4. `joined` → `scanning` is rejected for a participation without a team when its trust level is `casual` (existing v0.5 rule).

**Rules:**
5. Cancelling a pending request and checking out use the existing `check-out` priority event (ICD-001 §3.2, FR-317 AC 1); no new endpoint.
6. When a `check-out` priority event ends a participation (user or simulated), `operations` enqueues a `check-out-confirmed` downlink message (ICD-001 §4.2, `requiresAck = false`, payload `{ eventId }`) in the same transaction (FR-317 AC 4).
7. A Team Leader's field actions (FR-305 AC 4, FR-316, FR-405) are not part of v0.7.

**Rules added in v0.8 (Sprint 9 S9-04; clarifications, no wire change):**

8. **Data notice time and clock skew (OQ-157).** `dataNoticeAcceptedAt` is the device time of the acceptance, so a phone clock ahead of the server must not block a join. `operations` accepts a value up to **5 minutes** later than its own clock on receipt; a later value is rejected with `400 request.schema-invalid`, like a malformed request. There is no lower bound. This tolerance applies only to the join request; the threshold for location reports (`report.future-time`, ICD-001 §2.5, configured skew threshold, default 60 s) is unchanged.
9. **Qualification codes of a user participation (OQ-126).** Until identity provides the sensitivity of each qualification code in a public projection (ICD-005 §3), `operations` treats only the trust tags `trained` and `tl-qualified` as non-sensitive and leaves every other code out of `Participation.qualifications` of a user participation (processing step 1). This is stricter than step 1, never wider; simulated participations keep the codes given in §1.3.
10. **Incident context without field data (OQ-127).** `FieldIncidentContext` requires `name` in `contracts/schemas/operations.schema.json`, so `incident.name` stays present when `fieldDataAvailable = false`, together with `incidentId` and `mode`; `searchArea`, `searchAreaShape`, `team`, and `assignment` are left out. The field client does not show the name after a disconnect (FR-1008 AC 3).
11. **Cancelling a join (OQ-092).** Rule 5 is the whole interface: a client cancels a pending request by sending the `check-out` priority event (ICD-001 §3.2). There is no `cancelJoin` endpoint and no gateway operation of that name; a client's own "cancel join" command maps to the `check-out` event. A client reads its participation with `GET /v1/field/participations/{participationId}` above.
12. **Team Leader alert copies on a field client (OQ-093).** Until a field client has Team Leader screens (rule 7), it processes `alert` downlink messages (§1.20, ICD-001 §4.2) in `recipientSeq` order and acknowledges them with `throughSeq` (ICD-001 §4.3), but does not have to show them. `operations` sends the copies unchanged (ADR-0025 rule 13).
13. **`check-out-confirmed` payload (OQ-125).** The v1 schema keeps `check-out-confirmed.payload` a permissive object (adding a property to the existing variant counts as breaking under ADR-0004 rule 3). `operations` still always sends `payload.eventId` (rule 6) and a client reads it when present. A typed payload needs a versioning decision.

New reason codes: `participation.already-active` (409), `participation.rejoin-not-allowed` (403). Both are added to the i18n code catalog.

---

### 1.22 Team Leader Actions of Field Clients (v0.9, Sprint 11; accepted by delegation, 2026-12-26)

Additive. It replaces rule 7 of §1.21 for FR-305 AC 4 and FR-404; distribution (FR-405) is described below (ADR-0029).

**Answering an assignment (FR-404, FR-408).** `FieldAssignment` (§1.21) also carries `taskVersion` and `assigneeKind` (`participation` or `team`). A user answers with `POST /v1/assignments/{assignmentId}/response` and reports with `…/outcome` (§1.17), sending `taskVersion` as `expectedVersion`. The caller needs `tasks.respond` and must be the respondent: the owner of the assigned participation, or, for a team, the owner of the participation that leads it. An outcome may also come from the leader of the assigned participation's team (FR-408). A participation that is `checked-out`, `removed`, or `rejected` answers nothing. Anyone else gets `403 auth.capability-missing`. The returned task carries only the answered assignment for a user. The view shows an offered assignment before an accepted one. Simulated respondents are unchanged.

**Roster (FR-316, ADR-0028).** `GET /v1/field/participations/{participationId}/roster` answers `200 { items: [{ participationId, displayName, phone?, state, commStatus, inDistress, batteryCritical?, lowAccuracy?, position?, positionTime?, taskId?, assignment? }] }` with the other members of the caller's led team; anyone else gets `404 participation.not-found`. `phone` (Pers, Sprint 16, FR-1004) is present for a user participation whose number is known. `assignment` (`{ assignmentId, taskName, taskVersion }`, v0.12, accepted by delegation, 2026-12-26) is the member's own accepted assignment, so that the leader can report its outcome (§1.17, FR-408); `taskVersion` is its `expectedVersion`. `position` carries its accuracy, `positionTime` the device time of that report; `commStatus` other than `ok` means the position is not current. `inDistress` is true while an SOS of the member is not resolved. `batteryCritical` is true while the newest reported level is at or below the incident's critical level and the device is not charging. An open `battery-critical` alert of the member also makes it true while no report is newer than the event of the alert, both by the device's clock (`data.deviceTime`, v0.14, accepted by delegation, 2026-12-27; no report flows while paused), and for a device whose reports carry no level unless it is charging; `lowAccuracy` is that of the newest report. Together with `commStatus` they are the overlay statuses of FR-307 AC 4.

**Join requests (FR-305 AC 4, FR-316 AC 2).** `{participationId}` in these paths is the caller's own participation, and it must lead a team; otherwise `404 participation.not-found`.

| Method and path (under `/v1/field/participations/{participationId}`) | Result |
|---|---|
| `GET /join-requests` | `200 { items: [{ participationId, displayName, requestedAt, version }] }`: the Casual requests of the same incident in `pending-approval`, oldest first. |
| `POST /join-requests/{requestParticipationId}/approve` `{ expectedVersion }` | `200 Participation`: state `joined`, member of the leader's team, in one transaction. |
| `POST /join-requests/{requestParticipationId}/reject` `{ reason?, expectedVersion }` | `200 Participation`: state `rejected` (FR-305 AC 5). |

Errors of the two commands: `404 participation.not-found` (unknown or another incident), `409 concurrency.version-conflict`, `422 participation.not-pending`. The capability `participants.approve` is held here by the appointment, for the leader's own team only (FR-112, ADR-0013 rule 3): `operations` checks the leadership when the request arrives, so it ends with the appointment or the participation.

---

**Invitations by the Team Leader (FR-310; v0.13, accepted by delegation, 2026-12-27).** The path participation is the caller's own and leads a team, else `404 participation.not-found`; `teams.invite` is held by the appointment, for that team only.

| Method and path (under `/v1/field/participations/{participationId}`) | Result |
|---|---|
| `GET /invitable-participants` | `200 { items: [{ participationId, displayName, state }], teamVersion }`: the approved participants of the incident who are in no team and have no pending invitation from this team, by name. `teamVersion` is the `expectedVersion` of an invitation. |
| `POST /invitations` `{ participationId, expectedVersion }` | `204`: the invitation of §1.15, recording the leader as the inviter. |

Errors of the invitation are those of §1.15 (`409 concurrency.version-conflict`, `409 team.invitation-pending`, `422 team.member-of-other-team`, `422 participation.terminal`, `422 participation.not-approved`). Participants of other teams are not listed (ADR-0028); the list carries names and states only, no position.

**Distribution of the team's task (FR-405, ADR-0029).** `PUT /v1/field/participations/{participationId}/task-distribution` with `assignmentId`, `participationId` (a member other than the leader), `onTask` and `expectedVersion` (the task version): 204. The path participation is the caller's own and leads the team (else 404 `participation.not-found`); the assignment is that team's (else 404 `assignment.not-found`) and accepted (else 422 `assignment.not-accepted`); the member is a current one (else 422 `assignment.assignee-invalid`); a changed task gives 409. A member whose state changes, also when the team gets its task back under ADR-0029 rules 2 and 4, is sent `task-part-assigned` or `task-part-removed` (`field-notification`), and the change is logged as `assignment-distributed`. The roster items carry `taskId`, and the field view shows the accepted team task only to the leader and the members on it.

### 1.23 Incident-Wide Disconnect (v0.15, Sprint 13; accepted by delegation, 2026-12-29)

`POST /v1/incidents/{incidentId}/disconnect` `{ expectedVersion }` (`incidents.killswitch` in the scope of the incident's mode) → `200 IncidentSummary` with `disconnectedAt`. Errors: `404 incident.not-found`, `409 concurrency.version-conflict`, `422 incident.not-open`, `422 incident.already-disconnected`. There is no way back (FR-1008 AC 7). The incident stays `open`, with or without `demobilizing`.

In the same transaction: the change and its `incident-updated` event, one `incident-disconnect` downlink message (ICD-001 §4.2, `requiresAck = true`, empty payload) for every participation that has not ended, and the log entry `incident-disconnected`.

From then on, for this incident:

| What | Answer |
|---|---|
| Join (user or simulated) | `422 incident.not-accepting-joins`; `acceptingJoins = false` in the field list (FR-1008 AC 5). |
| `FieldParticipationView` | `fieldDataAvailable = false`; only `incidentId`, `mode`, and `name` of the incident (§1.21 rule 10), no team, assignment, or invitations. |
| Subjects and photos without `c2.view` | An empty list; `404 subject.not-found` for a photo. |
| Team Leader paths (§1.22): roster, join requests, distribution, invitations | `422 incident.disconnected`. |
| A user's answer to an assignment or an invitation, an outcome, a change to `scanning` | `422 incident.disconnected`. |
| Alert copies to a Team Leader (downlink `alert`) | Not produced. |
| Check-out, priority events, own participation, C2 reads and commands | Unchanged (FR-1008 AC 3). |

**Safety tracking (FR-515, FR-211 AC 4).** The end of the search and the disconnect start it, in their own transaction: for every participation in `awaiting-team`, `joined`, `scanning`, or `paused`, an open `scanning` window is closed and a window of `kind = safety` is opened (`participation-upserted`). One that is admitted later gets it at admission. A change of state keeps it open; check-out, release, removal, and incident closure close it. `telemetry` answers `collection.mode = safety` while it is open and accepts reports inside it; `coverage` does not count it. `pending-approval` participations are not tracked (OQ-219).

## 2. Bus Events

### 2.1 Envelope, Stream, and Delivery

Envelope and delivery rules as in ICD-003 §1 (CloudEvents attribute model, `Nats-Msg-Id` = `id`, transactional outbox, at-least-once, consumers idempotent by `id`). `source` = `operations`. `incidentid` is always present. `streamseq` carries the operations live-stream sequence (§3).

| JetStream stream | Subjects | Retention (initial) |
|---|---|---|
| `OPERATIONS` | `sar.operations.>` | Limits-based; max age configurable, default 30 days, so a consumer can rebuild its read model of every open MVP incident from the stream. |

Subject pattern: `sar.operations.<event-name>.<incidentId>`.

**Self-contained events.** Each event carries the full current state of its aggregate, with `version`. A consumer keeps the event with the highest `version` per aggregate and ignores older ones; it never needs earlier events to interpret the latest one.

### 2.2 `sar.operations.incident-updated.v1`

Published on every change to an incident (creation; coverage-settings change since v0.2; edit, search area, primary reference point move, end search, close since v0.4). Consumers: `telemetry` (settings, closure), `coverage` (search area, coverage settings history, projection origin, ADR-0018; `disconnectedAt`, ICD-002 §4.3), `realtime-gateway` (forwarded as ICD-002 `incident.updated.v1`; incident cache, ICD-002 §2.2 rule 3), `subject-vault` (mode, state, `closedAt`; ADR-0022 rule 4, v0.4).

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `incident` | `IncidentSummary` | Yes | Pers | ICD-002 §5.5 (v0.6 adds optional `type` and `sensitivity`, always sent by v0.4+ producers). |
| `openedAt` | time | Yes | Int | |
| `closedAt` | time | Optional | Int | Present once the incident is closed (FR-214). Produced since v0.4. |
| `searchEndedAt` | time | Optional | Int | Present once the search was ended (FR-211). Added in v0.4. |
| `outcome` | string | Optional | Int | Incident outcome code (§1.8), present once closed. Added in v0.4. |
| `settings` | `IncidentTelemetrySettings` | Yes | Int | See below. |
| `coverageSettingsHistory` | array of `CoverageSettingsEntry` | Optional | Int | All coverage settings versions in ascending `effectiveFrom` order; the first entry has `effectiveFrom` = `openedAt`. Optional in the v1 schema (additive); always sent by v0.2+ producers. Added in v0.2. |

`IncidentTelemetrySettings` (per-incident, NFR-402; FR-504):

| Field | Type | Req. | Description |
|---|---|---|---|
| `samplingIntervalSec` | number > 0 | Yes | FR-504. |
| `uploadIntervalSec` | number > 0 | Yes | FR-504. |
| `noCommsAfterSec` | number > 0 | Yes | T1 (FR-511). Default 3 × `uploadIntervalSec`; must be greater than `uploadIntervalSec`. |
| `lostContactAfterSec` | number > 0 | Yes | T2 (FR-511). Default 600. Must be greater than T1. |
| `lowAccuracyThresholdM` | number > 0 | Yes | FR-512. Default 20. |
| `lowBatteryPct` | number 0..100 | Yes | FR-510. Default 20. |
| `criticalBatteryPct` | number 0..100 | Yes | FR-510. Default 10. |

`CoverageSettingsEntry`: `effectiveFrom` (time) plus every field of `CoverageSettingsInput` (§1.6), all required. The history is self-contained (§2.1): a consumer never needs earlier events to know which values applied at a given time.

The device-side values (`samplingIntervalSec`, `uploadIntervalSec`, thresholds) reach devices through the ICD-001 downlink `config`; this event is how `telemetry` learns them. Coverage thresholds are in `coverageSettingsHistory` (v0.2).

Gateway mapping: `incident.updated.v1.data` = `incident`. `settings`, `coverageSettingsHistory`, `closedAt`, `searchEndedAt`, and `outcome` are not forwarded; from v0.6 `incident.openedAt` (inside `IncidentSummary`) carries the same value as `openedAt` (ICD-002 v0.8, OQ-044); the C2 reads them through `GET /v1/incidents/{incidentId}` (§1.8). `IncidentSummary.state` is `closed` once closed and `subStatus` is `demobilizing` after the end of search.

### 2.3 `sar.operations.participation-upserted.v1`

Published on every change to a participation. Consumers: `telemetry` (participation-to-incident mapping and collection windows, ICD-001 §2.3 rule 3, ICD-003 §4), `coverage` (windows that count as coverage, attribution; ADR-0018 rule 2), `realtime-gateway` (forwarded as ICD-002 `participant.upserted.v1`).

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `participationId` | uuid | Yes | Int | |
| `userId` | uuid | Optional | Int | Owner of the participation. Absent for simulated participations. Used by `telemetry` to authorize uploads (ICD-001 §2.3 rule 1) and by `coverage` to serve the owner their coverage (ICD-002 §4.3). |
| `displayName` | string | Yes | Pers | |
| `state` | string | Yes | Int | FR-307 codes (§1.5). |
| `stateChangedAt` | time | Yes | Int | Server time of the latest state change. |
| `trustLevel` | string | Yes | Int | |
| `teamId`, `taskId` | uuid | Optional | Int | Produced from v0.5 (ADR-0024 rules 2, 12). |
| `qualifications` | string[] | Optional | Int | v0.5. |
| `accountedFor` | `{ by, at }` | Optional | Int | v0.5. The note stays in `operations` (log and API). |
| `appointments` | string[] | Optional | Int | v0.6 (§1.5). |
| `isSimulated` | boolean | Yes | Int | |
| `collectionWindows` | array of `{ from, to?, kind? }` | Yes | Int | All periods, in ascending order, in which location collection was allowed (FR-515): Scanning in Sprint 2; safety tracking (`kind = safety`, §1.23; absent `kind` means `scanning`). An open window has no `to`. Empty when collection was never allowed. |
| `endedAt` | time | Optional | Int | Time of check-out, removal, or block (FR-516). Reports with `deviceTime` after it are rejected. |
| `endReason` | string | Optional | Int | Why the participation ended: `checked-out`, `incident-closed` (open catalog; later `removed`, `blocked`). Added in v0.4. v0.5 adds `released`, `removed`, `rejected`. |
| `createdBy` | string | Optional | Int | Actor identifier of the creator (§1.13, OQ-034). Added in v0.4. |
| `version` | int | Yes | Int | ADR-0015. |

`telemetry` rule: a report is inside the collection window when `deviceTime` falls in some `[from, to)` of `collectionWindows` and is not after `endedAt`. This replaces the planned "collection window events" of ICD-003 §4.

Gateway mapping: `participant.upserted.v1.data` = `ParticipantSummary` (ICD-002 §5.4) built from `participationId`, `displayName`, `state`, `trustLevel`, `teamId`, `isSimulated`, `taskId`, `version`; v0.5 adds `qualifications`, `endReason`, and `isAccountedFor` (from `accountedFor`); v0.6 adds `appointments`. `userId`, `stateChangedAt`, `collectionWindows`, and `endedAt` are not forwarded (NFR-702).

### 2.4 `sar.operations.subject-upserted.v1` (v0.4)

Published on every change to a subject (creation, edit, photo change, resolution). Data: `Subject` (§1.10) at the **extended** tier (ADR-0022 rule 10), never sensitive fields. Consumers: `subject-vault` (subject → incident mapping, ADR-0022 rule 4), `realtime-gateway` (forwarded as ICD-002 `subject.updated.v1`).

### 2.5 `sar.operations.reference-point-upserted.v1` (v0.4)

Published on every change to a reference point. Data: `ReferencePoint` (§1.9). Consumer: `realtime-gateway` (forwarded as ICD-002 `reference-point.upserted.v1`). `coverage` and `telemetry` do not consume it; the search area travels on `incident-updated`.

### 2.6 `sar.operations.log-entry-appended.v1` (v0.4)

Published for every log entry (ADR-0021 rule 9). Data: `LogEntry` (§1.12). Consumer: `realtime-gateway` (forwarded as ICD-002 `log.entry-added.v1`, only to holders of `log.view`). Retention of the `OPERATIONS` stream (§2.1) does not bound the log: the log is read from the API.

### 2.7 Consumed Events (v0.4)

`operations` consumes `sar.subject-vault.sensitive-fields-changed.v1` (ICD-006 §2) and appends a `subject-sensitive-fields-changed` log entry with `data = { changedFields, occurredAt }` (ADR-0021 rule 7). Idempotent by event `id`.

---

### 2.8 `sar.operations.team-upserted.v1` (v0.5)

Published on every change to a team. Data: `Team` (§1.15). Consumer: `realtime-gateway` (forwarded as ICD-002 `team.upserted.v1`).

### 2.9 `sar.operations.task-upserted.v1` (v0.5)

Published on every change to a task or one of its assignments. Data: `Task` (§1.16). Consumers: `realtime-gateway` (forwarded as ICD-002 `task.upserted.v1`), `coverage` (task geometry and sweep-width history with the event `time`, per-task statistics, ADR-0024 rule 17).

### 2.10 Consumed Coverage Events (v0.5)

`operations` consumes `sar.coverage.updated.v1` (ICD-003 §3.6) and keeps only `stats.tasks` per task (latest by stream order), for the outcome `coveredPct` (ADR-0024 rule 14). Idempotent by event `id`; no other coverage data is stored.

### 2.11 `sar.operations.alert-upserted.v1` (v0.6)

Published on every change to an alert, Info alerts included. Data: `Alert` (§1.18). Consumer: `realtime-gateway` (forwarded as ICD-002 `alert.upserted.v1`; `subject-found` only to holders of `alerts.subjectfound.receive`; triggers the `alerts.summary-changed.v1` hint when a Critical alert is raised, acknowledged, or resolved).

### 2.12 `sar.operations.broadcast-upserted.v1` (v0.6)

Published when a broadcast is created and on every recipient status change. Data: `Broadcast` (§1.19). Consumer: `realtime-gateway` (forwarded as ICD-002 `broadcast.upserted.v1`).

### 2.13 `sar.operations.downlink-enqueued.v1` (v0.6)

Published for every queued message, in the transaction that queues it. Not part of the operations live stream (no `streamseq`; the C2 never receives it). Consumers: `telemetry` (replicated queue, ICD-001 §4), `realtime-gateway` (push on `/hubs/field`, ADR-0025 rule 15).

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `participationId` | uuid | Yes | Int | Recipient. |
| `message` | `DownlinkMessage` | Yes | by type | ICD-001 §4.2. |

Subject: `sar.operations.downlink-enqueued.<incidentId>`. `telemetry` stores messages by `(participationId, recipientSeq)` idempotently; a gap in `recipientSeq` is not possible at the producer, and `telemetry` serves only the contiguous prefix it holds.

### 2.14 Consumed Telemetry Events (v0.6)

`operations` consumes (idempotent by event `id`):

- `sar.telemetry.priority-event-received.v1` (ICD-003 §3.4): raises and resolves alerts (§1.18); `check-out` ends the participation as `checked-out` with `taskOutcome` applied to its accepted assignment (FR-317, FR-408), then `participant-checked-out` (Info). An event for an unknown or terminal participation is logged and dropped, except (v0.16, OQ-221) in an open incident a `sos`, `critical-finding` or `subject-found` from a `checked-out` or `removed` participation, which raises its alert with `data.afterParticipationEnded = true`, and that sender's later `false-alarm-cancel` and `priority-event-details`.
- `sar.telemetry.comm-status-changed.v1` (ICD-003 §3.2): raises and clears `lost-contact`, `probably-battery-depleted`, and the communication part of `team-without-leader`.
- `sar.telemetry.downlink-acknowledged.v1` (ICD-003 §3.5): delivery status (§1.20).

---

## 3. Operations Live-Stream Sequence

`operations` is the producer of the ICD-002 `operations` stream. It assigns the per-incident sequence (`streamseq`) to every event that maps to a C2 live message (§2.2–§2.6, §2.8, §2.9, §2.11, §2.12), in the same database transaction as the change. `logSeq` (§1.12) is a separate sequence, used only for log paging. The operations snapshot returns `asOfSeq` = the highest sequence committed before the snapshot was read, so snapshot and live messages are consistent (ICD-002 §1).

---

## 4. Planned (later revisions, DD-4b)
Telemetry settings changes; wiring `tl-qualification-revoked` to identity events (ADR-0025 rule 11); user participation flows beyond v0.7 §1.21 and the v0.9 §1.22 (user-facing removal notices beyond the downlink); changing the primary reference point; exports.

## 5. Open Points

| # | Point | Resolution plan |
|---|---|---|
| ICD4-OP-1 | `collectionWindows` grows with every Scanning/Paused toggle; size is bounded in practice but not by contract. | Measure in Sprint 2 simulator runs; if needed, add a compaction rule (additive) in a later revision. |
| ICD4-OP-2 | Default search-area radius value. | Deployment configuration; initial value set in `operations` configuration (documented in its README) until the field-statistics question (SRS OQ-S6) gives a basis. Exposed by `GET /v1/catalogs` since v0.4. |
| ICD4-OP-3 | `collectionWindows` had no kind. | Resolved in v0.15 (§1.23): the optional `kind`. |
| ICD4-OP-4 | Correcting a mistaken subject resolution (§1.10). | v0.4 allows only a log correction; an "unresolve" command is added if the review asks for it. |

## 6. Log Entry Types (v0.4)

Open catalog (ADR-0021 rule 10). `data` fields per type; `changes` is `[{ field, old?, new? }]`.

| Type | Refs | `data` | SRS |
|---|---|---|---|
| `incident-opened` | incident, reference-point (primary) | `{ name, mode, type, sensitivity, radiusM }` | FR-201 AC 4 |
| `incident-details-changed` | incident | `{ changes }` (name, type, sensitivity) | FR-204 AC 2 |
| `search-area-changed` | incident | `{ changes }` (radiusM, center) | FR-206 AC 2, FR-207 |
| `coverage-settings-changed` | incident | `{ changes }` | FR-612 |
| `search-ended` | incident | `{}` | FR-211 AC 5 |
| `incident-disconnected` | incident | `{ changes: [] }` | FR-1008 AC 6 |
| `incident-closed` | incident | `{ outcome, outcomeText? }` | FR-213 AC 3 |
| `incident-close-overridden` | incident, participation (each unaccounted) | `{ reason, unaccounted: [{ participationId, displayName }] }` | FR-213 AC 3 |
| `reference-point-added` | reference-point | `{ type, location, isPrimary }` | FR-206 AC 4 |
| `reference-point-changed` | reference-point | `{ changes }` | FR-206 AC 4 |
| `reference-point-moved` | reference-point | `{ changes }` (location) | FR-206 AC 4 |
| `subject-added` | subject | `{ displayLabel }` | FR-902 |
| `subject-changed` | subject | `{ changes }` (non-sensitive fields only) | FR-209 AC 2 |
| `subject-photo-changed`, `subject-photo-removed` | subject | `{}` | FR-902 |
| `subject-sensitive-fields-changed` | subject | `{ changedFields, occurredAt }`, names only | FR-209 AC 2 |
| `subject-resolved` | subject | `{ outcome, outcomeText? }` | FR-210 AC 4 |
| `participation-created` | participation | `{ displayName, isSimulated }` | FR-902 |
| `participation-state-changed` | participation | `{ changes }` (state) | FR-902 |
| `manual-entry` | optional one | `{}` (`text`, `location` in the entry) | FR-903 |
| `correction` | the corrected entry's refs | `{}` (`text`, `correctsEntryId` in the entry) | FR-904 AC 2 |

v0.5 adds:

| Type | Refs | `data` | SRS |
|---|---|---|---|
| `participation-approved`, `participation-released` | participation | `{}` | FR-305, FR-318 AC 2 |
| `participation-rejected`, `participation-removed` | participation | `{}` (`text` = reason when given) | FR-305 AC 5, FR-319 |
| `participation-accounted-for` | participation | `{}` (`text` = note) | FR-212 AC 2 |
| `participation-team-changed` | participation, team (old and new) | `{ changes }` (teamId) | FR-313 |
| `team-created` | team | `{ name }` | FR-309 |
| `team-changed` | team | `{ changes }` (name, supervisionMode) | FR-314 AC 3 |
| `team-leader-appointed` | team, participation (new, and former when replaced) | `{ replaced }` | FR-309, FR-314 AC 3 |
| `team-leader-missing` | team, participation (former leader) | `{ cause }` (`checked-out`, `released`, `removed`, `moved`) | FR-314 |
| `team-invitation-sent`, `team-invitation-answered` | team, participation | `{ invitationId }`, `{ invitationId, accepted }` | FR-310 |
| `task-created` | task | `{ name, type, sweepWidthM, extendsBeyondSearchArea }` | FR-401 |
| `task-changed` | task | `{ changes }` (name, sweepWidthM, instructions, geometry as `geometryChanged: true`) | FR-410 AC 3 |
| `task-assigned`, `assignment-cancelled` | task, team or participation | `{ assignmentId, state }` | FR-403, FR-410 |
| `assignment-answered` | task, team or participation | `{ assignmentId, accepted }` (`text` = reason) | FR-404 |
| `assignment-outcome-reported` | task, team or participation | `{ assignmentId, outcome, coveredPct? }` (`text` = reason) | FR-408 |
| `assignment-assignee-left` | task, team or participation | `{ assignmentId }` | FR-411 |
| `assignment-distributed` | task, team | `{ assignmentId, participationId, onTask }`, or `{ assignmentId, restoredCount }` | FR-405, ADR-0029 |
| `task-closed`, `task-suspended` | task | `{ cause }` (`c2`, `search-ended`) (`text` = suspend reason) | FR-412, FR-211 AC 1 |

v0.6 adds (Sensitive text never enters `data`; for `subject-found` the log keeps only the alert id):

| Type | Refs | `data` | SRS |
|---|---|---|---|
| `alert-raised` | alert, participation or team | `{ alertId, type, level }` | FR-801 AC 2 |
| `alert-acknowledged` | alert | `{ alertId }` | FR-802 AC 1 |
| `alert-resolved` | alert, participation or team | `{ alertId, cause }` (`text` = note or rejection reason) | FR-803, FR-807 AC 2, FR-808 AC 2, FR-809 |
| `alert-text-added` | alert, participation | `{ alertId, type, level }` (`text` = the added text; for `subject-found` no participation ref, no type, and no text). Also written when a text that waited joins a new alert, and accepted after the sender's participation ended. | FR-806 AC 3 (v0.16) |
| `broadcast-sent` | broadcast, team (scope `team`) | `{ broadcastId, scope, templateCode?, recipientCount }` (`text` = message) | FR-811, FR-211 AC 2 |
| `priority-event-received` | participation | `{ eventId, type }` | FR-508, FR-902 |

Refs `kind` adds `alert` and `broadcast` (open catalog). Info alerts produce `alert-raised` only. Later sprints add disconnects and exports (FR-902).
