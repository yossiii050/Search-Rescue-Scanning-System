# Software Architecture

| Field         | Value                                                                                                                                                                             |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Document      | architecture.md                                                                                                                                                                   |
| Version       | 0.9.6 (draft for Product Owner review)                                                                                                                                            |
| Status        | Draft. ADRs 0001–0023 accepted (0001–0017 on 2026-11-25, 0018–0020 on 2026-11-26, 0021–0023 on 2026-11-27); ADR-0024 proposed (2026-11-28, architect on Product Owner delegation) |
| Date          | 2026-11-28                                                                                                                                                                        |
| Product Owner | Yossi                                                                                                                                                                             |
| Related       | `docs/vision.md` (v1.2), `docs/conops.md` (v1.2), `docs/srs.md` (v1.1), `docs/adr/`, `docs/icd/`                                                                                  |

### Change Log

| Version | Date       | Change                                                                                                                                                                                                                                                                                                                                                                                          |
| ------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.9     | 2026-11-25 | First complete draft.                                                                                                                                                                                                                                                                                                                                                                           |
| 0.9.1   | 2026-11-25 | Reference C2 workstation specification recorded (§1.4). Reference Android model kept open by Product Owner decision. Related-document versions updated. DD-8 linked to SRS OQ-S7.                                                                                                                                                                                                               |
| 0.9.2   | 2026-11-25 | Sprint 2 planning: DD-4 split into DD-4a (resolved by ICD-004) and DD-4b (deferred); development-only authentication recorded in §10 until the identity sprint; `edge-gateway` introduced minimally in Sprint 2 (§6.7); backlog references updated.                                                                                                                                             |
| 0.9.3   | 2026-11-26 | Sprint 3 planning: DD-3 resolved by ADR-0018 (§6.3, §8.5, §14); `coverage` keeps a working copy of tracks and serves raw tracks (§6.3); coverage settings owned by `operations` (ICD-004 v0.2).                                                                                                                                                                                                 |
| 0.9.4   | 2026-11-26 | Sprint 4 planning: `identity` provisioning, events, and security event log (§6.5, ADR-0019, ICD-005); C2 module diagram aligned with the conventions, `auth` and `administration` features added (§7.1, resolves OQ-009); development-only authentication limited to `Development` and tests (§10); DD-2 accepted, DD-8 deferred with FR-118 (§14); ADR-0018 rules 4 and 6 amended by ADR-0020. |
| 0.9.5   | 2026-11-27 | Sprint 5 planning: Event Log and Subject modules of `operations` (§6.2, ADR-0021); `subject-vault` data path, read model, and access record (§6.6, ADR-0022); `realtime-gateway` incident lookup and per-message recipient capability (§6.4, OQ-035); photo storage and runtime database roles (§9.1, §9.5, ADR-0022, ADR-0023); DD-3b input from OQ-029 (§14).                                 |
| 0.9.6   | 2026-11-28 | Sprint 6 planning: teams and tasking model of `operations` (§6.2, ADR-0024), new Tasking module; `coverage` consumes task events and computes per-task statistics (§6.3); `operations` consumes coverage task statistics; DD-4b narrowed: teams and tasks events resolved by ICD-004 v0.5, field hub, alerts and downlink remain (§14).                                                         |

---

## 1. Introduction

### 1.1 Purpose

This document describes **how** the system satisfies the SRS: its components, their responsibilities and boundaries, the data flows between them, and the cross-cutting mechanisms. Each component lists the SRS requirements it satisfies. Technology choices and their rationale are in the ADRs; interface details are in the ICDs.

### 1.2 Scope

MVP (P1) and Early (P2) requirements in full; P3 capabilities only as extension points.

### 1.3 Architectural Drivers

| Driver                                                                       | Source                                       | Architectural response                                                                                                 |
| ---------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Trustworthy, honest coverage                                                 | G-1, C-2, R-1, Area 6                        | Dedicated `coverage` service; filtering, estimate marking, raw tracks; accuracy stored for every sample                |
| No silent data loss over unreliable links                                    | C-6, DM-01, DM-14, NFR-301–305, NFR-802      | Device buffer and outbox; idempotent, persist-before-ack ingestion; device-time ordering; back-fill                    |
| Critical events within seconds; reliable C2 → field delivery without OS push | conops §4.7, NFR-102, NFR-103, FR-509, CON-6 | Two message classes (ADR-0014); durable per-recipient downlink with three delivery paths (ADR-0005)                    |
| Location source abstraction                                                  | Project principle, C-3, FR-501, NFR-1101     | Canonical telemetry contract as the scanner interface; simulator uses only it (ADR-0011)                               |
| Privacy and data separation                                                  | G-4, vision §8.2, FR-1001–1012, NFR-701–702  | Separate `subject-vault`; server-side filtering per recipient; classification in every contract; device purge protocol |
| Cinematic yet clear 3D C2                                                    | G-5, C-1, NFR-106, NFR-107, NFR-904          | React + MapLibre + deck.gl; engine isolated in `map-rendering`; alerts in DOM layer above the map                      |
| Microservices, solo developer                                                | vision §8.3, R-8, CON-1                      | Few services, modular inside (ADR-0002); monorepo; Compose                                                             |
| Zero budget, self-hostable                                                   | CON-2, research                              | Open-source stack; no cloud-only dependency                                                                            |
| Android + iOS without a Mac                                                  | CON-4–6, A-5, A-6                            | React Native + Expo; CI macOS builds; early validation spike (ADR-0010)                                                |

### 1.4 Reference Environment (SRS §5)

| Item                      | Reference                                                                                                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reference mobile device 1 | Apple iPhone 16 Plus (the Product Owner's phone). OS version recorded at the start of the mobile spike (S1-13).                                                                                           |
| Reference mobile device 2 | A mid-range Android phone. **Model open by Product Owner decision (2026-11-25); to be selected before NFR-501/502 measurements.** Until then, the spike (S1-13) records whichever Android device it uses. |
| Reference C2 workstation  | Desktop computer: Intel Core i7-12700, AMD Radeon RX 6700 XT (12 GB), 32 GB RAM; Google Chrome (version recorded at each measurement).                                                                    |

Product Owner note (2026-11-25): this workstation is accepted as the reference for now, even if rendering is not perfectly smooth on it. NFR-106 remains unchanged; any shortfall found in S1-12 is reported with proposed fixes, not hidden.

---

## 2. Technology Summary

| Concern                 | Choice                                                                                                      | ADR  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- | ---- |
| Backend runtime         | .NET 10 (LTS)                                                                                               | 0001 |
| Service decomposition   | 6 backend services + simulator, modular inside                                                              | 0002 |
| Inter-service messaging | NATS JetStream, transactional outbox, `IEventBus` abstraction                                               | 0003 |
| API and contracts       | REST/JSON + OpenAPI 3.1; AsyncAPI 3; JSON Schema; CloudEvents-style envelope; spec-first                    | 0004 |
| Real-time               | HTTPS uplink; SignalR push; durable per-recipient downlink                                                  | 0005 |
| Storage                 | PostgreSQL + PostGIS, database per service; NetTopologySuite for computation                                | 0006 |
| Identity                | Self-hosted Keycloak (OIDC); authorization owned by the domain                                              | 0007 |
| C2 frontend             | React + TypeScript (Vite)                                                                                   | 0008 |
| Map engine              | MapLibre GL JS + deck.gl                                                                                    | 0009 |
| Mobile                  | React Native + Expo (development builds)                                                                    | 0010 |
| Location sources        | Canonical contract; future `source-gateway`; simulator as a pure client                                     | 0011 |
| Repo, CI, local dev     | Private monorepo; GitHub Actions (Linux); Codemagic (iOS); Docker Compose; YARP edge gateway; OpenTelemetry | 0012 |
| Authorization model     | Capabilities, bundles, scoped appointments                                                                  | 0013 |
| Telemetry classes       | Routine batched + priority immediate                                                                        | 0014 |
| Concurrency             | Optimistic, versioned aggregates                                                                            | 0015 |
| Domain model            | Extension-ready core model                                                                                  | 0016 |
| Localization            | Language-neutral backend; client translation resources                                                      | 0017 |

---

## 3. System Context

```mermaid
flowchart LR
  FS[Field Searcher<br/>Trained / Casual]
  TL[Team Leader]
  C2U[C2 Operator / Incident Commander]
  ADM[System Administrator]
  EXC[Exercise Controller]
  SYS[[SAR Coverage System]]
  OSL[Device location services<br/>Android / iOS]
  MAP[(Map data sources<br/>vector tiles / terrain DEM)]

  OSL -->|positions| FS
  FS <-->|location, reports, check-out / tasks, tiered subject data, critical messages| SYS
  TL <-->|team view, approvals, distribution| SYS
  C2U <-->|live 3D map, incident management, alerts, log| SYS
  ADM -->|users, roles, qualifications, blocks| SYS
  EXC -->|exercise incidents, simulated searchers| SYS
  SYS -->|tile and terrain requests| MAP
```

No external system is integrated in v1 (vision §9.4). Map data is consumed from free sources or self-hosted tiles (ADR-0009).

---

## 4. Logical View: Modules

| Module                   | Responsibility                                                                                                                           | SRS                                          | Hosted in                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------- |
| Identity & Access        | Profiles, global roles, qualifications and catalog, user administration, admin audit, wrapping Keycloak                                  | FR-101–119                                   | `identity`                                        |
| Incident                 | Incidents, non-sensitive subject fields, reference points, search area, lifecycle, accountability                                        | FR-201–217                                   | `operations`                                      |
| Participation & Teams    | Join, approval, participation state machine, teams, check-out, removal                                                                   | FR-301–320                                   | `operations`                                      |
| Tasking                  | Tasks, assignments, lifecycle, queue, re-tasking                                                                                         | FR-401–412                                   | `operations`                                      |
| Alerts & Messaging       | Alert catalog and lifecycle, priority-event handling, critical broadcast, downlink queues, chat (P2)                                     | FR-801–819, FR-509                           | `operations`                                      |
| Event Log                | Append-only incident log, manual entries, export (P2)                                                                                    | FR-901–910                                   | `operations`                                      |
| Data Protection (policy) | Visibility tiers, kill-switch, purge orchestration                                                                                       | FR-1001–1005, FR-1008–1012                   | `operations` (policy), all services (enforcement) |
| Subject Vault            | Sensitive subject fields, sensitive-access record                                                                                        | FR-1006, FR-1007, FR-1001                    | `subject-vault`                                   |
| Telemetry                | Field ingress: location reports, priority-event intake, downlink serving, dedupe, collection-window enforcement, comm status, clock skew | FR-501–512, FR-515–516                       | `telemetry`                                       |
| Coverage                 | Swept-area coverage, filtering, back-fill, statistics, gaps                                                                              | FR-601–615                                   | `coverage`                                        |
| Realtime Delivery        | SignalR hubs, per-recipient filtering, fan-out                                                                                           | FR-708, FR-509 (push path), FR-1005, NFR-702 | `realtime-gateway`                                |
| Simulator                | Simulated searchers through the public contract                                                                                          | FR-513, FR-514, NFR-1105                     | `simulator`                                       |
| C2 web                   | Situational picture, incident management UI, alerts, log                                                                                 | FR-7xx and C2 parts of all areas             | `apps/c2-web`                                     |
| Mobile                   | Field app for searchers and Team Leaders                                                                                                 | Field parts of all areas                     | `apps/mobile`                                     |

---

## 5. Container View

```mermaid
flowchart TB
  subgraph Clients
    MOB[Mobile App<br/>React Native + Expo]
    SIM[Simulator<br/>.NET 10]
    WEB[C2 Web App<br/>React + MapLibre + deck.gl]
  end
  GW[edge-gateway<br/>YARP: TLS, routing, CORS, rate limits]
  KC[Keycloak<br/>OIDC]
  subgraph Backend [".NET 10 services"]
    TEL[telemetry<br/>field ingress]
    OPS[operations<br/>incident · participation · teams<br/>tasking · alerts · event log]
    COV[coverage]
    RT[realtime-gateway<br/>SignalR]
    ID[identity]
    VLT[subject-vault]
  end
  BUS{{NATS JetStream}}
  TDB[(telemetry-db)]
  ODB[(operations-db)]
  CDB[(coverage-db)]
  IDB[(identity-db)]
  VDB[(vault-db<br/>separate credentials)]
  KDB[(keycloak-db)]

  MOB -->|HTTPS| GW
  SIM -->|HTTPS, same public contract| GW
  WEB -->|HTTPS| GW
  MOB <-->|WebSocket| GW
  WEB <-->|WebSocket| GW
  MOB -.->|OIDC login| KC
  WEB -.->|OIDC login| KC
  GW --> TEL & OPS & COV & ID & VLT & RT
  ID -->|admin API| KC
  KC --> KDB
  TEL --> TDB
  OPS --> ODB
  COV --> CDB
  ID --> IDB
  VLT --> VDB
  TEL <-->|events| BUS
  OPS <-->|events| BUS
  COV <-->|events| BUS
  ID -->|events| BUS
  BUS -->|events| RT
```

---

## 6. Backend Services

Every service: .NET 10, own database (ADR-0006), own folder, solution, Dockerfile, and tests (ADR-0012), OpenTelemetry, health endpoints, capability checks on every protected endpoint (ADR-0013), transactional outbox for events (ADR-0003).

### 6.1 `telemetry` (field ingress)

**Responsibilities**

- Accept routine batches and priority events from every location source through the canonical contract (ICD-001).
- Enforce collection windows from a local read model of participations (no synchronous call to `operations`).
- Deduplicate by `(sourceId, seq)` and by `batchId` / `eventId`; persist before acknowledging.
- Store every accepted report with device time and receive time; time-partitioned table.
- Compute communication status (No comms, Lost contact, Probably battery depleted) and clock-skew flags.
- Serve the downlink (replicated from `operations` queues) in batch responses and pull requests; forward acknowledgements.
- Publish ICD-003 events.
- Serve the C2 telemetry snapshot (ICD-002 §4) and raw tracks (planned).
  **Data owned:** location reports, priority-event receipts, source state, replicated downlink queues, participation read model.

**Satisfies:** FR-501, FR-502, FR-504 (server side), FR-506, FR-507, FR-508 (server side), FR-509 (downlink paths), FR-510 (server side), FR-511, FR-512 (server side), FR-515 (enforcement), FR-516, FR-214 AC 3–4, FR-611 (data); NFR-301 (server side), NFR-302, NFR-304, NFR-401, NFR-403, NFR-801, NFR-802, NFR-803, NFR-1101.

### 6.2 `operations`

Modular monolith with six internal modules (Incident, Subject, Participation & Teams, Tasking, Alerts & Messaging, Event Log) plus the data-protection policy. The Subject module (Sprint 5) holds the non-sensitive subject fields, the photo store, and the visibility-tier policy for subject fields (ADR-0022). The Event Log module records every change in the transaction of that change, through `IEventLog` (ADR-0021). Modules are separate projects with public interfaces; architecture tests prevent cross-module table access (ADR-0002). The Participation & Teams module holds participations, teams, appointments, and invitations; the Tasking module (Sprint 6) holds tasks and their assignments and derives task state and the C2 queue from them (ADR-0024).

**Responsibilities**

- Incident lifecycle, subjects (non-sensitive fields), reference points, search area, accountability, closure.
- Participation state machine, approvals, teams, appointments, check-out, release, removal.
- Tasks, assignments, queue, re-tasking.
- Alerts (three levels, catalog, acknowledgement, resolution), priority-event handling, critical broadcasts, per-recipient downlink queues with delivery status, chat (P2).
- Append-only event log; exports (P2).
- Kill-switch and purge orchestration; visibility-tier policy for incident data.
- Optimistic concurrency for all C2 commands (ADR-0015).
- Publishes `sar.operations.*` events (participation windows, state changes, alerts); serves the C2 operations snapshot.
  **Data owned:** incidents, non-sensitive subject data and photos, reference points, participations, teams, appointments, tasks, alerts, downlink queues, event log.

**Satisfies:** FR-103 (participation check), FR-112 (appointments), FR-201–217, FR-301–320, FR-401–412, FR-509 (queues and status), FR-801–819, FR-901–910, FR-1001–1005 (incident data policy), FR-1008–1011 (orchestration); NFR-104, NFR-203, NFR-901 (backend part).

### 6.3 `coverage`

**Responsibilities**

- Consume accepted reports into its own working copy of each track (idempotent); order by device time per participation.
- Exclude outliers (accuracy, impossible speed), on-foot speed segments, and gaps; mark low-accuracy coverage.
- Buffer tracks by the applicable sweep width (task or incident default, as recorded at the time) in a per-incident local metric projection with NetTopologySuite.
- Store coverage items with type, depth, quality, attribution, and reserved elevation attributes.
- Recompute affected segments when delayed reports arrive (back-fill).
- Compute coverage % per task and per search area (overlap counted once), low-accuracy share, and search-area gaps.
- Publish `sar.coverage.updated.v1` and `sar.coverage.gaps-updated.v1`; serve the coverage snapshot and raw tracks with exclusion statuses (FR-611).
- Consume `sar.operations.*` events for collection windows, attribution, search area, and the coverage settings history (ICD-004 v0.2).
  **Data owned:** track working copy with point statuses, coverage items, per-incident aggregates (unions, statistics, gaps), read model of incidents (projection origin, search area, coverage settings history) and participations. The coverage settings themselves are owned by `operations` (ICD-004 v0.2 §1.6).

**Satisfies:** FR-601–609, FR-611, FR-612 (application), FR-614, FR-615 (extension point); NFR-105, NFR-401, NFR-402 (coverage thresholds).

The algorithm (projection, filtering, time-bucketed items with deterministic ids, incremental union clipped to the changed region, simplification for transport) is decided in ADR-0018.

### 6.4 `realtime-gateway`

**Responsibilities**

- SignalR hubs: `/hubs/c2` (ICD-002) and `/hubs/field` (planned ICD).
- Subscribe to NATS; map events to live messages; batch positions (500 ms window).
- Apply per-recipient filtering before sending: C2 receives the whole incident; a Team Leader only their team; a searcher only their own data.
- Close connections of blocked or removed users on the corresponding events.
- Send a message type that needs a capability beyond `c2.view` (the event log: `log.view`) only to holders, without false gaps (ICD-002 §2.2 rule 6).
- Learn incidents from `incident-updated` events, and look up an unknown incident in `operations` with its own client credentials (ICD-002 §2.2 rule 3, OQ-035); the cache is in memory only.
- Stateless: no durable storage; scales out without a backplane (ADR-0005).
  **Satisfies:** FR-703 (delivery), FR-708, FR-509 AC 1 (push path), FR-1005 (live data), FR-113 AC 1 (connection close); NFR-101, NFR-103 (push path), NFR-104, NFR-202, NFR-702.

### 6.5 `identity`

**Responsibilities**

- Domain side of identity: profiles, global roles, qualifications and catalog, trust-level derivation, user administration, administrative audit trail.
- Wrap the Keycloak admin API: registration completion, credential reset, enable/disable, session revocation.
- Seed the initial administrator from configuration.
- Provision the domain profile of a Keycloak-registered user on the first authenticated call and by periodic reconciliation (ADR-0019 rules 1–5).
- Publish self-contained `sar.identity.*` events with the user's full authorization state (ICD-005 §2); every capability-checking service keeps a local identity read model through `libs/authorization` (ICD-005 §3).
- Own the security event log: Keycloak login events pulled from Keycloak, session revocations; authorization rejections are `Security` log records of each service (ADR-0019 rules 9–12).
  **Satisfies:** FR-101, FR-104, FR-106–111, FR-113, FR-114, FR-115, FR-116, FR-117, FR-118 (with Keycloak; deferred with DD-8, ADR-0019 rule 13), FR-1003 (qualification visibility); NFR-602–605 (with Keycloak).

### 6.6 `subject-vault`

**Responsibilities**

- Store and serve sensitive subject fields (sensitive background, contacts) by subject ID; the C2 calls it directly through the edge gateway, never through `operations` (ADR-0022, ICD-006).
- Keep a read model of incidents (mode, state) and subjects (subject → incident) from `sar.operations.*`, and the identity read model; wait up to 2 s for a subject it does not know yet.
- Require `subjects.sensitive.view` on every read and `subjects.manage` on every write; reject writes on closed incidents; record every sensitive read in an append-only access record (FR-1007).
- Publish `sar.subject-vault.sensitive-fields-changed.v1` with field names only; `operations` turns it into the log entry (FR-209 AC 2).
- Separate database and runtime role (ADR-0023); no other service reads its storage.
  **Satisfies:** FR-1006, FR-1007, FR-1001 (sensitive tier), FR-209 AC 2 (no sensitive values in the log).

### 6.7 `edge-gateway`

YARP-based single entry point: TLS (NFR-601), routing, CORS for browser clients (ADR-0004), edge rate limiting (NFR-604), request size limits. Introduced in Sprint 2 with routing and CORS only; TLS and rate limiting are added before any non-local deployment.

### 6.8 Keycloak (infrastructure)

Authentication only: OIDC flows, password hashing, brute-force protection, sessions, login events (ADR-0007). **Satisfies (with `identity`):** FR-102, FR-113 (session revocation), FR-117, FR-118; NFR-602, NFR-603, NFR-604, NFR-605.

### 6.9 `simulator`

.NET service running N simulated sources through the public APIs only (ADR-0011): control API (`simulation.manage`), pluggable movement models, seeded deterministic runs, injected clock.
**Satisfies:** FR-513, FR-514, FR-501 AC 1–2, NFR-201 (load harness), NFR-1101, NFR-1105.

---

## 7. Client Applications

### 7.1 C2 Web (`apps/c2-web`)

```mermaid
flowchart TB
  subgraph c2web [C2 Web App]
    SHELL[app-shell<br/>routing, auth, i18n, theme, EXERCISE banner]
    FEED[live-feed<br/>LiveIncidentFeed: MockFeed / HubFeed]
    STATE[incident-state<br/>snapshots + sequenced deltas]
    MAPR[map-rendering<br/>MapLibre + deck.gl only here]
    LAYERS[map-layers<br/>engine-neutral layer descriptors]
    PANELS[panels<br/>participants, subject, task, summary]
    ALERTS[alerts<br/>critical overlay, warnings, info]
    CMDS[commands<br/>generated API client, conflict handling]
    LOG[event-log]
    AUTH[auth<br/>OIDC session, capabilities]
    ADMIN[administration<br/>users, catalog, audit]
    INC[incidents<br/>list, open, edit, lifecycle]
    UIS[shared/ui-state<br/>selection, camera, layer visibility]
  end
  FEED --> STATE
  STATE --> LAYERS --> MAPR
  STATE --> PANELS
  STATE --> ALERTS
  STATE --> LOG
  PANELS --> CMDS
  ALERTS --> CMDS
  LOG --> CMDS
  ADMIN --> CMDS
  STATE --> INC
  INC --> CMDS
  SHELL -. callbacks .-> MAPR
  AUTH --> FEED
  AUTH --> CMDS
```

Map commands are not issued by `map-rendering`: `app-shell` wires map callbacks to `commands` (`docs/conventions/c2-web.md` §2.2). UI state shared by several features (selection, camera target, layer visibility) lives in `shared/ui-state`, outside the incident store (conventions §4; resolves OQ-009). `auth` provides the token to `live-feed` and `commands` and the capability set to every feature.

| Module            | Responsibility                                                                                                                                                                          | SRS                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `app-shell`       | Layout, routing, login, language switch, RTL, dark theme, persistent EXERCISE banner                                                                                                    | FR-217, NFR-904, NFR-1001, NFR-1003                    |
| `live-feed`       | Hub connection, snapshot loading, gap detection (ICD-002)                                                                                                                               | FR-708; NFR-101, NFR-104                               |
| `incident-state`  | Client-side state built from snapshots and deltas                                                                                                                                       | FR-708, FR-710                                         |
| `map-layers`      | Engine-neutral view models for every map layer                                                                                                                                          | FR-702                                                 |
| `map-rendering`   | Only module importing MapLibre/deck.gl: terrain, dark style, layers, animation, drawing tools, camera focus                                                                             | FR-701, FR-703, FR-707, FR-711; NFR-106                |
| `panels`          | Participant details, subject panel and subject form (sensitive section from `subject-vault`, Sprint 5), task panel, commander summary, participant and team lists                       | FR-208–210, FR-308, FR-315, FR-704, FR-705, FR-706     |
| `alerts`          | Critical overlay (DOM layer above the map), warning panel, info toasts, cross-incident indicator                                                                                        | FR-801–805, FR-710; NFR-107                            |
| `commands`        | Generated API client; optimistic-concurrency handling and conflict notices                                                                                                              | FR-709                                                 |
| `event-log`       | Log view, filters, manual entries                                                                                                                                                       | FR-901–906                                             |
| `auth`            | OIDC Authorization Code + PKCE session, token refresh, logout, idle expiry, `/v1/me` capability store, capability gating, `session.revoked` handling (Sprint 4)                         | FR-102, FR-103 AC 1, FR-105 AC 4, FR-119 AC 2; NFR-603 |
| `administration`  | User search and detail, roles, qualifications, block, credential reset, qualification catalog, audit trail (Sprint 4)                                                                   | FR-108–110, FR-113–115, FR-117                         |
| `incidents`       | Incident list, opening, switching, details editing, end search, accountability, close dialogs (Sprint 5); map editing results arrive from `map-rendering` through `app-shell` callbacks | FR-201–207, FR-211–214, FR-216, FR-710                 |
| `shared/ui-state` | Cross-feature UI state (not a feature; importable by all)                                                                                                                               | FR-702, FR-707                                         |

Incident management, tasking, team, and administration screens are added as feature modules in their sprints, following the same structure.

### 7.2 Mobile (`apps/mobile`)

| Module                | Responsibility                                                                                                | SRS                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `location-provider`   | `LocationProvider` interface; device GNSS implementation; background operation                                | FR-503, FR-515; NFR-501, NFR-502                   |
| `telemetry-pipeline`  | Sampling schedule from downlink config; durable buffer (SQLite); batching; upload with retry; collection mode | FR-504, FR-505, FR-515; NFR-301, NFR-302, NFR-305  |
| `priority-outbox`     | Durable priority events, immediate send, retries, delivery state                                              | FR-508, FR-806, FR-807; NFR-303                    |
| `downlink`            | Ordered processing, critical messages, acknowledgements, purge-first rule                                     | FR-509, FR-811, FR-1008, FR-1012                   |
| `local-store`         | App-private storage; single purge operation for cached incident data                                          | FR-1009, FR-1010, FR-1012; NFR-606                 |
| `readiness`           | Readiness check (blocking and warning items)                                                                  | FR-304                                             |
| `participation`       | Join, approval wait, teams, invitations, check-out                                                            | FR-301–303, FR-305, FR-306, FR-310, FR-317, FR-320 |
| `task-view` and `map` | Task area, own track and coverage, tiered subject data                                                        | FR-406, FR-613, FR-1001, FR-1002                   |
| `team-leader`         | Team view, approvals, distribution                                                                            | FR-316, FR-405                                     |
| `critical-actions`    | Press-and-hold SOS, Subject found, Critical finding, from every screen                                        | FR-806; NFR-903, NFR-905                           |

The mobile map engine is a deferred decision for the mobile sprint (§14).

---

## 8. Data Flows

### 8.1 Routine Telemetry to the C2 Map

```mermaid
sequenceDiagram
  autonumber
  participant D as Location source (phone / simulator)
  participant T as telemetry
  participant B as NATS JetStream
  participant C as coverage
  participant R as realtime-gateway
  participant W as C2 Web
  D->>D: Sample + store in durable buffer
  D->>T: POST /v1/telemetry/batches
  T->>T: Authorize, validate, collection window, dedupe
  T->>T: Persist reports + outbox (one transaction)
  T-->>D: 200 BatchResult + downlink
  D->>D: Drop batch from buffer; process downlink first
  T->>B: sar.telemetry.reports-accepted
  B->>R: reports-accepted
  R->>W: participant.positions (batched ≤500 ms)
  B->>C: reports-accepted
  C->>C: Order, filter, buffer by sweep width, merge, stats
  C->>B: sar.coverage.updated
  B->>R: coverage.updated
  R->>W: coverage.updated
```

### 8.2 SOS (priority, field → C2)

```mermaid
sequenceDiagram
  autonumber
  participant D as Mobile app
  participant T as telemetry
  participant B as NATS
  participant O as operations
  participant R as realtime-gateway
  participant W as C2 Web
  participant L as Team Leader app
  D->>D: Press-and-hold SOS; store in priority outbox
  D->>T: POST /v1/telemetry/priority-events
  T->>T: Persist + outbox
  T-->>D: 202 received (shown as delivered)
  T->>B: sar.telemetry.priority-event-received
  B->>O: priority-event-received
  O->>O: Raise Critical alert; mark In distress; log entry
  O->>B: sar.operations.alert-raised
  B->>R: alert-raised
  R->>W: alert.raised (critical overlay, acknowledgement required)
  R->>L: alert.raised (own team member)
```

### 8.3 Critical Message and Kill-Switch (C2 → field)

```mermaid
sequenceDiagram
  autonumber
  participant W as C2 Web (IC)
  participant O as operations
  participant B as NATS
  participant T as telemetry
  participant R as realtime-gateway
  participant D as Mobile app
  W->>O: Trigger incident-wide disconnect (capability incidents.killswitch)
  O->>O: Set disconnect; enqueue incident-disconnect per participant (recipientSeq); log
  O->>B: sar.operations.downlink-enqueued, participation windows → safety
  B->>T: replicate downlink queue + windows
  B->>R: push request
  alt Device connected
    R->>D: incident-disconnect (SignalR)
  else Device scanning but socket closed
    D->>T: next batch upload
    T-->>D: 200 + downlink (incident-disconnect)
  else Device offline
    D->>T: on reconnection: GET downlink first
  end
  D->>D: Purge cached incident data; keep own position + check-out + critical actions
  D->>T: POST downlink/ack
  T->>B: sar.telemetry.downlink-acknowledged
  B->>O: delivery status per recipient (visible in C2)
```

### 8.4 Global Block (cross-service)

1. Administrator blocks the user in the C2 (`users.block`) → `identity` disables the user in Keycloak and revokes sessions, records the audit entry, publishes `UserBlocked`.
2. All services reject the user on receipt; `realtime-gateway` closes their connections; short access-token lifetime bounds the window (FR-113 AC 1, NFR-104).
3. `operations` (if the user is an active participant): ends access, stops telemetry collection (window closed), enqueues `user-blocked` + purge, keeps the user on the accountability list as "Blocked: not checked out" (FR-113 AC 4).

### 8.5 Delayed Data and Back-Fill

Delayed reports pass the same pipeline (§8.1). `coverage` stores each delayed report in its track, marks the affected time buckets dirty, recomputes them on the next cycle, and publishes `upserted` + `removedItemIds` (FR-506, FR-607; ADR-0018 rules 7–9). The result does not depend on arrival order. The C2 shows the corrected coverage without reload.

---

## 9. Data Architecture

### 9.1 Ownership

| Data                                                                                                                                        | Owner           | Store         |
| ------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------- |
| Users (domain), roles, qualifications, admin audit                                                                                          | `identity`      | identity-db   |
| Credentials, sessions                                                                                                                       | Keycloak        | keycloak-db   |
| Incidents, non-sensitive subject fields, subject photos, reference points, participations, teams, tasks, alerts, downlink queues, event log | `operations`    | operations-db |
| Sensitive subject fields, sensitive-access record                                                                                           | `subject-vault` | vault-db      |
| Location reports, priority-event receipts, source state                                                                                     | `telemetry`     | telemetry-db  |
| Coverage items and statistics                                                                                                               | `coverage`      | coverage-db   |

No service reads another service's database. Data needed elsewhere travels as events or through published APIs.

### 9.2 Classification and Exposure

- Every contract field is classified Public / Internal / Personal / Sensitive (NFR-701); CI fails on unclassified fields.
- Responses are built per recipient: fields above the recipient's tier are never serialized (FR-1001 AC 1, NFR-702).
- Sensitive subject fields exist only in `subject-vault` and are fetched on demand by authorized C2 users (FR-1006).

### 9.3 Spatial and Temporal Conventions

- Storage and contracts: WGS 84 (EPSG:4326), GeoJSON, `[lon, lat]`.
- Metric computation: per-incident local projection (UTM zone of the primary reference point) with NetTopologySuite.
- Altitude stored as reported, with reference (ellipsoid / MSL / unknown).
- All times UTC; device time and receive time both stored for telemetry.

### 9.4 Retention

All incident data is retained after closure; no deletion function in MVP (FR-1011). Retention periods and pseudonymization are P3 and require legal review (CON-SRS-1, OQ-S4). Telemetry partitions make future retention policies cheap to apply.

### 9.5 Database Roles

Each service database has an owner role (migrations only, `--migrate`) and a runtime role used by the running service. Append-only tables (identity audit and security events, operations event log, vault access record) grant the runtime role only `SELECT, INSERT` and keep refusing triggers (ADR-0023).

---

## 10. Security Architecture

| Concern                           | Mechanism                                                                                                                                                                                                                                                                                                                                    | SRS                     |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Authentication                    | Keycloak OIDC: Authorization Code + PKCE (C2, mobile), client credentials (simulator, services)                                                                                                                                                                                                                                              | FR-102                  |
| Development-only authentication   | From Sprint 4 every service authenticates Keycloak bearer tokens and evaluates capabilities from its identity read model (ICD-005 §3). The development-only handler of `libs/authorization` remains only for tests and for the `Development` environment when explicitly enabled; services refuse to start with it in any other environment. | FR-105 AC 3             |
| Authorization                     | Capabilities evaluated server-side in every service from event-fed read models; scope qualifiers (Exercise-only, own team)                                                                                                                                                                                                                   | FR-105–112, Appendix A  |
| Propagation of permission changes | Events + short token lifetime (5 min)                                                                                                                                                                                                                                                                                                        | FR-108, FR-113, NFR-104 |
| Transport                         | TLS at the edge; TLS between services in deployed environments                                                                                                                                                                                                                                                                               | NFR-601                 |
| Credentials                       | Keycloak hashing; never logged                                                                                                                                                                                                                                                                                                               | NFR-602                 |
| Abuse                             | Keycloak brute-force protection; edge rate limiting                                                                                                                                                                                                                                                                                          | NFR-604                 |
| Security events                   | Keycloak events + service authorization rejections → security log, separate from incident logs                                                                                                                                                                                                                                               | NFR-605                 |
| Append-only records               | DB role without UPDATE/DELETE on log and audit tables                                                                                                                                                                                                                                                                                        | FR-904, FR-115          |
| Device data                       | App-private SQLite; purge protocol; purge-first downlink rule                                                                                                                                                                                                                                                                                | FR-1008–1012, NFR-606   |
| Exercise isolation                | Mode immutable; Real disabled by configuration in v1; simulator restricted to Exercise incidents                                                                                                                                                                                                                                             | FR-202, FR-513 AC 1     |

---

## 11. Cross-Cutting Mechanisms

| Mechanism                  | Description                                                                                                                                | SRS / ADR                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| Transactional outbox       | State change and event written in one transaction; relay publishes                                                                         | NFR-801, ADR-0003              |
| Idempotency                | `(sourceId, seq)`, `batchId`, `eventId`, event `id`                                                                                        | FR-506, NFR-303                |
| Persist before acknowledge | No acknowledgement before commit                                                                                                           | NFR-802                        |
| Device-time ordering       | Processing and coverage by device time; receive time kept                                                                                  | FR-506, FR-507                 |
| Optimistic concurrency     | Versioned aggregates; 409 with conflict data                                                                                               | FR-709, ADR-0015               |
| Error model                | RFC 9457 Problem Details + reason codes                                                                                                    | NFR-1002, ADR-0004             |
| Localization               | Codes only from backend; shared translation package                                                                                        | NFR-1001–1003, ADR-0017        |
| Per-incident configuration | Thresholds, intervals, sweep width defaults stored per incident; distributed to devices via downlink `config`                              | NFR-402, FR-504, FR-612        |
| Observability              | OpenTelemetry logs, traces, metrics; correlation through event IDs                                                                         | ADR-0012                       |
| Testing                    | Unit tests in every module; architecture tests; contract tests; integration tests with containers for storage and bus; simulator load runs | vision §8.3, NFR-201, NFR-1102 |

---

## 12. Extension Points

| Future capability             | Extension point                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------ |
| New location hardware         | Canonical contract; `source-gateway` adapters (ADR-0011)                                   |
| External GNSS on the phone    | `LocationProvider` implementation (ADR-0011)                                               |
| Polygon search areas, sectors | Typed search-area geometry (FR-207 AC 4, ADR-0016)                                         |
| Route and point tasks         | Optional GeoJSON task geometry (FR-402)                                                    |
| Vehicle line coverage         | Coverage `type` / `depth` (FR-602)                                                         |
| Terrain-aware coverage        | Reserved elevation attributes; altitude in reports (FR-615, NFR-403)                       |
| Full 3D (drones, tunnels)     | Replace `map-rendering` (ADR-0009)                                                         |
| Offline local C2 server       | NATS leaf nodes; self-hosted tiles; device buffering already in place (ADR-0003, ADR-0009) |
| Permission editing UI         | Bundles move from configuration to storage (ADR-0013)                                      |
| OS push wake-up               | Optional hint on top of durable downlink (ADR-0005)                                        |
| Binary telemetry encoding     | Additional content type on the same logical contract (ADR-0004)                            |
| Kubernetes                    | Stateless services, environment-based configuration, health endpoints (ADR-0012)           |

---

## 13. Deployment and Environments

| Environment | Composition                                                                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local       | Docker Compose profiles: `infra` (PostgreSQL/PostGIS, NATS, Keycloak, Aspire Dashboard), `services`, `full`. Service under development runs from the IDE. |
| Dev / demo  | Same Compose file on a single host.                                                                                                                       |
| Future      | Kubernetes (future epic).                                                                                                                                 |

```mermaid
flowchart LR
  subgraph Host [Docker host]
    GW[edge-gateway]
    subgraph svc [services profile]
      TEL[telemetry]
      OPS[operations]
      COV[coverage]
      RT[realtime-gateway]
      ID[identity]
      VLT[subject-vault]
      SIM[simulator]
      WEB[c2-web static]
    end
    subgraph infra [infra profile]
      PG[(PostgreSQL + PostGIS)]
      NATS[(NATS JetStream)]
      KC[Keycloak]
      DASH[Aspire Dashboard]
    end
  end
  GW --> svc
  svc --> PG
  svc --> NATS
  svc -.->|OTLP| DASH
```

---

## 14. Deferred Decisions

Decisions not needed before Sprint 1. Each gets an ADR (or a recorded choice) when its sprint starts.

| #     | Decision                                                                                                | Needed by                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DD-1  | Map tile and terrain data sources (hosted vs self-hosted PMTiles; DEM source)                           | Sprint 1 knowledge task (recorded here, ADR if self-hosting infrastructure is added). **Decided 2026-11-25 (Product Owner):** Sprint 1 and exercises use OpenFreeMap hosted vector tiles with a project-owned dark style and Mapterhorn hosted terrain tiles; self-hosted Israel PMTiles (with its own ADR) is required before any real incident, commercial operation, or offline use. Details and rationale in `docs/research/map-sources.md`; conditions in OQ-012 |
| DD-2  | C2 supporting libraries: state management, component library, animation, test runner                    | **Decided** 2026-11-26 (Sprint 4 planning): `docs/conventions/c2-web.md` §12 as implemented in Sprints 1–3                                                                                                                                                                                                                                                                                                                                                            |
| DD-3  | Coverage algorithm: incremental union strategy, simplification for transport, tiling at growth capacity | **Resolved** 2026-11-26 for MVP capacity: ADR-0018. Growth capacity (compaction, tiling) split off as DD-3b.                                                                                                                                                                                                                                                                                                                                                          |
| DD-3b | Coverage compaction and tiling at growth capacity (NFR-202, NFR-203)                                    | When the ADR-0018 revisit trigger fires in a load run. Input (OQ-029, 2026-11-26): a 24-hour extrapolation of a 2-hour 50-searcher run exceeds the 5 MB compressed trigger; decide before the 24-hour verification campaign (E16, NFR-203)                                                                                                                                                                                                                            |
| DD-4a | `sar.operations.*` events and minimal `operations` API needed by Sprint 2                               | **Resolved** 2026-11-25: ICD-004 (OQ-016)                                                                                                                                                                                                                                                                                                                                                                                                                             |
| DD-4b | Field real-time hub (`/hubs/field`), remaining `sar.operations.*` events (alerts, downlink)             | Before the sprint that introduces them (ICD-004 revisions). Closure resolved by ICD-004 v0.4 (Sprint 5); teams, tasks, and assignments by ICD-004 v0.5 and ADR-0024 (Sprint 6)                                                                                                                                                                                                                                                                                        |
| DD-5  | Mobile map engine (for example MapLibre React Native)                                                   | Mobile sprint                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| DD-6  | Mobile background-location implementation (expo-location vs custom native module)                       | Result of the iPhone/Android spike                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| DD-7  | iOS build path if the spike fails (Mac + paid account, CON-5/CON-6 revision)                            | Before the mobile sprint                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| DD-8  | Credential recovery channel for FR-118 (optional email; SRS change; tracked as SRS OQ-S7)               | When FR-118 is scheduled. Sprint 4: deferred; administrator reset (FR-117) is the only recovery path (ADR-0019 rule 13)                                                                                                                                                                                                                                                                                                                                               |
| DD-9  | Production hosting target and observability backend                                                     | Before any non-local deployment                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| DD-10 | Secrets management for deployed environments                                                            | Before any non-local deployment                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| DD-11 | Kubernetes manifests and deployment strategy                                                            | Kubernetes epic                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| DD-12 | `source-gateway` and first non-contract hardware adapter                                                | When such hardware is promoted                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| DD-13 | Offline local C2 server (NATS leaf nodes, local tiles)                                                  | Offline epic (P3)                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| DD-14 | Backup and restore procedure                                                                            | NFR-804 (Later). Inputs recorded: OQ-018 (consumer position after restore), OQ-026 (projection origin and `processed_events` after a rebuilt `coverage` database)                                                                                                                                                                                                                                                                                                     |
| DD-15 | End-to-end test tooling for C2 and mobile                                                               | First full C2 flow                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| DD-16 | Data retention and pseudonymization mechanism                                                           | After legal review (OQ-S4)                                                                                                                                                                                                                                                                                                                                                                                                                                            |

---

## 15. Architectural Risks and Open Items

| #    | Item                                                                       | Mitigation / next step                                                                      |
| ---- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| AR-1 | iOS build and install without a Mac and paid account may fail (vision A-6) | Sprint 1 spike; fallback decided (ADR-0010 §6)                                              |
| AR-2 | Background location reliability on React Native (vision A-5, R-2)          | Same spike; `LocationProvider` allows a native module                                       |
| AR-3 | `operations` grows too large                                               | Architecture tests from the first commit; modules extractable (ADR-0002)                    |
| AR-4 | Learning curve: NATS, PostGIS/NTS, MapLibre/deck.gl, React, React Native   | Knowledge prerequisite tasks per sprint (vision §14)                                        |
| AR-5 | Coverage computation cost at growth capacity                               | ADR-0018 (bounded per-cycle work); load runs with the simulator (NFR-202); DD-3b on trigger |
| AR-6 | Private-repository CI allowance                                            | Linux-only GitHub Actions; iOS on Codemagic; monitor (ADR-0012)                             |
| AR-7 | Reference Android model not yet selected (open by Product Owner decision)  | Select before NFR-501/502 measurements in the mobile sprint (§1.4)                          |
| AR-8 | FR-118 recovery channel missing in FR-101                                  | DD-8 / SRS OQ-S7                                                                            |

---

## 16. Requirements Allocation Summary

| SRS area / NFR group                | Primary owner                               | Supporting                                                |
| ----------------------------------- | ------------------------------------------- | --------------------------------------------------------- |
| Area 1 Identity & Access            | `identity` + Keycloak                       | all services (enforcement), C2, mobile                    |
| Area 2 Incident & Subject           | `operations`                                | `subject-vault`, C2                                       |
| Area 3 Participation & Teams        | `operations`                                | mobile, C2, `telemetry` (windows)                         |
| Area 4 Tasking                      | `operations`                                | mobile, C2, `coverage` (task %)                           |
| Area 5 Location Sources & Telemetry | `telemetry`                                 | mobile, simulator, `operations`                           |
| Area 6 Coverage                     | `coverage`                                  | C2, mobile (own coverage)                                 |
| Area 7 C2 Situational Picture       | C2 web                                      | `realtime-gateway`, all snapshot providers                |
| Area 8 Alerts, Reports & Messaging  | `operations`                                | `telemetry`, `realtime-gateway`, mobile, C2               |
| Area 9 Event Log & Export           | `operations`                                | C2                                                        |
| Area 10 Data Protection             | `operations` (policy)                       | `subject-vault`, `realtime-gateway`, mobile, all services |
| NFR-1xx Performance                 | `realtime-gateway`, C2, `coverage`          | all                                                       |
| NFR-2xx Capacity                    | all; verified with simulator                |                                                           |
| NFR-3xx Connectivity                | mobile, `telemetry`                         | `operations` (downlink)                                   |
| NFR-4xx Location quality            | `telemetry`, `coverage`                     |                                                           |
| NFR-5xx Battery/background          | mobile                                      |                                                           |
| NFR-6xx Security                    | Keycloak, `identity`, edge gateway          | all                                                       |
| NFR-7xx Privacy                     | contracts (classification), all services    |                                                           |
| NFR-8xx Availability                | all (outbox, persist-before-ack, isolation) |                                                           |
| NFR-9xx Usability                   | C2, mobile                                  |                                                           |
| NFR-10xx Localization               | `packages/i18n`, C2, mobile                 | backend (codes only)                                      |
| NFR-11xx Extensibility              | contracts, ADR-0011, ADR-0002               |                                                           |

---

## 17. Related Documents

- ADR index: `docs/adr/README.md`
- ICD index: `docs/icd/README.md`
- Backlog: `docs/backlog/epics.md`, `docs/backlog/sprint-01.md` to `docs/backlog/sprint-05.md`
