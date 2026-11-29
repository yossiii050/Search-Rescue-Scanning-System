# ICD-004: Operations Bus Events and Minimal API

| Field     | Value                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Version   | Draft v0.5 (Sprint 6 subset)                                                                                                                                                                                                                                                                                                                                                                                                |
| Date      | 2026-11-28                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Provider  | `operations`                                                                                                                                                                                                                                                                                                                                                                                                                |
| Consumers | Bus events: `telemetry`, `coverage`, `realtime-gateway`, `subject-vault` (v0.4). API: C2 web (v0.4), `realtime-gateway` (incident lookup, v0.4), `simulator`, demo tooling, later the mobile app (through the edge gateway)                                                                                                                                                                                                 |
| Spec      | `contracts/openapi/operations.v1.yaml` (API, extends the existing snapshot spec); `contracts/asyncapi/bus-operations.v1.yaml` (events, new); shared schemas in `contracts/schemas/`                                                                                                                                                                                                                                         |
| Related   | ADR-0002, ADR-0003, ADR-0004, ADR-0011, ADR-0013, ADR-0015, ADR-0016, ADR-0021, ADR-0022, ADR-0023, ADR-0024 (v0.5); ICD-006; ICD-001 §2.3, ICD-002 §4, §5.4, §5.5, ICD-003 §1, §4; ADR-0018; FR-201–216, FR-705, FR-707, FR-901–906, FR-1001, FR-1011, FR-307, FR-308, FR-513, FR-515, FR-516, FR-601, FR-612; FR-302, FR-305–315, FR-318, FR-319, FR-401–412, FR-608 (v0.5); NFR-104, NFR-402, NFR-803; architecture DD-4 |

This ICD resolves **DD-4a**: the `sar.operations.*` events that `telemetry` and `realtime-gateway` need in Sprint 2, and the minimal `operations` API needed to run an Exercise incident with simulated searchers. **DD-4b** (field real-time hub `/hubs/field`, alerts, teams, tasks, incident closure) is deferred to later revisions.

### Change Log

| Version | Date       | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1     | 2026-11-25 | Sprint 2 subset (DD-4a).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 0.2     | 2026-11-26 | Sprint 3 planning (additive): per-incident coverage settings with history (§2.2, NFR-402, FR-612), optional initial values when opening an incident (§1.2), new endpoint to change them (§1.6), `coverage` added as a consumer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 0.3     | 2026-11-26 | Sprint 4 planning (no wire change): actor identifiers for `changedBy` (§1.7, ICD-005 §1.8; resolves the open item of OQ-017); bearer authentication with Keycloak tokens on every endpoint; `401`/`403` reason codes shared with ICD-005 §1.9.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 0.4     | 2026-11-27 | Sprint 5 planning (all changes additive): incident list, lookup, edit, search area, catalogs (§1.8); reference points (§1.9); subjects with visibility tiers and photo (§1.10, ADR-0022); end search, accountability, close (§1.11); event log API (§1.12, ADR-0021); effects on existing endpoints and the actor of simulated participations (§1.13, OQ-034); `incident-updated` produces `closedAt` and adds lifecycle fields, `participation-upserted` adds `endReason` (§2.2, §2.3); new events `subject-upserted`, `reference-point-upserted`, `log-entry-appended` (§2.4–§2.6); log entry type catalog (§6). Opening is now recorded in the log (§1.2 step 4).                                                                                                                                        |
| 0.5     | 2026-11-28 | Sprint 6 planning (all changes additive, ADR-0024): participation management (§1.14: trust level and qualifications for simulated participations, approval, rejection, release, removal, accounted-for marking, team rule for Casual scanning); teams (§1.15); tasks and assignments (§1.16, §1.17); catalogs add `taskTypes` and `taskSweepWidthM`; end search closes or suspends tasks (§1.11, FR-211 AC 1); accountability adds removed participations and `teamId` (§1.11, FR-212 AC 2–3); `participation-upserted` produces `teamId`, `taskId`, adds `qualifications`, `accountedFor` and end reasons `released`, `removed`, `rejected` (§2.3); new events `team-upserted`, `task-upserted` (§2.8, §2.9); `operations` consumes `sar.coverage.updated.v1` task statistics (§2.10); new log types (§6). |

Common conventions (time, coordinates, catalogs, errors, classification) follow the ICD README. Req. column rule: a field that is not marked optional is required.

---

## 1. API

### 1.1 Endpoints

| Method          | Path                                                   | Capability                                                                                                                      | Purpose                                                                              |
| --------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `POST`          | `/v1/incidents`                                        | `incidents.create`                                                                                                              | Open an incident (FR-201, FR-202, FR-207 AC 1).                                      |
| `GET`           | `/v1/c2/incidents/{incidentId}/operations-snapshot`    | `c2.view`                                                                                                                       | Operations snapshot (ICD-002 §4, unchanged).                                         |
| `POST`          | `/v1/incidents/{incidentId}/simulated-participations`  | `simulation.manage` (scope `E`)                                                                                                 | Create a simulated participation (FR-513 AC 3, AC 5; ADR-0011 §4).                   |
| `PUT`           | `/v1/incidents/{incidentId}/coverage-settings`         | `incidents.settings.edit`                                                                                                       | Change the incident's coverage settings (FR-612, NFR-402). Added in v0.2.            |
| `POST`          | `/v1/participations/{participationId}/state`           | `simulation.manage` (scope `E`) for simulated participations; `scan.operate` on an owned participation (planned, mobile sprint) | Change the participation state (FR-307 subset).                                      |
| `GET`           | `/v1/incidents`                                        | `incidents.view`                                                                                                                | Incident list (FR-216). v0.4, §1.8.                                                  |
| `GET`           | `/v1/incidents/{incidentId}`                           | `incidents.view`                                                                                                                | One incident (FR-216 AC 2; lookup by `realtime-gateway`, ICD-002 §2.2 rule 3). v0.4. |
| `PATCH`         | `/v1/incidents/{incidentId}`                           | `incidents.edit`                                                                                                                | Edit name, type, sensitivity (FR-204). v0.4.                                         |
| `PUT`           | `/v1/incidents/{incidentId}/search-area`               | `incidents.searcharea.edit`                                                                                                     | Change the search-area radius (FR-207). v0.4.                                        |
| `GET`           | `/v1/catalogs`                                         | `c2.view`                                                                                                                       | Catalog codes and search-area limits (FR-203, FR-205). v0.4.                         |
| `POST`          | `/v1/incidents/{incidentId}/reference-points`          | `incidents.refpoints.manage`                                                                                                    | Add a reference point (FR-206). v0.4, §1.9.                                          |
| `PATCH`         | `/v1/reference-points/{referencePointId}`              | `incidents.refpoints.manage`                                                                                                    | Edit or move a reference point (FR-206). v0.4.                                       |
| `POST`          | `/v1/incidents/{incidentId}/subjects`                  | `subjects.manage`                                                                                                               | Add a subject (FR-208). v0.4, §1.10.                                                 |
| `GET`           | `/v1/incidents/{incidentId}/subjects`                  | `subjects.view.basic`                                                                                                           | Subjects of the incident, filtered by tier (FR-1001). v0.4.                          |
| `PATCH`         | `/v1/subjects/{subjectId}`                             | `subjects.manage`                                                                                                               | Edit non-sensitive fields (FR-209). v0.4.                                            |
| `POST`          | `/v1/subjects/{subjectId}/resolve`                     | `subjects.resolve`                                                                                                              | Resolve a subject (FR-210). v0.4.                                                    |
| `PUT`, `DELETE` | `/v1/subjects/{subjectId}/photo`                       | `subjects.manage`                                                                                                               | Upload or remove the photo (FR-208, ADR-0022 rules 11–13). v0.4.                     |
| `GET`           | `/v1/subjects/{subjectId}/photo`                       | `subjects.view.basic`                                                                                                           | Photo (JPEG). v0.4.                                                                  |
| `POST`          | `/v1/incidents/{incidentId}/end-search`                | `incidents.endsearch`                                                                                                           | End the search (FR-211 subset). v0.4, §1.11.                                         |
| `GET`           | `/v1/incidents/{incidentId}/accountability`            | `accountability.view`                                                                                                           | Accountability list (FR-212 subset). v0.4.                                           |
| `POST`          | `/v1/incidents/{incidentId}/close`                     | `incidents.close`; `incidents.close.override` with an override                                                                  | Close the incident (FR-213, FR-214). v0.4.                                           |
| `GET`           | `/v1/incidents/{incidentId}/log`                       | `log.view`                                                                                                                      | Event log page (FR-901, FR-905, FR-906). v0.4, §1.12.                                |
| `POST`          | `/v1/incidents/{incidentId}/log`                       | `log.write`                                                                                                                     | Manual entry (FR-903). v0.4.                                                         |
| `POST`          | `/v1/incidents/{incidentId}/log/{entryId}/corrections` | `log.write`                                                                                                                     | Correction (FR-904 AC 2). v0.4.                                                      |
| `POST`          | `/v1/participations/{participationId}/approve`         | `participants.approve`                                                                                                          | Approve a pending participation (FR-305 AC 3). v0.5, §1.14.                          |
| `POST`          | `/v1/participations/{participationId}/reject`          | `participants.approve`                                                                                                          | Reject a pending participation (FR-305 AC 5). v0.5.                                  |
| `POST`          | `/v1/participations/{participationId}/release`         | `participants.release`                                                                                                          | Release (FR-318). v0.5.                                                              |
| `POST`          | `/v1/participations/{participationId}/remove`          | `participants.remove`                                                                                                           | Remove (FR-319). v0.5.                                                               |
| `POST`          | `/v1/participations/{participationId}/accounted-for`   | `participants.remove`                                                                                                           | Mark a removed participation accounted for (FR-212 AC 2). v0.5.                      |
| `PUT`           | `/v1/participations/{participationId}/team`            | `teams.manage`                                                                                                                  | Move into, between, or out of teams (FR-313). v0.5, §1.15.                           |
| `POST`          | `/v1/incidents/{incidentId}/teams`                     | `teams.manage`                                                                                                                  | Create a team (FR-309). v0.5.                                                        |
| `PATCH`         | `/v1/teams/{teamId}`                                   | `teams.manage`                                                                                                                  | Rename; set supervision mode (FR-314 AC 3). v0.5.                                    |
| `PUT`           | `/v1/teams/{teamId}/leader`                            | `teams.manage`                                                                                                                  | Appoint or replace the Team Leader (FR-309, FR-314). v0.5.                           |
| `POST`          | `/v1/teams/{teamId}/invitations`                       | `teams.invite`                                                                                                                  | Invite a participation (FR-310). v0.5.                                               |
| `POST`          | `/v1/team-invitations/{invitationId}/response`         | `incidents.join` on an owned participation (mobile sprint); `simulation.manage` (scope `E`) for a simulated invitee             | Accept or decline (FR-310 AC 1–3). v0.5.                                             |
| `POST`          | `/v1/incidents/{incidentId}/tasks`                     | `tasks.manage`                                                                                                                  | Create a task (FR-401, FR-402). v0.5, §1.16.                                         |
| `PATCH`         | `/v1/tasks/{taskId}`                                   | `tasks.manage`                                                                                                                  | Re-task: name, geometry, sweep width, instructions (FR-410). v0.5.                   |
| `POST`          | `/v1/tasks/{taskId}/close`                             | `tasks.manage`                                                                                                                  | Close a reported task (FR-412). v0.5.                                                |
| `POST`          | `/v1/tasks/{taskId}/suspend`                           | `tasks.manage`                                                                                                                  | Suspend a task (FR-412). v0.5.                                                       |
| `POST`          | `/v1/tasks/{taskId}/assignments`                       | `tasks.manage`                                                                                                                  | Assign (FR-403). v0.5, §1.17.                                                        |
| `POST`          | `/v1/assignments/{assignmentId}/cancel`                | `tasks.manage`                                                                                                                  | Cancel an assignment (FR-410 reassignment). v0.5.                                    |
| `POST`          | `/v1/assignments/{assignmentId}/response`              | `tasks.respond` (mobile sprint); `simulation.manage` (scope `E`) for a simulated respondent                                     | Accept or reject (FR-404). v0.5.                                                     |
| `POST`          | `/v1/assignments/{assignmentId}/outcome`               | `tasks.respond` (mobile sprint); `simulation.manage` (scope `E`) for a simulated respondent                                     | Report the outcome (FR-408). v0.5.                                                   |

All mutating endpoints of v0.4 reject a change to a closed incident with `422 incident.not-open` (FR-214 AC 1). Capabilities with qualifier E (SRS Appendix A) are evaluated against the incident's `mode`.

Synchronous calls between services (ADR-0002 rule 2): only `realtime-gateway` → `GET /v1/incidents/{incidentId}`, on an incident-cache miss, with the `realtime-gateway` client credentials (v0.4, ICD-002 §2.2 rule 3). The gateway degrades to `incident.lookup-unavailable` when `operations` does not answer within 2 s.

### 1.2 `POST /v1/incidents`

Request `OpenIncidentRequest`:

| Field                   | Type                    | Req.     | Class | Description                                                                                        |
| ----------------------- | ----------------------- | -------- | ----- | -------------------------------------------------------------------------------------------------- |
| `name`                  | string (1–200)          | Yes      | Pers  | Incident name.                                                                                     |
| `primaryReferencePoint` | `{ lat, lon }`          | Yes      | Pers  | Location of the primary reference point (type, time, and source are completed later, FR-201 AC 3). |
| `mode`                  | string                  | Optional | Int   | `exercise` or `real`. When absent, the deployment's default mode is used.                          |
| `type`                  | string                  | Optional | Int   | Incident type code (§1.8 catalogs, FR-203). Default `other`. Added in v0.4.                        |
| `sensitivity`           | string                  | Optional | Int   | `standard` (default) or `sensitive` (FR-203 AC 2). Added in v0.4.                                  |
| `coverageSettings`      | `CoverageSettingsInput` | Optional | Int   | Initial coverage settings (§1.6). Absent fields take the deployment defaults. Added in v0.2.       |

Processing:

1. The incident is created in state `open`, with a new `incidentId`, `openedAt`, mode, and the default search area: a circle centered on the primary reference point with the configured default radius (FR-201 AC 1, FR-207 AC 1).
2. Incident settings are initialized from the deployment defaults (NFR-402), see §2.2; coverage settings from `coverageSettings` where given. Values outside the allowed limits are rejected (`422 settings.out-of-range`).
3. The incident and its `incident-updated` event are committed in one transaction (outbox, ADR-0003). The operations-stream sequence is assigned in the same transaction (§3).
4. The opening is recorded in the event log in the same transaction (`incident-opened`, FR-201 AC 4; ADR-0021 rule 2). Since v0.4.

Response `201 Created`: `IncidentSummary` (ICD-002 §5.5), `Location: /v1/incidents/{incidentId}`.

| Status | `reasonCode`                | Meaning                                                                                                         |
| ------ | --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `400`  | `request.schema-invalid`    | Missing name or reference point, or malformed body (FR-201 AC 2).                                               |
| `422`  | `incident.mode-not-allowed` | The requested mode is not allowed by deployment configuration (FR-202 AC 1; v1 allows only `exercise`).         |
| `422`  | `settings.out-of-range`     | A coverage setting is outside its allowed limits (FR-612 AC 2). Problem Details include `field`. Added in v0.2. |

### 1.3 `POST /v1/incidents/{incidentId}/simulated-participations`

Request `CreateSimulatedParticipationRequest`:

| Field            | Type           | Req.     | Class | Description                                                                                                                                                   |
| ---------------- | -------------- | -------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `displayName`    | string (1–100) | Yes      | Pers  | Shown in the C2 participant list.                                                                                                                             |
| `requestId`      | uuid           | Yes      | Int   | Client-generated idempotency key; a repeated `requestId` returns the original result.                                                                         |
| `trustLevel`     | string         | Optional | Int   | v0.5. `casual`, `trained` (default), `tl-qualified`.                                                                                                          |
| `qualifications` | string[]       | Optional | Int   | v0.5. Qualification codes (identity qualification catalog, ICD-005); default empty. Unknown codes are accepted as given (the C2 shows an unknown code as is). |

Processing: the participation is created with `isSimulated = true` (FR-513 AC 3, AC 5; A-SRS-25), version 1, in state `joined`, or in `pending-approval` when `trustLevel = casual` (v0.5, FR-305 AC 1–2).

Response `201 Created`: `Participation` (§1.5).

| Status | `reasonCode`            | Meaning                                             |
| ------ | ----------------------- | --------------------------------------------------- |
| `404`  | `incident.not-found`    |                                                     |
| `422`  | `incident.not-exercise` | The incident is not in Exercise mode (FR-513 AC 1). |
| `422`  | `incident.not-open`     | The incident is not open.                           |

### 1.4 `POST /v1/participations/{participationId}/state`

Request `ChangeParticipationStateRequest`:

| Field             | Type   | Req. | Class | Description                                                     |
| ----------------- | ------ | ---- | ----- | --------------------------------------------------------------- |
| `targetState`     | string | Yes  | Int   | Sprint 2 subset: `joined`, `scanning`, `paused`, `checked-out`. |
| `expectedVersion` | int    | Yes  | Int   | ADR-0015 rule 2.                                                |

Allowed transitions (FR-307 AC 1 subset): `joined` ↔ `scanning`; `scanning` ↔ `paused`; any non-terminal state → `checked-out`. `checked-out` is terminal. v0.5: the other FR-307 transitions are made by the commands of §1.14 and §1.15; a `casual` participation without a team cannot enter `scanning` (`422 participation.team-required`, FR-311 AC 1).

Response `200 OK`: `Participation` (§1.5).

| Status | `reasonCode`                           | Meaning                                                                                                                                       |
| ------ | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `404`  | `participation.not-found`              |                                                                                                                                               |
| `409`  | `concurrency.version-conflict`         | `expectedVersion` differs from the current version. Problem Details include `currentVersion`, `changedAt`, and `changedBy` (ADR-0015 rule 3). |
| `422`  | `participation.transition-not-allowed` | Transition not in the allowed set (FR-307 AC 2).                                                                                              |

### 1.5 `Participation`

| Field              | Type               | Req.     | Class | Description                                                                                                              |
| ------------------ | ------------------ | -------- | ----- | ------------------------------------------------------------------------------------------------------------------------ |
| `participationId`  | uuid               | Yes      | Int   |                                                                                                                          |
| `incidentId`       | uuid               | Yes      | Int   |                                                                                                                          |
| `displayName`      | string             | Yes      | Pers  |                                                                                                                          |
| `state`            | string             | Yes      | Int   | FR-307 codes: `pending-approval`, `awaiting-team`, `joined`, `scanning`, `paused`, `checked-out`, `removed`, `rejected`. |
| `trustLevel`       | string             | Yes      | Int   | `casual`, `trained`, `tl-qualified`.                                                                                     |
| `isSimulated`      | boolean            | Yes      | Int   |                                                                                                                          |
| `qualifications`   | string[]           | Optional | Int   | v0.5. Always sent by v0.5+ producers (empty when none).                                                                  |
| `teamId`, `taskId` | uuid               | Optional | Int   | v0.5 (ADR-0024 rules 2, 12).                                                                                             |
| `endReason`        | string             | Optional | Int   | v0.4 codes plus `released`, `removed`, `rejected` (v0.5).                                                                |
| `accountedFor`     | `{ note, by, at }` | Optional | Pers  | v0.5. Set by §1.14 accounted-for; `note` 1–1000 characters, `by` actor identifier.                                       |
| `version`          | int                | Yes      | Int   | ADR-0015.                                                                                                                |

### 1.6 `PUT /v1/incidents/{incidentId}/coverage-settings`

Added in v0.2. Request `ChangeCoverageSettingsRequest`: `{ settings: CoverageSettingsInput, expectedVersion }` (incident `version`, ADR-0015).

`CoverageSettingsInput` (all fields optional; an absent field keeps its current value):

| Field                     | Type   | Default (NFR-402 _initial_) | Allowed range (deployment configuration, initial) | Description                                           |
| ------------------------- | ------ | --------------------------- | ------------------------------------------------- | ----------------------------------------------------- |
| `sweepWidthM`             | number | 20                          | 2–200                                             | Incident default sweep width (FR-601, FR-612).        |
| `rejectionAccuracyM`      | number | 50                          | 5–500, and > `lowAccuracyThresholdM`              | Reports with worse accuracy add no coverage (FR-603). |
| `onFootSpeedThresholdKmh` | number | 10                          | 2–50                                              | FR-604.                                               |
| `maxPlausibleSpeedKmh`    | number | 150                         | 20–1000, and > `onFootSpeedThresholdKmh`          | FR-603.                                               |
| `gapTimeSec`              | number | 120                         | 10–3600                                           | FR-606.                                               |
| `gapDistanceM`            | number | 100                         | 5–5000                                            | FR-606.                                               |

Processing: the change is committed with a new entry in the coverage settings history, `effectiveFrom` = commit time (server), and the incident `version` is incremented. The change applies to coverage recorded after `effectiveFrom`; earlier coverage keeps its values (FR-612 AC 1). The `lowAccuracyThresholdM` stays in `IncidentTelemetrySettings` (§2.2): it is applied at ingestion by `telemetry`, and `coverage` uses each report's `lowAccuracy` flag (ADR-0018 rule 2). Changing telemetry settings is not part of v0.2.

Response `200 OK`: `IncidentSummary` (ICD-002 §5.5).

| Status | `reasonCode`                   | Meaning     |
| ------ | ------------------------------ | ----------- |
| `404`  | `incident.not-found`           |             |
| `409`  | `concurrency.version-conflict` | As in §1.4. |
| `422`  | `settings.out-of-range`        | As in §1.2. |
| `422`  | `incident.not-open`            |             |

---

### 1.7 Actor Identifiers and Authentication (v0.3)

- `changedBy` (in 409 Problem Details, ADR-0015 rule 3, and wherever a change records its author) is an optional non-empty string holding an **actor identifier** (ICD-005 §1.8): the token `sub` for a user, `client:<clientId>` for a service client (for example `client:simulator`), `system` for actions the service takes itself. The schema type is unchanged.
- Every endpoint requires `Authorization: Bearer <access token>` from realm `sar` (ADR-0007). Authentication and authorization failures use the shared codes `401 auth.unauthenticated`, `403 auth.capability-missing`, `403 auth.user-blocked` (ICD-005 §1.9). Capability scope qualifier E is evaluated against the incident's `mode` (ICD-005 §3 rule 3).

### 1.8 Incident List, Lookup, Edit, Search Area, Catalogs (v0.4)

`IncidentListItem` (response of `GET /v1/incidents` items and of `GET /v1/incidents/{incidentId}`):

| Field                    | Type              | Req.     | Class | Description                                      |
| ------------------------ | ----------------- | -------- | ----- | ------------------------------------------------ |
| `incident`               | `IncidentSummary` | Yes      | Pers  | ICD-002 §5.5 (v0.6 adds `type`, `sensitivity`).  |
| `openedAt`               | time              | Yes      | Int   |                                                  |
| `closedAt`               | time              | Optional | Int   |                                                  |
| `outcome`                | string            | Optional | Int   | Incident outcome code, once closed (FR-213).     |
| `activeParticipantCount` | int ≥ 0           | Yes      | Int   | Participations not in a terminal state (FR-216). |

`GET /v1/incidents?state=open|closed&cursor=&limit=`: newest `openedAt` first; `state` optional (both when absent); `limit` 1–100, default 50. Response `{ items: [IncidentListItem], nextCursor? }`.

`PATCH /v1/incidents/{incidentId}`, request `EditIncidentRequest`: `{ name?, type?, sensitivity?, expectedVersion }` (at least one field). `mode` is not editable (FR-202 AC 2): a body containing `mode` is rejected with `400 request.schema-invalid`. Log entry `incident-details-changed` with `changes` old and new (FR-204 AC 2). Response `200`: `IncidentSummary`.

`PUT /v1/incidents/{incidentId}/search-area`, request `{ shape: { type: "circle", radiusM }, expectedVersion }`. `radiusM` must lie in the configured limits (initial 50–50,000 m; `422 search-area.out-of-range`); another `type` is `422 search-area.shape-not-supported` in MVP (FR-207 AC 4). Log entry `search-area-changed`. Response `200`: `IncidentSummary`.

`GET /v1/catalogs` response (codes only, ADR-0017; the C2 resolves labels in `packages/i18n` and shows an unknown code as is):

| Field                       | Type                                         | Description                                                                                                                                              |
| --------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `incidentTypes`             | string[]                                     | Initial `adult`, `child`, `elderly-dementia`, `other` (FR-203 AC 1).                                                                                     |
| `sensitivityLevels`         | string[]                                     | `standard`, `sensitive`.                                                                                                                                 |
| `referencePointTypes`       | string[]                                     | Initial `ipp`, `pls`, `lkp`, `family-report`, `verified-finding`, `other` (FR-205 AC 1).                                                                 |
| `referencePointConfidences` | string[]                                     | Initial `low`, `medium`, `high`.                                                                                                                         |
| `subjectOutcomes`           | string[]                                     | `found-alive`, `found-deceased`, `other` (FR-210).                                                                                                       |
| `incidentOutcomes`          | string[]                                     | `found-alive`, `found-deceased`, `stopped-without-finding`, `false-alarm`, `exercise`, `other` (FR-213).                                                 |
| `logEntryTypes`             | string[]                                     | §6.                                                                                                                                                      |
| `searchArea`                | `{ defaultRadiusM, minRadiusM, maxRadiusM }` | Deployment configuration (FR-207 AC 1, ICD4-OP-2).                                                                                                       |
| `taskTypes`                 | string[]                                     | v0.5. Initial `area-scan` (FR-402 AC 1). Optional in the v1 schema, always sent by v0.5+ producers.                                                      |
| `taskSweepWidthM`           | `{ minM, maxM }`                             | v0.5. Allowed task sweep width; initial 2–200 m, the same limits as the incident setting (FR-401 AC 2). Optional in the v1 schema, always sent by v0.5+. |

All catalogs are deployment configuration (NFR-1103); adding a code needs no code change. Every catalog field in a request is validated against the current catalog (`422 catalog.unknown-code` with `field` and `value`).

### 1.9 Reference Points (v0.4)

`ReferencePoint`:

| Field              | Type           | Req.     | Class | Description                                        |
| ------------------ | -------------- | -------- | ----- | -------------------------------------------------- |
| `referencePointId` | uuid           | Yes      | Int   |                                                    |
| `incidentId`       | uuid           | Yes      | Int   |                                                    |
| `type`             | string         | Yes      | Int   | §1.8 catalog.                                      |
| `location`         | `{ lat, lon }` | Yes      | Pers  |                                                    |
| `time`             | time           | Optional | Int   | When the subject was at this point, if known.      |
| `source`           | string         | Optional | Pers  | Free text, 1–200 (for example "mother, by phone"). |
| `confidence`       | string         | Optional | Int   | §1.8 catalog.                                      |
| `isPrimary`        | boolean        | Yes      | Int   | Exactly one per incident (FR-205).                 |
| `version`          | int            | Yes      | Int   | ADR-0015, per reference point.                     |

Opening an incident creates its primary reference point with type `ipp` (FR-205 AC 2); its id appears in the operations snapshot (ICD-002 v0.6 §4).

`POST /v1/incidents/{incidentId}/reference-points`: `{ type, location, time?, source?, confidence?, requestId }` (idempotent by `requestId`); the new point is never primary. Response `201`: `ReferencePoint`. Log entry `reference-point-added`.

`PATCH /v1/reference-points/{referencePointId}`: `{ type?, location?, time?, source?, confidence?, expectedVersion }`; a field set to `null` clears an optional field. Moving the primary (a new `location`) moves the search-area center and increments the incident `version` in the same transaction, publishing both `reference-point-upserted` and `incident-updated` (FR-206 AC 2). Tasks and recorded coverage are not changed (FR-206 AC 3); `coverage` keeps its projection origin (ADR-0018 rule 1). Log entry `reference-point-moved` (location changed) or `reference-point-changed` (other fields). Response `200`: `ReferencePoint`.

Changing which point is primary is not part of v0.4.

### 1.10 Subjects (v0.4)

`Subject` (non-sensitive fields only; sensitive fields are in `subject-vault`, ICD-006, ADR-0022):

| Field           | Type                                                | Req.     | Class | Tier (FR-1001 initial) | Description                                                                                                                                                                                       |
| --------------- | --------------------------------------------------- | -------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `subjectId`     | uuid                                                | Yes      | Int   | basic                  |                                                                                                                                                                                                   |
| `incidentId`    | uuid                                                | Yes      | Int   | basic                  |                                                                                                                                                                                                   |
| `displayLabel`  | string (1–100)                                      | Yes      | Pers  | basic                  | "Unknown" is acceptable (FR-208 AC 2).                                                                                                                                                            |
| `firstName`     | string                                              | Optional | Pers  | basic                  |                                                                                                                                                                                                   |
| `lastName`      | string                                              | Optional | Pers  | extended               |                                                                                                                                                                                                   |
| `age`           | int 0–130                                           | Optional | Pers  | basic                  |                                                                                                                                                                                                   |
| `description`   | string (≤ 2000)                                     | Optional | Pers  | basic                  | General description.                                                                                                                                                                              |
| `clothing`      | string (≤ 2000)                                     | Optional | Pers  | extended               |                                                                                                                                                                                                   |
| `equipment`     | string (≤ 2000)                                     | Optional | Pers  | extended               |                                                                                                                                                                                                   |
| `circumstances` | string (≤ 4000)                                     | Optional | Pers  | extended               | Circumstances of disappearance.                                                                                                                                                                   |
| `hasPhoto`      | boolean                                             | Yes      | Int   | basic                  |                                                                                                                                                                                                   |
| `photoVersion`  | int                                                 | Optional | Int   | basic                  | Present when `hasPhoto`; used as `ETag`.                                                                                                                                                          |
| `resolution`    | `{ outcome, outcomeText?, resolvedAt, resolvedBy }` | Optional | Pers  | C2 only                | FR-210. `outcomeText` required when `outcome` is `other`. Returned only to callers holding `c2.view` (A-SRS-18: outcomes reach only C2, the Incident Commander, and Team Leaders through FR-809). |
| `version`       | int                                                 | Yes      | Int   | basic                  | ADR-0015.                                                                                                                                                                                         |

Tier rule (ADR-0022 rule 10): fields above the caller's tier are omitted, not masked (FR-1001 AC 1). The field-to-tier mapping is configuration (FR-1001 AC 2). Holders of `subjects.view.extended` get the extended tier; holders of only `subjects.view.basic` get the basic tier.

`GET /v1/incidents/{incidentId}/subjects` response: `{ items: [Subject], allSubjectsResolved? }` (`allSubjectsResolved` only for callers holding `c2.view`, like `resolution`). `allSubjectsResolved` is true when the incident has at least one subject and every subject is resolved (FR-210 AC 3: the C2 prompts to end the search; nothing ends automatically).

`POST /v1/incidents/{incidentId}/subjects`: `{ displayLabel, firstName?, lastName?, age?, description?, clothing?, equipment?, circumstances?, requestId }`. At most 20 subjects per incident (configuration; FR-208 AC 3 requires 5; `422 subjects.limit-reached`). Response `201`: `Subject`. Log entry `subject-added`.

`PATCH /v1/subjects/{subjectId}`: any of the editable fields, `null` clears, plus `expectedVersion`. Log entry `subject-changed` with old and new values (all non-sensitive). Response `200`: `Subject`.

`POST /v1/subjects/{subjectId}/resolve`: `{ outcome, outcomeText?, expectedVersion }`. A resolved subject cannot be resolved again (`422 subject.already-resolved`); a mistaken resolution is corrected by a log correction and a later revision (not v0.4). Tasks and participations are not affected (FR-210 AC 2). Log entry `subject-resolved`.

Photo endpoints: ADR-0022 rules 11–13. `PUT` body is the raw image (`Content-Type` `image/jpeg`, `image/png`, or `image/webp`), at most 5 MB, with `If-Match` optional; response `200`: `Subject`. `GET` returns `image/jpeg`. `DELETE` response `200`: `Subject`. Log entries `subject-photo-changed`, `subject-photo-removed`.

### 1.11 End Search, Accountability, Close (v0.4)

`POST /v1/incidents/{incidentId}/end-search`: `{ expectedVersion }`. The incident stays `open` with `subStatus = demobilizing` (FR-211). Effects in v0.4: new simulated participations are rejected (`422 incident.not-accepting-joins`, FR-211 AC 3); telemetry continues for participations that have not checked out (FR-211 AC 4). v0.5 (AC 1, ADR-0024 rule 16): in the same transaction every `reported` task is closed and every other non-terminal task is suspended, and their active assignments end with `endReason = search-ended`; new tasks are rejected with `422 incident.not-accepting-tasks` (AC 3). The "search ended" critical broadcast (AC 2, Sprint 7) is added by a later revision as part of this same transaction. A second call is `422 incident.already-demobilizing`. Log entry `search-ended`. Response `200`: `IncidentSummary`.

`GET /v1/incidents/{incidentId}/accountability` response `{ items: [AccountabilityItem] }`, every participation not in a terminal state (`checked-out`, `rejected`), in v0.4 (FR-212 AC 1, AC 3):

| Field             | Type    | Req.     | Class | Description                                                                                                |
| ----------------- | ------- | -------- | ----- | ---------------------------------------------------------------------------------------------------------- |
| `participationId` | uuid    | Yes      | Int   |                                                                                                            |
| `displayName`     | string  | Yes      | Pers  |                                                                                                            |
| `state`           | string  | Yes      | Int   |                                                                                                            |
| `isSimulated`     | boolean | Yes      | Int   |                                                                                                            |
| `teamId`          | uuid    | Optional | Int   | Produced from v0.5 (FR-212 AC 3).                                                                          |
| `endReason`       | string  | Optional | Int   | v0.5: `removed` for a removed participation not yet accounted for.                                         |
| `phone`           | string  | Optional | Pers  | Absent for simulated participations; from the identity read model for user participations (mobile sprint). |

Last known position and last update time come from the telemetry snapshot, joined in the C2 by `participationId` (no synchronous call between services, ADR-0002 rule 2). v0.5: the list also holds every `removed` participation without `accountedFor` (FR-212 AC 2, §1.14). Blocked users (FR-113 AC 4) are added with user participations (mobile sprint).

`POST /v1/incidents/{incidentId}/close`: `{ outcome, outcomeText?, override?: { reason }, expectedVersion }`.

1. Without `override`, a non-empty accountability list rejects the close with `409 incident.accountability-not-empty`; Problem Details include `unaccounted: [{ participationId, displayName }]` (FR-213 AC 1).
2. With `override`, the caller needs `incidents.close.override`, and `reason` must be 1–1000 characters (`400 request.schema-invalid` otherwise, FR-213 AC 2).
3. On success: `state = closed`, `closedAt` = commit time, `outcome` stored; every non-terminal participation moves to `checked-out` with `endReason = incident-closed` and `endedAt = closedAt` (FR-214); all in one transaction with `incident-updated` and the `participation-upserted` events. Log entries `incident-closed` and, with override, `incident-close-overridden` with the reason and the unaccounted list (FR-213 AC 3).
4. Response `200`: `IncidentSummary`.

### 1.12 Event Log API (v0.4, ADR-0021)

`LogEntry`:

| Field             | Type                    | Req.     | Class | Description                                                                                      |
| ----------------- | ----------------------- | -------- | ----- | ------------------------------------------------------------------------------------------------ |
| `entryId`         | uuid                    | Yes      | Int   |                                                                                                  |
| `incidentId`      | uuid                    | Yes      | Int   |                                                                                                  |
| `logSeq`          | int64                   | Yes      | Int   | Contiguous per incident, from 1.                                                                 |
| `serverTime`      | time                    | Yes      | Int   |                                                                                                  |
| `actor`           | string                  | Yes      | Int   | Actor identifier (ICD-005 §1.8).                                                                 |
| `type`            | string                  | Yes      | Int   | §6.                                                                                              |
| `refs`            | array of `{ kind, id }` | Yes      | Int   | May be empty. `kind`: `incident`, `subject`, `reference-point`, `participation` (open catalog).  |
| `data`            | object                  | Yes      | Pers  | Type-specific (§6). Codes and values only. Never contains a Sensitive property (contract check). |
| `text`            | string (1–4000)         | Optional | Pers  | Manual entries and corrections.                                                                  |
| `location`        | `{ lat, lon }`          | Optional | Pers  | Manual entries.                                                                                  |
| `correctsEntryId` | uuid                    | Optional | Int   | Corrections.                                                                                     |

`GET /v1/incidents/{incidentId}/log?type=&type=&actor=&from=&to=&beforeSeq=&limit=`: filters combine with AND (`type` values with OR); `beforeSeq` pages backwards; `limit` 1–200, default 100. Response `{ items: [LogEntry], nextBeforeSeq? }`, newest first. Without `log.view`: `403 auth.capability-missing` (FR-906 AC 1).

`POST /v1/incidents/{incidentId}/log`: `{ text, location?, ref?: { kind, id }, requestId }`. Response `201`: `LogEntry` of type `manual-entry`.

`POST /v1/incidents/{incidentId}/log/{entryId}/corrections`: `{ text, requestId }`. Response `201`: `LogEntry` of type `correction`, `correctsEntryId = entryId`. `404 log-entry.not-found` when the entry is not in that incident.

Manual entries and corrections are rejected on a closed incident with `422 incident.not-open`, like every other v0.4 mutation (FR-214 AC 1: any change to a closed incident is rejected).

No endpoint edits or deletes entries (FR-904 AC 1).

### 1.13 Effects on Existing Endpoints and Additional Errors (v0.4)

- `POST /v1/incidents/{incidentId}/simulated-participations`: `422 incident.not-accepting-joins` while `subStatus = demobilizing`. The created participation records the caller's actor identifier (for the simulator, `client:simulator`), not a fixed label (resolves OQ-034). Log entry `participation-created`.
- `POST /v1/participations/{participationId}/state`: log entry `participation-state-changed` with old and new state.
- `PUT /v1/incidents/{incidentId}/coverage-settings`: log entry `coverage-settings-changed` with old and new values.

| Status | `reasonCode`                                                                                                     | Meaning                                                                                                       |
| ------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `404`  | `incident.not-found`, `subject.not-found`, `reference-point.not-found`, `log-entry.not-found`, `photo.not-found` |                                                                                                               |
| `409`  | `concurrency.version-conflict`                                                                                   | As in §1.4.                                                                                                   |
| `409`  | `incident.accountability-not-empty`                                                                              | §1.11.                                                                                                        |
| `413`  | `photo.too-large`                                                                                                | Over 5 MB. A body over the edge-gateway limit (6 MB) is rejected by the gateway with `413 request.too-large`. |
| `415`  | `photo.unsupported-type`                                                                                         |                                                                                                               |
| `422`  | `incident.not-open`                                                                                              | The incident is closed.                                                                                       |
| `422`  | `incident.not-accepting-joins`, `incident.already-demobilizing`                                                  | §1.11, §1.13.                                                                                                 |
| `422`  | `catalog.unknown-code`                                                                                           | Problem Details include `field`, `value`.                                                                     |
| `422`  | `search-area.out-of-range`, `search-area.shape-not-supported`                                                    | §1.8.                                                                                                         |
| `422`  | `subjects.limit-reached`, `subject.already-resolved`, `subject.outcome-text-required`                            | §1.10.                                                                                                        |
| `422`  | `photo.undecodable`                                                                                              | The image cannot be decoded.                                                                                  |

### 1.14 Participation Management (v0.5, ADR-0024 rules 6–8)

All requests carry `expectedVersion` of the participation (ADR-0015); responses are `200 Participation` (§1.5). Each command appends its log entry (§6) and publishes `participation-upserted` in the same transaction.

| Endpoint        | Request                        | Rule                                                                                                                                                                                                                                                             |
| --------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `approve`       | `{ expectedVersion }`          | `pending-approval` → `awaiting-team` (FR-305 AC 3). Other states: `422 participation.not-pending`.                                                                                                                                                               |
| `reject`        | `{ reason?, expectedVersion }` | `pending-approval` → `rejected`, `endReason = rejected`, `endedAt` set (FR-305 AC 5). `reason` 1–500 characters, Pers. Other states: `422 participation.not-pending`.                                                                                            |
| `release`       | `{ expectedVersion }`          | Any non-terminal state → `checked-out`, `endReason = released`, `endedAt` set (FR-318).                                                                                                                                                                          |
| `remove`        | `{ reason?, expectedVersion }` | Any non-terminal state → `removed`, `endReason = removed`, `endedAt` set; team membership ends (`teamId` cleared, ADR-0024 rule 4 if leader) (FR-319 AC 2–4). `reason` 1–500 characters, Pers, stored in the log only.                                           |
| `accounted-for` | `{ note, expectedVersion }`    | Only a `removed` participation without `accountedFor`: sets `accountedFor` (FR-212 AC 2). `note` 1–1000 characters (`400 request.schema-invalid` otherwise). Other states: `422 participation.not-removed`; repeated: `422 participation.already-accounted-for`. |

A terminal participation (`checked-out`, `removed`, `rejected`) rejects every command except `accounted-for` with `422 participation.terminal`. Ending a participation that works on a task applies ADR-0024 rules 12–13 (assignee left) in the same transaction.

### 1.15 Teams (v0.5, ADR-0024 rules 2–6)

`Team`:

| Field                   | Type                                                        | Req.     | Class | Description                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------- | -------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `teamId`                | uuid                                                        | Yes      | Int   |                                                                                                                                                    |
| `incidentId`            | uuid                                                        | Yes      | Int   |                                                                                                                                                    |
| `name`                  | string (1–60)                                               | Yes      | Int   | Unique per incident, case-insensitive (`409 team.name-taken`).                                                                                     |
| `leaderParticipationId` | uuid                                                        | Optional | Int   |                                                                                                                                                    |
| `supervisionMode`       | string                                                      | Yes      | Int   | `team-leader` (default) or `c2` (FR-314 AC 3).                                                                                                     |
| `leaderMissingSince`    | time                                                        | Optional | Int   | Set while the team has no leader and `supervisionMode = team-leader` after having had one (FR-314). Absent for a new team that never had a leader. |
| `invitations`           | `[{ invitationId, participationId, invitedBy, invitedAt }]` | Yes      | Int   | Pending invitations only.                                                                                                                          |
| `createdAt`             | time                                                        | Yes      | Int   |                                                                                                                                                    |
| `version`               | int                                                         | Yes      | Int   | ADR-0015.                                                                                                                                          |

Members are not listed in `Team`: they are the participations whose `teamId` is the team (ADR-0024 rule 2).

- `POST /v1/incidents/{incidentId}/teams`: `{ name, requestId }` → `201 Team`. Rejected while the incident is closed (`422 incident.not-open`).
- `PATCH /v1/teams/{teamId}`: `{ name?, supervisionMode?, expectedVersion }` → `200 Team`. Setting `c2` clears `leaderMissingSince`.
- `PUT /v1/teams/{teamId}/leader`: `{ participationId, replace?, expectedVersion }` (team version) → `200 Team`. Errors: `422 team.leader-not-qualified` (not `tl-qualified`, FR-309 AC 1); `409 team.leader-already-appointed` (a leader exists and `replace` is not `true`, FR-309 AC 2); `422 team.member-of-other-team`; `422 participation.terminal`. A non-member appointee becomes a member (its `participation-upserted` is published in the same transaction).
- `POST /v1/teams/{teamId}/invitations`: `{ participationId, expectedVersion }` (team version) → `200 Team`. Errors: `422 team.member-of-other-team` (the invitee is in a team, FR-310 AC 4; this includes this team); `409 team.invitation-pending`; `422 participation.terminal`; `422 participation.not-approved` (the invitee is `pending-approval`).
- `POST /v1/team-invitations/{invitationId}/response`: `{ accept, expectedVersion }` (team version) → `200 Team`. Accept: the invitation is removed, the participation gets `teamId`, and an `awaiting-team` participation becomes `joined` (FR-310 AC 2). Decline: the invitation is removed (FR-310 AC 3, notification Sprint 7). An unknown or answered invitation: `404 team-invitation.not-found`. For a simulated invitee the caller needs `simulation.manage` in an Exercise incident; for a user participation, `incidents.join` and ownership (mobile sprint), otherwise `403 auth.capability-missing`.
- `PUT /v1/participations/{participationId}/team`: `{ teamId | null, expectedVersion }` (participation version) → `200 Participation`. Direct move by C2 (FR-313). Pending invitations of the participation are withdrawn. `null` removes it from its team: rejected for a `casual` participation in `scanning` or `paused` (`422 participation.casual-must-stay-in-team`, FR-311 AC 3). Moving the leader out applies ADR-0024 rule 4. An `awaiting-team` participation moved into a team becomes `joined`. A `pending-approval` participation: `422 participation.not-approved`.

### 1.16 Tasks (v0.5, ADR-0024 rules 9, 11, 13)

`Task` (schema definition `IncidentTask` in `operations.schema.json`, OQ-036):

| Field                     | Type                                  | Req.     | Class | Description                                                                                   |
| ------------------------- | ------------------------------------- | -------- | ----- | --------------------------------------------------------------------------------------------- |
| `taskId`                  | uuid                                  | Yes      | Int   |                                                                                               |
| `incidentId`              | uuid                                  | Yes      | Int   |                                                                                               |
| `name`                    | string (1–100)                        | Yes      | Int   |                                                                                               |
| `type`                    | string                                | Yes      | Int   | `taskTypes` catalog (§1.8).                                                                   |
| `geometry`                | GeoJSON Polygon, LineString, or Point | Optional | Pers  | FR-402. `area-scan` requires a Polygon.                                                       |
| `sweepWidthM`             | number                                | Yes      | Int   | Within `taskSweepWidthM`; default the incident's current sweep width.                         |
| `instructions`            | string (0–2000)                       | Optional | Pers  |                                                                                               |
| `state`                   | string                                | Yes      | Int   | `created`, `assigned`, `accepted`, `in-progress`, `reported`, `closed`, `suspended` (FR-407). |
| `extendsBeyondSearchArea` | boolean                               | Yes      | Int   | FR-401 AC 3 warning.                                                                          |
| `queue`                   | `{ reason, since }`                   | Optional | Int   | ADR-0024 rule 13 (FR-409 AC 1).                                                               |
| `assignments`             | `Assignment[]`                        | Yes      | Int   | §1.17; ended assignments stay in the list.                                                    |
| `createdAt`, `createdBy`  | time, string                          | Yes      | Int   |                                                                                               |
| `closedAt`, `suspendedAt` | time                                  | Optional | Int   |                                                                                               |
| `suspendReason`           | string (1–500)                        | Optional | Pers  |                                                                                               |
| `version`                 | int                                   | Yes      | Int   | ADR-0015. Every assignment command carries it (FR-403 AC 3).                                  |

- `POST /v1/incidents/{incidentId}/tasks`: `{ name, type, geometry?, sweepWidthM?, instructions?, requestId }` → `201 Task` in state `created` with `queue.reason = unassigned` (FR-401 AC 4). Errors: `422 task.geometry-invalid` (self-intersecting, zero area, fewer than 4 positions, or not a Polygon for `area-scan`; Problem Details include `detail` code `self-intersection`, `zero-area`, `wrong-type`; FR-401 AC 1); `422 task.sweep-width-out-of-range` (FR-401 AC 2); `422 catalog.unknown-code`; `422 incident.not-accepting-tasks` (demobilizing, FR-211 AC 3); `422 incident.not-open`.
- `PATCH /v1/tasks/{taskId}`: `{ name?, geometry?, sweepWidthM?, instructions?, expectedVersion }` → `200 Task` (FR-410). Same validation. A `closed` or `suspended` task: `422 task.not-active`. Recorded coverage is not changed (FR-410 AC 2; `coverage` applies a new sweep width only to segments that start after the change, ADR-0024 rule 17).
- `POST /v1/tasks/{taskId}/close`: `{ expectedVersion }`. Only `reported` (`422 task.not-reported`) → `closed` (FR-412).
- `POST /v1/tasks/{taskId}/suspend`: `{ reason?, expectedVersion }`. Any non-terminal state → `suspended`; active assignments end with `endReason = task-suspended`. Terminal: `422 task.not-active`.

### 1.17 Assignments (v0.5, ADR-0024 rules 10–15)

`Assignment`:

| Field                      | Type                                         | Req.     | Class | Description                                                                                                                          |
| -------------------------- | -------------------------------------------- | -------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `assignmentId`             | uuid                                         | Yes      | Int   |                                                                                                                                      |
| `assignee`                 | `{ kind, id }`                               | Yes      | Int   | `kind`: `team` (id = `teamId`) or `participation` (id = `participationId`).                                                          |
| `state`                    | string                                       | Yes      | Int   | `waiting`, `offered`, `accepted`, `rejected`, `reported`, `ended`.                                                                   |
| `assignedAt`, `assignedBy` | time, string                                 | Yes      | Int   |                                                                                                                                      |
| `respondedAt`              | time                                         | Optional | Int   |                                                                                                                                      |
| `rejectReason`             | string (1–500)                               | Optional | Pers  |                                                                                                                                      |
| `outcome`                  | `{ code, reason?, coveredPct?, reportedAt }` | Optional | Pers  | `code`: `completed`, `partially-completed`, `not-completed` (FR-408). `coveredPct` per ADR-0024 rule 14. `reason` 1–1000 characters. |
| `endedAt`                  | time                                         | Optional | Int   |                                                                                                                                      |
| `endReason`                | string                                       | Optional | Int   | `cancelled`, `assignee-left`, `task-closed`, `task-suspended`, `search-ended`.                                                       |

- `POST /v1/tasks/{taskId}/assignments`: `{ assignee, expectedVersion }` → `200 Task`. New state `offered`, or `waiting` when the assignee holds an `accepted` assignment of another task (FR-403 AC 2). Errors: `422 assignment.assignee-casual` (FR-403 AC 1); `422 assignment.assignee-invalid` (unknown, other incident, terminal, `pending-approval`, or `awaiting-team`); `409 assignment.duplicate` (a non-ended assignment of this task for the same assignee); `422 task.not-active`; `409 concurrency.version-conflict` (FR-403 AC 3, FR-709).
- `POST /v1/assignments/{assignmentId}/cancel`: `{ expectedVersion }` (task version). `waiting`, `offered`, or `accepted` → `ended`, `endReason = cancelled`. Otherwise `422 assignment.not-active`.
- `POST /v1/assignments/{assignmentId}/response`: `{ accept, reason?, expectedVersion }` (task version). Only `offered` (`422 assignment.not-offered`). Accept → `accepted` (ADR-0024 rule 12 sets `taskId` on the working participations). Reject → `rejected` with `rejectReason` (FR-404 AC 2). Respondent: the participation itself, or the team's leader; a simulated respondent needs `simulation.manage` in an Exercise incident.
- `POST /v1/assignments/{assignmentId}/outcome`: `{ outcome, reason?, expectedVersion }` (task version). Only `accepted` (`422 assignment.not-accepted`). `reason` required for `partially-completed` and `not-completed` (`422 assignment.outcome-reason-required`, FR-408 AC 1). → `reported`; `taskId` cleared on the working participations.

Assignment resolution after each change (same transaction): when an `accepted` assignment ends or is reported, the assignee's oldest `waiting` assignment becomes `offered`; the task state and `queue` are derived again (ADR-0024 rules 11, 13); when every working participation of an `accepted` assignment has ended without an outcome, the assignment ends with `endReason = assignee-left` (FR-411).

Additional errors (v0.5): `404 team.not-found`, `task.not-found`, `assignment.not-found`, `team-invitation.not-found`; `422 incident.not-accepting-tasks`; the codes named in §1.14–§1.17.

---

## 2. Bus Events

### 2.1 Envelope, Stream, and Delivery

Envelope and delivery rules as in ICD-003 §1 (CloudEvents attribute model, `Nats-Msg-Id` = `id`, transactional outbox, at-least-once, consumers idempotent by `id`). `source` = `operations`. `incidentid` is always present. `streamseq` carries the operations live-stream sequence (§3).

| JetStream stream | Subjects           | Retention (initial)                                                                                                                       |
| ---------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `OPERATIONS`     | `sar.operations.>` | Limits-based; max age configurable, default 30 days, so a consumer can rebuild its read model of every open MVP incident from the stream. |

Subject pattern: `sar.operations.<event-name>.<incidentId>`.

**Self-contained events.** Each event carries the full current state of its aggregate, with `version`. A consumer keeps the event with the highest `version` per aggregate and ignores older ones; it never needs earlier events to interpret the latest one.

### 2.2 `sar.operations.incident-updated.v1`

Published on every change to an incident (creation; coverage-settings change since v0.2; edit, search area, primary reference point move, end search, close since v0.4). Consumers: `telemetry` (settings, closure), `coverage` (search area, coverage settings history, projection origin; ADR-0018), `realtime-gateway` (forwarded as ICD-002 `incident.updated.v1`; incident cache, ICD-002 §2.2 rule 3), `subject-vault` (mode, state, `closedAt`; ADR-0022 rule 4, v0.4).

| Field                     | Type                             | Req.     | Class | Description                                                                                                                                                                                               |
| ------------------------- | -------------------------------- | -------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `incident`                | `IncidentSummary`                | Yes      | Pers  | ICD-002 §5.5 (v0.6 adds optional `type` and `sensitivity`, always sent by v0.4+ producers).                                                                                                               |
| `openedAt`                | time                             | Yes      | Int   |                                                                                                                                                                                                           |
| `closedAt`                | time                             | Optional | Int   | Present once the incident is closed (FR-214). Produced since v0.4.                                                                                                                                        |
| `searchEndedAt`           | time                             | Optional | Int   | Present once the search was ended (FR-211). Added in v0.4.                                                                                                                                                |
| `outcome`                 | string                           | Optional | Int   | Incident outcome code (§1.8), present once closed. Added in v0.4.                                                                                                                                         |
| `settings`                | `IncidentTelemetrySettings`      | Yes      | Int   | See below.                                                                                                                                                                                                |
| `coverageSettingsHistory` | array of `CoverageSettingsEntry` | Optional | Int   | All coverage settings versions in ascending `effectiveFrom` order; the first entry has `effectiveFrom` = `openedAt`. Optional in the v1 schema (additive); always sent by v0.2+ producers. Added in v0.2. |

`IncidentTelemetrySettings` (per-incident, NFR-402; FR-504):

| Field                   | Type          | Req. | Description                                                                             |
| ----------------------- | ------------- | ---- | --------------------------------------------------------------------------------------- |
| `samplingIntervalSec`   | number > 0    | Yes  | FR-504.                                                                                 |
| `uploadIntervalSec`     | number > 0    | Yes  | FR-504.                                                                                 |
| `noCommsAfterSec`       | number > 0    | Yes  | T1 (FR-511). Default 3 × `uploadIntervalSec`; must be greater than `uploadIntervalSec`. |
| `lostContactAfterSec`   | number > 0    | Yes  | T2 (FR-511). Default 600. Must be greater than T1.                                      |
| `lowAccuracyThresholdM` | number > 0    | Yes  | FR-512. Default 20.                                                                     |
| `lowBatteryPct`         | number 0..100 | Yes  | FR-510. Default 20.                                                                     |
| `criticalBatteryPct`    | number 0..100 | Yes  | FR-510. Default 10.                                                                     |

`CoverageSettingsEntry`: `effectiveFrom` (time) plus every field of `CoverageSettingsInput` (§1.6), all required. The history is self-contained (§2.1): a consumer never needs earlier events to know which values applied at a given time.

The device-side values (`samplingIntervalSec`, `uploadIntervalSec`, thresholds) reach devices through the ICD-001 downlink `config`; this event is how `telemetry` learns them. Coverage thresholds are in `coverageSettingsHistory` (v0.2).

Gateway mapping: `incident.updated.v1.data` = `incident`. `settings`, `coverageSettingsHistory`, `openedAt`, `closedAt`, `searchEndedAt`, and `outcome` are not forwarded; the C2 reads them through `GET /v1/incidents/{incidentId}` (§1.8). `IncidentSummary.state` is `closed` once closed and `subStatus` is `demobilizing` after the end of search.

### 2.3 `sar.operations.participation-upserted.v1`

Published on every change to a participation. Consumers: `telemetry` (participation-to-incident mapping and collection windows, ICD-001 §2.3 rule 3, ICD-003 §4), `coverage` (windows that count as coverage, attribution; ADR-0018 rule 2), `realtime-gateway` (forwarded as ICD-002 `participant.upserted.v1`).

| Field               | Type                     | Req.     | Class | Description                                                                                                                                                                                                 |
| ------------------- | ------------------------ | -------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `participationId`   | uuid                     | Yes      | Int   |                                                                                                                                                                                                             |
| `userId`            | uuid                     | Optional | Int   | Owner of the participation. Absent for simulated participations. Used by `telemetry` to authorize uploads (ICD-001 §2.3 rule 1).                                                                            |
| `displayName`       | string                   | Yes      | Pers  |                                                                                                                                                                                                             |
| `state`             | string                   | Yes      | Int   | FR-307 codes (§1.5).                                                                                                                                                                                        |
| `stateChangedAt`    | time                     | Yes      | Int   | Server time of the latest state change.                                                                                                                                                                     |
| `trustLevel`        | string                   | Yes      | Int   |                                                                                                                                                                                                             |
| `teamId`, `taskId`  | uuid                     | Optional | Int   | Produced from v0.5 (ADR-0024 rules 2, 12).                                                                                                                                                                  |
| `qualifications`    | string[]                 | Optional | Int   | v0.5.                                                                                                                                                                                                       |
| `accountedFor`      | `{ by, at }`             | Optional | Int   | v0.5. The note stays in `operations` (log and API).                                                                                                                                                         |
| `isSimulated`       | boolean                  | Yes      | Int   |                                                                                                                                                                                                             |
| `collectionWindows` | array of `{ from, to? }` | Yes      | Int   | All periods, in ascending order, in which location collection was allowed (FR-515): Scanning in Sprint 2; safety tracking added later. An open window has no `to`. Empty when collection was never allowed. |
| `endedAt`           | time                     | Optional | Int   | Time of check-out, removal, or block (FR-516). Reports with `deviceTime` after it are rejected.                                                                                                             |
| `endReason`         | string                   | Optional | Int   | Why the participation ended: `checked-out`, `incident-closed` (open catalog; later `removed`, `blocked`). Added in v0.4. v0.5 adds `released`, `removed`, `rejected`.                                       |
| `createdBy`         | string                   | Optional | Int   | Actor identifier of the creator (§1.13, OQ-034). Added in v0.4.                                                                                                                                             |
| `version`           | int                      | Yes      | Int   | ADR-0015.                                                                                                                                                                                                   |

`telemetry` rule: a report is inside the collection window when `deviceTime` falls in some `[from, to)` of `collectionWindows` and is not after `endedAt`. This replaces the planned "collection window events" of ICD-003 §4.

Gateway mapping: `participant.upserted.v1.data` = `ParticipantSummary` (ICD-002 §5.4) built from `participationId`, `displayName`, `state`, `trustLevel`, `teamId`, `isSimulated`, `taskId`, `version`; v0.5 adds `qualifications`, `endReason`, and `isAccountedFor` (from `accountedFor`). `userId`, `stateChangedAt`, `collectionWindows`, and `endedAt` are not forwarded (NFR-702).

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

---

## 3. Operations Live-Stream Sequence

`operations` is the producer of the ICD-002 `operations` stream. It assigns the per-incident sequence (`streamseq`) to every event that maps to a C2 live message (§2.2–§2.6), in the same database transaction as the change. `logSeq` (§1.12) is a separate sequence, used only for log paging. The operations snapshot returns `asOfSeq` = the highest sequence committed before the snapshot was read, so snapshot and live messages are consistent (ICD-002 §1).

---

## 4. Planned (later revisions, DD-4b)

Field real-time hub `/hubs/field`; telemetry settings changes; Team Leader distribution of a team's task (FR-405) and Team Leader approval into the team (FR-305 AC 4); alerts and downlink queue events (`sar.operations.downlink-enqueued`, `sar.operations.alert-raised`; with the "search ended" broadcast of §1.11); user participation flows (join, approval, check-out by the user, removal, accountability marking); changing the primary reference point; exports.

## 5. Open Points

| #         | Point                                                                                                                                       | Resolution plan                                                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ICD4-OP-1 | `collectionWindows` grows with every Scanning/Paused toggle; size is bounded in practice but not by contract.                               | Measure in Sprint 2 simulator runs; if needed, add a compaction rule (additive) in a later revision.                                                                                                          |
| ICD4-OP-2 | Default search-area radius value.                                                                                                           | Deployment configuration; initial value set in `operations` configuration (documented in its README) until the field-statistics question (SRS OQ-S6) gives a basis. Exposed by `GET /v1/catalogs` since v0.4. |
| ICD4-OP-3 | `collectionWindows` has no kind. Until safety tracking exists every window is a Scanning window, which `coverage` counts (ADR-0018 rule 2). | Add an optional `kind` (`scanning`, `safety`) to the window object (additive) in the revision that introduces safety tracking (FR-515); absent means `scanning`.                                              |
| ICD4-OP-4 | Correcting a mistaken subject resolution (§1.10).                                                                                           | v0.4 allows only a log correction; an "unresolve" command is added if the review asks for it.                                                                                                                 |

## 6. Log Entry Types (v0.4)

Open catalog (ADR-0021 rule 10). `data` fields per type; `changes` is `[{ field, old?, new? }]`.

| Type                                             | Refs                                       | `data`                                                        | SRS                 |
| ------------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------- | ------------------- |
| `incident-opened`                                | incident, reference-point (primary)        | `{ name, mode, type, sensitivity, radiusM }`                  | FR-201 AC 4         |
| `incident-details-changed`                       | incident                                   | `{ changes }` (name, type, sensitivity)                       | FR-204 AC 2         |
| `search-area-changed`                            | incident                                   | `{ changes }` (radiusM, center)                               | FR-206 AC 2, FR-207 |
| `coverage-settings-changed`                      | incident                                   | `{ changes }`                                                 | FR-612              |
| `search-ended`                                   | incident                                   | `{}`                                                          | FR-211 AC 5         |
| `incident-closed`                                | incident                                   | `{ outcome, outcomeText? }`                                   | FR-213 AC 3         |
| `incident-close-overridden`                      | incident, participation (each unaccounted) | `{ reason, unaccounted: [{ participationId, displayName }] }` | FR-213 AC 3         |
| `reference-point-added`                          | reference-point                            | `{ type, location, isPrimary }`                               | FR-206 AC 4         |
| `reference-point-changed`                        | reference-point                            | `{ changes }`                                                 | FR-206 AC 4         |
| `reference-point-moved`                          | reference-point                            | `{ changes }` (location)                                      | FR-206 AC 4         |
| `subject-added`                                  | subject                                    | `{ displayLabel }`                                            | FR-902              |
| `subject-changed`                                | subject                                    | `{ changes }` (non-sensitive fields only)                     | FR-209 AC 2         |
| `subject-photo-changed`, `subject-photo-removed` | subject                                    | `{}`                                                          | FR-902              |
| `subject-sensitive-fields-changed`               | subject                                    | `{ changedFields, occurredAt }`, names only                   | FR-209 AC 2         |
| `subject-resolved`                               | subject                                    | `{ outcome, outcomeText? }`                                   | FR-210 AC 4         |
| `participation-created`                          | participation                              | `{ displayName, isSimulated }`                                | FR-902              |
| `participation-state-changed`                    | participation                              | `{ changes }` (state)                                         | FR-902              |
| `manual-entry`                                   | optional one                               | `{}` (`text`, `location` in the entry)                        | FR-903              |
| `correction`                                     | the corrected entry's refs                 | `{}` (`text`, `correctsEntryId` in the entry)                 | FR-904 AC 2         |

v0.5 adds:

| Type                                               | Refs                                                | `data`                                                                               | SRS                 |
| -------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------- |
| `participation-approved`, `participation-released` | participation                                       | `{}`                                                                                 | FR-305, FR-318 AC 2 |
| `participation-rejected`, `participation-removed`  | participation                                       | `{}` (`text` = reason when given)                                                    | FR-305 AC 5, FR-319 |
| `participation-accounted-for`                      | participation                                       | `{}` (`text` = note)                                                                 | FR-212 AC 2         |
| `participation-team-changed`                       | participation, team (old and new)                   | `{ changes }` (teamId)                                                               | FR-313              |
| `team-created`                                     | team                                                | `{ name }`                                                                           | FR-309              |
| `team-changed`                                     | team                                                | `{ changes }` (name, supervisionMode)                                                | FR-314 AC 3         |
| `team-leader-appointed`                            | team, participation (new, and former when replaced) | `{ replaced }`                                                                       | FR-309, FR-314 AC 3 |
| `team-leader-missing`                              | team, participation (former leader)                 | `{ cause }` (`checked-out`, `released`, `removed`, `moved`)                          | FR-314              |
| `team-invitation-sent`, `team-invitation-answered` | team, participation                                 | `{ invitationId }`, `{ invitationId, accepted }`                                     | FR-310              |
| `task-created`                                     | task                                                | `{ name, type, sweepWidthM, extendsBeyondSearchArea }`                               | FR-401              |
| `task-changed`                                     | task                                                | `{ changes }` (name, sweepWidthM, instructions, geometry as `geometryChanged: true`) | FR-410 AC 3         |
| `task-assigned`, `assignment-cancelled`            | task, team or participation                         | `{ assignmentId, state }`                                                            | FR-403, FR-410      |
| `assignment-answered`                              | task, team or participation                         | `{ assignmentId, accepted }` (`text` = reason)                                       | FR-404              |
| `assignment-outcome-reported`                      | task, team or participation                         | `{ assignmentId, outcome, coveredPct? }` (`text` = reason)                           | FR-408              |
| `assignment-assignee-left`                         | task, team or participation                         | `{ assignmentId }`                                                                   | FR-411              |
| `task-closed`, `task-suspended`                    | task                                                | `{ cause }` (`c2`, `search-ended`) (`text` = suspend reason)                         | FR-412, FR-211 AC 1 |

Later sprints add their types (alerts, broadcasts, disconnects, exports, FR-902).
