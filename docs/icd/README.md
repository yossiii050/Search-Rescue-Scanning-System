# Interface Control Documents (ICD)
 
Each ICD describes one interface in prose. The machine-readable specifications in `contracts/` (OpenAPI 3.1, AsyncAPI 3, JSON Schema) are the source of truth and are generated or written from these documents before implementation (ADR-0004, NFR-1102).
 
## Index
 
| ICD | Interface | Provider → Consumer | Spec | Status |
|---|---|---|---|---|
| [ICD-001](icd-001-location-telemetry.md) | Location telemetry: routine batches, priority events, downlink | Location sources (mobile, simulator, future) → `telemetry`; `/hubs/field` push from `realtime-gateway` (v0.3) | `contracts/openapi/telemetry.v1.yaml`, `contracts/asyncapi/field-realtime.v1.yaml` (v0.3) | Draft v0.5 |
| [ICD-002](icd-002-c2-realtime.md) | C2 real-time feed: snapshots and live messages | `realtime-gateway` (+ snapshot endpoints) → C2 web | `contracts/asyncapi/c2-realtime.v1.yaml`; snapshots: `contracts/openapi/telemetry.v1.yaml`, `contracts/openapi/coverage.v1.yaml`, `contracts/openapi/operations.v1.yaml` | Draft v0.8 |
| [ICD-003](icd-003-telemetry-and-coverage-events.md) | Bus events: telemetry and coverage | `telemetry`, `coverage` → `coverage`, `realtime-gateway`, `operations` | `contracts/asyncapi/bus-telemetry.v1.yaml` | Draft v0.2 |
| [ICD-004](icd-004-operations-events-and-api.md) | Operations bus events and API (Sprint 7 subset: incidents, reference points, subjects, lifecycle, event log, participation management, teams, tasks, alerts, broadcasts, downlink) | `operations` → `telemetry`, `coverage`, `realtime-gateway`, `subject-vault` (events); C2 web, `realtime-gateway`, simulator, demo tooling (API) | `contracts/openapi/operations.v1.yaml`, `contracts/asyncapi/bus-operations.v1.yaml` | Draft v0.8 |
| [ICD-005](icd-005-identity-api-and-events.md) | Identity API and events | `identity` → C2 web, demo tooling (API); every capability-checking service (events) | `contracts/openapi/identity.v1.yaml`, `contracts/asyncapi/bus-identity.v1.yaml` | Draft v0.2 |
| [ICD-006](icd-006-subject-vault.md) | Subject vault API and events (sensitive subject fields) | `subject-vault` → C2 web (API); `operations` (events) | `contracts/openapi/subject-vault.v1.yaml`, `contracts/asyncapi/bus-subject-vault.v1.yaml` | Draft v0.1 |
 
Sprint 3 (v0.2/v0.3 revisions): coverage settings (ICD-004), coverage stream, gaps and raw tracks (ICD-002, ICD-003), two new telemetry error codes (ICD-001); see ADR-0018.

Sprint 4 (ICD-005 v0.1, ICD-002 v0.5, ICD-004 v0.3): identity API and events, hub authentication and revocation, actor identifiers; see ADR-0019.

Sprint 5 (ICD-004 v0.4, ICD-002 v0.6, ICD-005 v0.2, ICD-006 v0.1): incident management, reference points, subjects and photo, event log, sensitive subject data, gateway incident lookup, shared authorization codes; see ADR-0021, ADR-0022, ADR-0023.

Sprint 6 (ICD-004 v0.5, ICD-002 v0.7): participation management, teams, tasks and assignments, per-task coverage statistics; see ADR-0024.

Sprint 7 (ICD-004 v0.6, ICD-002 v0.8, ICD-001 v0.3): alerts, critical broadcasts, downlink queues and field notifications, field hub, cross-incident alert summary; see ADR-0025 (closes DD-4b).

Sprint 8 (ICD-004 v0.7, ICD-001 v0.4): user participation for field clients, check-out confirmation, downlink `config` in every response (OQ-155); see ADR-0026 for the field client.

Sprint 9 (ICD-004 v0.8, ICD-001 v0.5, S9-04): clarifications from the Sprint 8 implementation, no wire or schema change (join clock tolerance, qualification codes, cancel join, alert copies, push as wake-up, clock skew).

Planned: field real-time and field incident APIs (mobile ↔ `operations`), remaining `operations` field-user flows (join, check-out by the user; mobile sprint), simulator control API (internal to the demo tooling in Sprint 2; documented in the simulator README until an external client needs it).
 
## Common Conventions
 
| Topic | Rule |
|---|---|
| Transport | HTTPS only (NFR-601), through the edge gateway. |
| Encoding | JSON (UTF-8). Request bodies to field upload endpoints may be gzip-compressed (`Content-Encoding: gzip`). |
| Property names | `camelCase`. |
| Identifiers | UUID strings unless stated otherwise. |
| Time | Lenient on input, strict on output (NFR-1003). Client-to-server request fields accept any RFC 3339 date-time (any fractional precision, any offset); the server normalizes to UTC and truncates to milliseconds. Everything the server emits (responses, live messages, events, fixtures) is UTC with exactly three fractional digits and `Z`, for example `2026-11-25T08:15:30.125Z`. In specs: `TimeInput` and `Time`. |
| Coordinates | WGS 84 decimal degrees. Geometry as GeoJSON (RFC 7946), `[longitude, latitude]` order. Point fields outside GeoJSON use explicit `lat` and `lon`. |
| Units | Meters, seconds, meters per second, degrees, percent (0–100). |
| Catalog values | Lower-case kebab-case string codes from open catalogs (NFR-1103); unknown values are rejected at runtime, not by schema enums. |
| Versioning | Major version in path (`/v1/`) and in event types (`.v1`). Within a version only additive, optional changes (ADR-0004). |
| Errors | RFC 9457 Problem Details with `type`, `status`, and a machine-readable `reasonCode`; never display text (NFR-1002). |
| Authentication | `Authorization: Bearer <access token>` from Keycloak realm `sar` (ADR-0007); SignalR hubs take the token as `access_token` (ICD-002 §2.2). The development-only scheme remains only in the `Development` environment and in tests. Shared failure codes: `401 auth.unauthenticated`, `403 auth.capability-missing`, `403 auth.user-blocked` (ICD-005 §1.9). |
| Data classification | Every field is classified (NFR-701): Public, Internal, Personal, Sensitive. In specs, `x-classification` uses the full words (ADR-0004 rule 4 is authoritative). The shorthand **Pub**, **Int**, **Pers**, **Sens** is used only in the tables of ICD prose. See Classification rules below. |
 
## Classification Rules

Applied across all contracts and checked by `tools/contract-checks` in CI.

1. **Identifiers** (UUIDs, `sourceId`, `itemId`, `batchId`, `eventId`, `messageId`, sequence numbers) are Internal.
2. **High-water mark.** An object or array property is classified at the highest class of any property it contains, recursively. A record with coordinates is therefore Personal, and snapshot and fixture containers are Personal. The check follows `$ref` (by path or `$id`; an unresolved `$ref` is an error) and every applicator keyword (`properties`, `items`, `allOf`, `oneOf`, `anyOf`, `additionalProperties`, `patternProperties`, `if`/`then`/`else`, ...), and counts the class declared on each nested subschema.
3. **Time fields are Internal everywhere.** A containing record is Personal when it also holds coordinates.
4. **Incident data.** `IncidentSummary.name`, `primaryReferencePoint`, and `searchArea` are Personal, because incident names often contain the subject's name and the location is linked to the subject (for example near the subject's home). The other `IncidentSummary` fields are Internal. Reference point locations and sources are Personal.
5. **Type-specific payloads** have one schema per type (`oneOf` discriminated by `type`), so each type carries its own class. Priority events: `sos` and `critical-finding` text Personal, `subject-found` text Sensitive. Downlink: payloads are Internal by default; the free text of a `critical-broadcast` is Personal.
6. **Subject data (v0.4/ICD-006).** Non-sensitive subject fields, the photo, log `data`, `text`, and `location` are Personal. Sensitive background and contacts are Sensitive and appear only in `subject-vault` schemas; a contract check fails if a Sensitive property appears in `Subject`, `ReferencePoint`, `LogEntry`, the operations snapshot, or `sensitive-fields-changed`.

## Terms
 
| Term | Meaning in the contracts |
|---|---|
| `participationId` | One user's (or one simulated searcher's) participation in one incident. All telemetry and live data are keyed by participation. The C2 maps it to a person through `operations` data. |
| `sourceId` | Stable identifier of one location source: one app installation, one simulated source, or one hardware device. |
| `seq` | Per-`sourceId` sequence number, starting at 0, incremented by 1 for every sample, never reused, persisted across app restarts. |
 
