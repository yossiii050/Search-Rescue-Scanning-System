# Backlog: Epics and Roadmap

| Field   | Value                                                                  |
| ------- | ---------------------------------------------------------------------- |
| Version | Draft v0.1 (proposal for Product Owner approval)                       |
| Date    | 2026-11-25                                                             |
| Related | `docs/srs.md` (v1.0), `docs/architecture.md`, `docs/adr/`, `docs/icd/` |

Task format used in sprint files: ID, title, owning module, description, acceptance criteria (AC), dependencies. Tests are part of every task's Definition of Done (ADR-0012 §8).

---

## 1. Epics (MVP and Early)

| Epic | Title                                        | Scope (SRS)                                                                                                      | Owning modules                                            |
| ---- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| E0   | Engineering foundation                       | Repo skeleton, CI, Compose, contracts tooling, shared libraries (messaging, authorization, testing), conventions | all                                                       |
| E1   | C2 map and situational picture               | FR-701–711, FR-217 (C2), NFR-106, NFR-107, NFR-904                                                               | `apps/c2-web`                                             |
| E2   | Telemetry ingestion                          | FR-501–512, FR-515–516 (server); NFR-302, NFR-304, NFR-401–403, NFR-801–803                                      | `telemetry`                                               |
| E3   | Simulator                                    | FR-513, FR-514, NFR-1105; load harness for NFR-201                                                               | `simulator`                                               |
| E4   | Real-time delivery                           | ICD-002; FR-708, FR-509 (push), FR-1005; NFR-101, NFR-104                                                        | `realtime-gateway`                                        |
| E5   | Coverage                                     | FR-601–615; NFR-105                                                                                              | `coverage`, C2 layers                                     |
| E6   | Identity and access                          | FR-101–119, NFR-602–605; Keycloak; authorization library (ADR-0013)                                              | `identity`, Keycloak, all                                 |
| E7   | Incidents and subjects                       | FR-201–217; FR-1006 (`subject-vault`)                                                                            | `operations`, `subject-vault`, C2                         |
| E8   | Participation and teams                      | FR-301–320                                                                                                       | `operations`, mobile, C2                                  |
| E9   | Tasking                                      | FR-401–412                                                                                                       | `operations`, mobile, C2                                  |
| E10  | Alerts, priority channel, critical broadcast | FR-801–811, FR-509 (queues)                                                                                      | `operations`, C2, mobile                                  |
| E11  | Event log                                    | FR-901–906                                                                                                       | `operations`, C2                                          |
| E12  | Mobile field app                             | Field parts of Areas 3–6, 8, 10; NFR-301, NFR-303, NFR-5xx, NFR-903, NFR-905                                     | `apps/mobile`                                             |
| E13  | Data protection                              | FR-1001–1005, FR-1007–1012; NFR-701, NFR-702, NFR-606                                                            | `operations`, `subject-vault`, `realtime-gateway`, mobile |
| E14  | Localization and UX quality                  | NFR-901–905, NFR-1001–1003                                                                                       | C2, mobile, `packages/i18n`                               |
| E15  | Early extensions                             | FR-812–819 (findings, messaging), FR-907–910 (export), FR-116, FR-118, FR-514                                    | various                                                   |
| E16  | Verification                                 | NFR-201, NFR-203, NFR-301–305, NFR-801–803 test campaigns with the simulator and network shaping                 | all                                                       |

## 2. Future Epics (P3, title level, from vision §9.3)

Full offline support; additional location sources and `source-gateway`; difficult terrain; advanced coverage (POD/POA, sectors); planning support and AI; field reporting with photos; searcher safety; incident lifecycle (handoff, replay, after-action review); volunteer management (QR join); interoperability (KML/GPX import, CoT/TAK, public API); multi-organization; Kubernetes deployment; iOS distribution beyond the developer's device.

---

## 3. Proposed Roadmap

Follows the planned order in the project instructions: map with mock data → telemetry backend → phone app → advanced capabilities. Each sprint ends with a demoable increment. Sprint lengths are set by the Product Owner.

| Sprint             | Goal (demo)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Main epics                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 0 (closing)        | Repository skeleton with green CI; contracts for ICD-001–003 committed                                                                                                                                                                                                                                                                                                                                                                                                                                         | E0                                                                                                     |
| 1                  | **3D C2 map with simulated searchers from a recorded feed**; iPhone/Android feasibility spike result                                                                                                                                                                                                                                                                                                                                                                                                           | E1, E0                                                                                                 |
| 2                  | **Same map, live:** simulator → `telemetry` → `realtime-gateway` → C2; communication status; restart without data loss (see `sprint-02.md`)                                                                                                                                                                                                                                                                                                                                                                    | E0 (.NET foundation), E2, E3, E4, E7 (minimal exercise incident and simulated participations, ICD-004) |
| 3                  | **Coverage:** swept areas, coverage %, gaps, raw tracks, back-fill after a simulated outage (plan: `sprint-03.md`, ADR-0018)                                                                                                                                                                                                                                                                                                                                                                                   | E5, E3 (scenario injection, lane model), E16 (NFR-105)                                                 |
| 4                  | **Login and roles:** Keycloak, `identity`, capability enforcement, administration screens (plan: `sprint-04.md`, ADR-0019, ICD-005)                                                                                                                                                                                                                                                                                                                                                                            | E6, E5 (ADR-0020 fix), E16 (NFR-104)                                                                   |
| 5                  | **Incident management:** incident list, open/edit/end search/close incident, reference points and search area on the map, subjects with photo and `subject-vault`, live event log; coverage latency fix (NFR-105). Plan: `sprint-05.md`. FR-211 (tasks, broadcast), FR-212 AC 2 (accounted-for marking) and AC 3 (phone, team) completed in Sprints 6–8                                                                                                                                                        | E7, E11, E13 (FR-1006, FR-1007), E5 (fix)                                                              |
| 6                  | **Participation, teams, tasking** (C2 side, with simulated participants answering as the field): approval, release, removal, accounted-for; teams, leaders, invitations; area tasks drawn on the map, assignments, queue, outcomes, per-task coverage; end search closes or suspends tasks (FR-211 AC 1). Plan: `sprint-06.md`, ADR-0024. Field notifications and the FR-314 alert in Sprint 7; Team Leader distribution and approval (FR-305 AC 4, FR-405) and device purge (FR-319 AC 1) with the mobile app | E8, E9, E5 (per-task coverage), E11 (new log types)                                                    |
| 6-UI (side sprint) | **C2 look and feel:** full-screen tilted 3D map with buildings, icon rail and glass side panel, floating top bar, selection with camera fly-to, glowing track and floating card, role badges, movement tails, reserved chat dock, transitions. No contract or backend change. Plan: `sprint-06-ui.md`, design: `docs/design/ui-direction.md`                                                                                                                                                                   | E1 (C2 experience, G-5)                                                                                |
| 7                  | **Alerts and priority channel:** SOS, subject found, critical broadcast, downlink delivery status                                                                                                                                                                                                                                                                                                                                                                                                              | E10                                                                                                    |
| 8–9                | **Mobile app:** join, scan, background location, buffer, priority actions, purge; reference-device NFR tests                                                                                                                                                                                                                                                                                                                                                                                                   | E12, E13                                                                                               |
| 10+                | End-to-end flow (vision §10.2), verification campaigns, early extensions                                                                                                                                                                                                                                                                                                                                                                                                                                       | E13, E14, E15, E16                                                                                     |

The roadmap is a proposal; order after Sprint 2 may change by Product Owner decision.

---

## 4. Sprint 0 Closing Tasks

**S0-01: Create monorepo skeleton.** Owner: repo.
Create the folder structure of ADR-0012 §1 with a `README.md` in each top-level folder describing its purpose; root `README.md` with links to docs; `.gitignore`, `.editorconfig`, `global.json` (.NET 10).

- AC: 1. Structure matches ADR-0012 §1. 2. Every top-level folder has a README. 3. `global.json` pins a .NET 10 SDK.
- Dependencies: none.
  **S0-02: CI templates and repository checks.** Owner: repo / CI.
  Reusable GitHub Actions workflows: .NET service (build, test, Docker build), TypeScript app (lint, type-check, test, build); path-filter triggers; secret scanning on every PR; PR template with the Definition of Done checklist.
- AC: 1. A sample .NET project and a sample TS package each trigger only their own workflow. 2. A commit containing a fake secret fails the scan. 3. Branch protection documented for `main`.
- Dependencies: S0-01.
  **S0-03: Contract specifications from ICD-001, ICD-002, ICD-003.** Owner: `contracts`.
  Write `telemetry.v1.yaml` (OpenAPI 3.1), `c2-realtime.v1.yaml` and `bus-telemetry.v1.yaml` (AsyncAPI 3), and shared JSON Schemas; add `x-classification` to every property.
- AC: 1. Specs validate with standard linters. 2. A CI check fails if any property lacks `x-classification`. 3. A breaking-change check runs against the previous version on `main`.
- Dependencies: S0-01, S0-02.
  **S0-04: Docker Compose `infra` profile.** Owner: `deploy/compose`.
  PostgreSQL + PostGIS, NATS with JetStream, standalone Aspire Dashboard; documented commands.
- AC: 1. `docker compose --profile infra up` starts all three healthy. 2. PostGIS extension available. 3. JetStream enabled. 4. Dashboard reachable locally.
- Dependencies: S0-01. (Not needed by Sprint 1; may slip to Sprint 2.) Status: the `infra` profile exists in `deploy/compose/compose.yaml`; its acceptance criteria are re-verified in Sprint 2 task S2-20.
  **S0-05: Architecture and backlog review.** Owner: Product Owner.
  Review `architecture.md` v0.9, ICDs v0.1, and this backlog; approve or request changes.
- AC: Product Owner approval recorded.
- Dependencies: none.
