# Interface Control Documents (ICD)
 
Each ICD describes one interface in prose. The machine-readable specifications in `contracts/` (OpenAPI 3.1, AsyncAPI 3, JSON Schema) are the source of truth and are generated or written from these documents before implementation (ADR-0004, NFR-1102).
 
## Index
 
| ICD | Interface | Provider → Consumer | Spec (planned) | Status |
|---|---|---|---|---|
| [ICD-001](icd-001-location-telemetry.md) | Location telemetry: routine batches, priority events, downlink | Location sources (mobile, simulator, future) → `telemetry` | `contracts/openapi/telemetry.v1.yaml` | Draft v0.1 |
| [ICD-002](icd-002-c2-realtime.md) | C2 real-time feed: snapshots and live messages | `realtime-gateway` (+ snapshot endpoints) → C2 web | `contracts/asyncapi/c2-realtime.v1.yaml` | Draft v0.1 |
| [ICD-003](icd-003-telemetry-and-coverage-events.md) | Bus events: telemetry and coverage | `telemetry`, `coverage` → `coverage`, `realtime-gateway`, `operations` | `contracts/asyncapi/bus-telemetry.v1.yaml` | Draft v0.1 |
 
Planned: field real-time and field incident APIs (mobile ↔ `operations`), `operations` C2 command API, identity API, operations bus events, simulator control API.
 
## Common Conventions
 
| Topic | Rule |
|---|---|
| Transport | HTTPS only (NFR-601), through the edge gateway. |
| Encoding | JSON (UTF-8). Request bodies to field upload endpoints may be gzip-compressed (`Content-Encoding: gzip`). |
| Property names | `camelCase`. |
| Identifiers | UUID strings unless stated otherwise. |
| Time | RFC 3339 UTC with milliseconds, for example `2026-11-25T08:15:30.125Z` (NFR-1003). |
| Coordinates | WGS 84 decimal degrees. Geometry as GeoJSON (RFC 7946), `[longitude, latitude]` order. Point fields outside GeoJSON use explicit `lat` and `lon`. |
| Units | Meters, seconds, meters per second, degrees, percent (0–100). |
| Catalog values | Lower-case kebab-case string codes from open catalogs (NFR-1103); unknown values are rejected at runtime, not by schema enums. |
| Versioning | Major version in path (`/v1/`) and in event types (`.v1`). Within a version only additive, optional changes (ADR-0004). |
| Errors | RFC 9457 Problem Details with `type`, `status`, and a machine-readable `reasonCode`; never display text (NFR-1002). |
| Authentication | `Authorization: Bearer <access token>` (ADR-0007). Before the identity sprint, a development-only scheme is used in local environments. |
| Data classification | Every field is classified (NFR-701): **Pub** = Public, **Int** = Internal, **Pers** = Personal, **Sens** = Sensitive. In specs: `x-classification`. |
 
## Terms
 
| Term | Meaning in the contracts |
|---|---|
| `participationId` | One user's (or one simulated searcher's) participation in one incident. All telemetry and live data are keyed by participation. The C2 maps it to a person through `operations` data. |
| `sourceId` | Stable identifier of one location source: one app installation, one simulated source, or one hardware device. |
| `seq` | Per-`sourceId` sequence number, starting at 0, incremented by 1 for every sample, never reused, persisted across app restarts. |
 
