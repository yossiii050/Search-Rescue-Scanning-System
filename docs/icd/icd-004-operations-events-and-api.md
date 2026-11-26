# ICD-004: Operations Bus Events and Minimal API

| Field | Value |
|---|---|
| Version | Draft v0.3 (Sprint 4 subset) |
| Date | 2026-11-26 |
| Provider | `operations` |
| Consumers | Bus events: `telemetry`, `coverage`, `realtime-gateway`. API: `simulator`, demo tooling, later the C2 and the mobile app (through the edge gateway) |
| Spec | `contracts/openapi/operations.v1.yaml` (API, extends the existing snapshot spec); `contracts/asyncapi/bus-operations.v1.yaml` (events, new); shared schemas in `contracts/schemas/` |
| Related | ADR-0002, ADR-0003, ADR-0004, ADR-0011, ADR-0013, ADR-0015, ADR-0016; ICD-001 §2.3, ICD-002 §4, §5.4, §5.5, ICD-003 §1, §4; ADR-0018; FR-201, FR-202, FR-207, FR-307, FR-308, FR-513, FR-515, FR-516, FR-601, FR-612; NFR-104, NFR-402, NFR-803; architecture DD-4 |

This ICD resolves **DD-4a**: the `sar.operations.*` events that `telemetry` and `realtime-gateway` need in Sprint 2, and the minimal `operations` API needed to run an Exercise incident with simulated searchers. **DD-4b** (field real-time hub `/hubs/field`, alerts, teams, tasks, incident closure) is deferred to later revisions.

### Change Log

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-11-25 | Sprint 2 subset (DD-4a). |
| 0.2 | 2026-11-26 | Sprint 3 planning (additive): per-incident coverage settings with history (§2.2, NFR-402, FR-612), optional initial values when opening an incident (§1.2), new endpoint to change them (§1.6), `coverage` added as a consumer. |
| 0.3 | 2026-11-26 | Sprint 4 planning (no wire change): actor identifiers for `changedBy` (§1.7, ICD-005 §1.8; resolves the open item of OQ-017); bearer authentication with Keycloak tokens on every endpoint; `401`/`403` reason codes shared with ICD-005 §1.9. |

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
| `POST` | `/v1/participations/{participationId}/state` | `simulation.manage` (scope `E`) for simulated participations; `scan.operate` on an owned participation (planned, mobile sprint) | Change the participation state (FR-307 subset). |

No synchronous calls between services are introduced by this ICD (ADR-0002 rule 2).

### 1.2 `POST /v1/incidents`

Request `OpenIncidentRequest`:

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `name` | string (1–200) | Yes | Pers | Incident name. |
| `primaryReferencePoint` | `{ lat, lon }` | Yes | Pers | Location of the primary reference point (type, time, and source are completed later, FR-201 AC 3). |
| `mode` | string | Optional | Int | `exercise` or `real`. When absent, the deployment's default mode is used. |
| `coverageSettings` | `CoverageSettingsInput` | Optional | Int | Initial coverage settings (§1.6). Absent fields take the deployment defaults. Added in v0.2. |

Processing:
1. The incident is created in state `open`, with a new `incidentId`, `openedAt`, mode, and the default search area: a circle centered on the primary reference point with the configured default radius (FR-201 AC 1, FR-207 AC 1).
2. Incident settings are initialized from the deployment defaults (NFR-402), see §2.2; coverage settings from `coverageSettings` where given. Values outside the allowed limits are rejected (`422 settings.out-of-range`).
3. The incident and its `incident-updated` event are committed in one transaction (outbox, ADR-0003). The operations-stream sequence is assigned in the same transaction (§3).
4. Recording the opening in the event log (FR-201 AC 4) is deferred until the Event Log module exists (Sprint 5).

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

Processing: the participation is created in state `joined`, trust level `trained`, `isSimulated = true` (FR-513 AC 3, AC 5; A-SRS-25), version 1.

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

Allowed transitions (FR-307 AC 1 subset): `joined` ↔ `scanning`; `scanning` ↔ `paused`; any non-terminal state → `checked-out`. `checked-out` is terminal.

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

## 2. Bus Events

### 2.1 Envelope, Stream, and Delivery

Envelope and delivery rules as in ICD-003 §1 (CloudEvents attribute model, `Nats-Msg-Id` = `id`, transactional outbox, at-least-once, consumers idempotent by `id`). `source` = `operations`. `incidentid` is always present. `streamseq` carries the operations live-stream sequence (§3).

| JetStream stream | Subjects | Retention (initial) |
|---|---|---|
| `OPERATIONS` | `sar.operations.>` | Limits-based; max age configurable, default 30 days, so a consumer can rebuild its read model of every open MVP incident from the stream. |

Subject pattern: `sar.operations.<event-name>.<incidentId>`.

**Self-contained events.** Each event carries the full current state of its aggregate, with `version`. A consumer keeps the event with the highest `version` per aggregate and ignores older ones; it never needs earlier events to interpret the latest one.

### 2.2 `sar.operations.incident-updated.v1`

Published on every change to an incident (creation; coverage-settings change since v0.2). Consumers: `telemetry` (settings, closure), `coverage` (search area, coverage settings history, projection origin; ADR-0018), `realtime-gateway` (forwarded as ICD-002 `incident.updated.v1`).

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `incident` | `IncidentSummary` | Yes | Pers | ICD-002 §5.5, unchanged. |
| `openedAt` | time | Yes | Int | |
| `closedAt` | time | Optional | Int | Present once the incident is closed (FR-214; not produced in Sprint 2). |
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

Gateway mapping: `incident.updated.v1.data` = `incident`. `settings`, `coverageSettingsHistory`, `openedAt`, and `closedAt` are not forwarded.

### 2.3 `sar.operations.participation-upserted.v1`

Published on every change to a participation. Consumers: `telemetry` (participation-to-incident mapping and collection windows, ICD-001 §2.3 rule 3, ICD-003 §4), `coverage` (windows that count as coverage, attribution; ADR-0018 rule 2), `realtime-gateway` (forwarded as ICD-002 `participant.upserted.v1`).

| Field | Type | Req. | Class | Description |
|---|---|---|---|---|
| `participationId` | uuid | Yes | Int | |
| `userId` | uuid | Optional | Int | Owner of the participation. Absent for simulated participations. Used by `telemetry` to authorize uploads (ICD-001 §2.3 rule 1). |
| `displayName` | string | Yes | Pers | |
| `state` | string | Yes | Int | FR-307 codes (§1.5). |
| `stateChangedAt` | time | Yes | Int | Server time of the latest state change. |
| `trustLevel` | string | Yes | Int | |
| `teamId`, `taskId` | uuid | Optional | Int | Not produced in Sprint 2. |
| `isSimulated` | boolean | Yes | Int | |
| `collectionWindows` | array of `{ from, to? }` | Yes | Int | All periods, in ascending order, in which location collection was allowed (FR-515): Scanning in Sprint 2; safety tracking added later. An open window has no `to`. Empty when collection was never allowed. |
| `endedAt` | time | Optional | Int | Time of check-out, removal, or block (FR-516). Reports with `deviceTime` after it are rejected. |
| `version` | int | Yes | Int | ADR-0015. |

`telemetry` rule: a report is inside the collection window when `deviceTime` falls in some `[from, to)` of `collectionWindows` and is not after `endedAt`. This replaces the planned "collection window events" of ICD-003 §4.

Gateway mapping: `participant.upserted.v1.data` = `ParticipantSummary` (ICD-002 §5.4) built from `participationId`, `displayName`, `state`, `trustLevel`, `teamId`, `isSimulated`, `taskId`, `version`. `userId`, `stateChangedAt`, `collectionWindows`, and `endedAt` are not forwarded (NFR-702).

---

## 3. Operations Live-Stream Sequence

`operations` is the producer of the ICD-002 `operations` stream. It assigns the per-incident sequence (`streamseq`) to every event that maps to a C2 live message (§2.2, §2.3), in the same database transaction as the change. The operations snapshot returns `asOfSeq` = the highest sequence committed before the snapshot was read, so snapshot and live messages are consistent (ICD-002 §1).

---

## 4. Planned (later revisions, DD-4b)
Field real-time hub `/hubs/field`; incident edit and close commands (other than coverage settings); telemetry settings changes; reference points; subjects (non-sensitive); teams and appointments; tasks and assignments; alerts and downlink queue events (`sar.operations.downlink-enqueued`, `sar.operations.alert-raised`); user participation flows (join, approval, check-out by the user); event-log entries.

## 5. Open Points

| # | Point | Resolution plan |
|---|---|---|
| ICD4-OP-1 | `collectionWindows` grows with every Scanning/Paused toggle; size is bounded in practice but not by contract. | Measure in Sprint 2 simulator runs; if needed, add a compaction rule (additive) in a later revision. |
| ICD4-OP-2 | Default search-area radius value. | Deployment configuration; initial value set in `operations` configuration (documented in its README) until the field-statistics question (SRS OQ-S6) gives a basis. |
| ICD4-OP-3 | `collectionWindows` has no kind. Until safety tracking exists every window is a Scanning window, which `coverage` counts (ADR-0018 rule 2). | Add an optional `kind` (`scanning`, `safety`) to the window object (additive) in the revision that introduces safety tracking (FR-515); absent means `scanning`. |
