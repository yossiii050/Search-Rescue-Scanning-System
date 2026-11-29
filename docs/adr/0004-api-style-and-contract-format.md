# ADR-0004: API Style and Contract Format: REST/JSON + OpenAPI, AsyncAPI for Events

| Field   | Value                                                                            |
| ------- | -------------------------------------------------------------------------------- |
| Status  | **Accepted**                                                                     |
| Date    | 2026-11-25                                                                       |
| Decider | Yossi (Product Owner)                                                            |
| Related | ADR-0002, ADR-0003; FR-402, FR-501, FR-502; NFR-305, NFR-701, NFR-1102, NFR-1103 |

## Context

- Contract-first is mandatory: every interface is defined in `docs/icd/` before implementation, evolves backward-compatibly, and is verified by CI contract tests (NFR-1102).
- Every field must carry a data classification (NFR-701).
- Clients: the C2 web app, the mobile app (framework not yet chosen), the .NET simulator, and, for interim iPhone demos, a browser client.
- Field uploads must work from background mode on Android and iOS, and over degraded links of 50 kbps with 1 s latency (NFR-305).
- Task geometry and catalogs must be open-ended (FR-402, NFR-1103).

## Options

| Option                                                             | Pros                                                                                                                                                                                                                    | Cons                                                                                                                    |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| A. REST/JSON + OpenAPI; AsyncAPI for events and real-time messages | Supported by every client framework and the browser; readable and easy to debug, also for AI agents; compatible with background HTTP upload on iOS and Android; code generation for C#, TypeScript, Dart, Kotlin, Swift | JSON is larger than binary. Estimate: ~200 bytes per report; a 10-report batch is ~1 KB after gzip, well within NFR-305 |
| B. gRPC/Protobuf everywhere                                        | Strong typing; compact payloads; built-in evolution rules                                                                                                                                                               | Browser needs gRPC-Web; streaming does not fit iOS background upload; harder to debug                                   |
| C. Hybrid: Protobuf for telemetry, REST/JSON elsewhere             | Efficiency where volume is                                                                                                                                                                                              | Two schema languages; complexity without proven need                                                                    |

## Decision

**Option A.**

1. **Spec-first.** Machine-readable specifications in `contracts/` are the source of truth; code is generated from them. `docs/icd/` documents each interface in prose and references the specs.
   - HTTP APIs: **OpenAPI 3.1**.
   - Events on the bus (ADR-0003) and real-time messages (ADR-0005): **AsyncAPI 3**.
   - Both reference shared **JSON Schema** definitions.
2. **Event envelope** follows the CloudEvents attribute model: `id`, `type`, `source`, `time`, `specversion`, `dataschema`, plus the extension attribute `incidentid` where applicable. This completes the envelope rule of ADR-0003.
3. **Versioning.** Major version in the URL path (`/v1/`) and in event `type` (`sar.telemetry.reports-accepted.v1`). Within a version, only additive, optional changes are allowed. A breaking change requires a new version and an ADR (NFR-1102).
4. **Data classification.** Every schema property carries `x-classification`: `Public`, `Internal`, `Personal`, or `Sensitive` (NFR-701). A CI check fails if any property lacks it.
5. **Geometry** uses GeoJSON (RFC 7946), WGS 84 longitude/latitude. Geometry fields accept any GeoJSON geometry type, so line and point tasks need no contract change (FR-402).
6. **Open catalogs** are string codes, not closed enums, in contracts (NFR-1103). Validation against the active catalog happens at runtime.
7. **Language neutrality.** Responses carry codes and data only, never display text (NFR-1002). Errors use RFC 9457 Problem Details with a machine-readable reason code.
8. **Field APIs are browser-callable**: bearer-token authentication and a CORS policy for configured origins, so that a browser client can be used for interim iPhone demos.
9. **Compression.** Field upload endpoints accept gzip-compressed request bodies.
10. **CI:** code generation from specs, contract tests per service, and a breaking-change check comparing each spec with the previous released version.

## Consequences

- A `contracts/` folder with OpenAPI and AsyncAPI specifications exists from Sprint 0.
- Code generators are selected per client in the repo/CI ADR and the client ADRs.
- A binary content type (for example Protobuf) can be added later for telemetry through content negotiation, without changing the logical contract.
- Every new endpoint or event starts with a contract change and its ICD entry.
