# Architecture Decision Records

Format: Context, Options, Decision, Consequences, Status. One file per decision: `NNNN-title.md`. Numbers are never reused. A changed decision gets a new ADR that supersedes the old one. New ADRs start from [template.md](template.md) (or the `/new-adr` skill).

## Accepted

| ADR                                                                | Title                                                                                       | Status                                       | Date       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------- |
| [0001](0001-backend-runtime-dotnet-10.md)                          | Backend runtime: .NET 10 LTS                                                                | Accepted                                     | 2026-11-25 |
| [0002](0002-service-decomposition.md)                              | Service decomposition: few services, modular inside                                         | Accepted                                     | 2026-11-25 |
| [0003](0003-inter-service-messaging-nats-jetstream.md)             | Inter-service messaging: NATS JetStream                                                     | Accepted                                     | 2026-11-25 |
| [0004](0004-api-style-and-contract-format.md)                      | API style and contract format: REST/JSON + OpenAPI, AsyncAPI                                | Accepted                                     | 2026-11-25 |
| [0005](0005-real-time-communication.md)                            | Real-time communication: HTTPS uplink, SignalR push, durable per-recipient delivery         | Accepted                                     | 2026-11-25 |
| [0006](0006-database-and-geospatial-storage.md)                    | Database and geospatial storage: PostgreSQL + PostGIS, NetTopologySuite                     | Accepted                                     | 2026-11-25 |
| [0007](0007-identity-and-authentication.md)                        | Identity and authentication: self-hosted Keycloak, domain-owned authorization               | Accepted                                     | 2026-11-25 |
| [0008](0008-c2-frontend-framework.md)                              | C2 frontend framework: React + TypeScript                                                   | Accepted                                     | 2026-11-25 |
| [0009](0009-3d-map-engine.md)                                      | 3D map engine: MapLibre GL JS + deck.gl                                                     | Accepted                                     | 2026-11-25 |
| [0010](0010-mobile-framework.md)                                   | Mobile framework: React Native with Expo (development builds)                               | Accepted (amended same day: spike fallback)  | 2026-11-25 |
| [0011](0011-location-source-abstraction-and-simulator.md)          | Location source abstraction and simulator design                                            | Accepted                                     | 2026-11-25 |
| [0012](0012-repository-ci-and-local-development.md)                | Repository structure, CI, and local development                                             | Accepted                                     | 2026-11-25 |
| [0013](0013-capability-based-authorization.md)                     | Capability-based authorization (records ConOps/SRS decision)                                | Accepted                                     | 2026-11-25 |
| [0014](0014-two-telemetry-message-classes.md)                      | Two telemetry message classes (records ConOps/SRS decision)                                 | Accepted                                     | 2026-11-25 |
| [0015](0015-optimistic-concurrency-for-c2-operations.md)           | Optimistic concurrency for C2 operations (records ConOps/SRS decision)                      | Accepted                                     | 2026-11-25 |
| [0016](0016-core-domain-data-model.md)                             | Core domain data model (records ConOps/SRS decision)                                        | Accepted                                     | 2026-11-25 |
| [0017](0017-language-neutral-backend-and-frontend-localization.md) | Language-neutral backend; frontend localization (records ConOps/SRS decision)               | Accepted                                     | 2026-11-25 |
| [0018](0018-coverage-computation-and-transport.md)                 | Coverage computation and transport (resolves DD-3)                                          | Accepted (rules 4 and 6 amended by ADR-0020) | 2026-11-26 |
| [0019](0019-user-provisioning-and-security-event-log.md)           | User provisioning and security event log                                                    | Accepted                                     | 2026-11-26 |
| [0020](0020-coverage-discs-and-window-bridging.md)                 | Coverage discs for isolated points and segments across collection windows (amends ADR-0018) | Accepted                                     | 2026-11-26 |
| [0021](0021-incident-event-log.md)                                 | Incident event log                                                                          | Accepted                                     | 2026-11-27 |
| [0022](0022-subject-data-split-and-photo-storage.md)               | Subject data split and photo storage                                                        | Accepted                                     | 2026-11-27 |
| [0023](0023-runtime-database-roles.md)                             | Runtime database roles (resolves OQ-032)                                                    | Accepted                                     | 2026-11-27 |
| [0024](0024-teams-and-tasking-model.md)                            | Teams and tasking model                                                                     | Proposed (architect on PO delegation)        | 2026-11-28 |

## Deferred Decisions

Tracked in `docs/architecture.md` §14 (DD-1 to DD-16; DD-3 resolved by ADR-0018). Each becomes an ADR (or a recorded choice) when its sprint starts. Main items: map tile and terrain sources (DD-1), C2 supporting libraries (DD-2), operations events and field hub (DD-4), mobile map engine (DD-5), mobile background-location implementation (DD-6), iOS build path if the spike fails (DD-7), FR-118 recovery channel (DD-8), production hosting, observability and secrets (DD-9, DD-10), Kubernetes (DD-11), source gateway (DD-12), offline local C2 (DD-13), backup (DD-14), end-to-end test tooling (DD-15), retention and pseudonymization (DD-16).
