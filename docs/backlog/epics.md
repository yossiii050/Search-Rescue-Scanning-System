# Backlog: Epics and Roadmap
 
| Field | Value |
|---|---|
| Version | Draft v0.1 (proposal for Product Owner approval); roadmap rows updated at each sprint planning, last 2026-12-29 (Sprint 13) |
| Date | 2026-11-25 |
| Related | `docs/srs.md` (v1.0), `docs/architecture.md`, `docs/adr/`, `docs/icd/` |
 
Task format used in sprint files: ID, title, owning module, description, acceptance criteria (AC), dependencies. Tests are part of every task's Definition of Done (ADR-0012 §8).
 
---
 
## 1. Epics (MVP and Early)
 
| Epic | Title | Scope (SRS) | Owning modules |
|---|---|---|---|
| E0 | Engineering foundation | Repo skeleton, CI, Compose, contracts tooling, shared libraries (messaging, authorization, testing), conventions | all |
| E1 | C2 map and situational picture | FR-701–711, FR-217 (C2), NFR-106, NFR-107, NFR-904 | `apps/c2-web` |
| E2 | Telemetry ingestion | FR-501–512, FR-515–516 (server); NFR-302, NFR-304, NFR-401–403, NFR-801–803 | `telemetry` |
| E3 | Simulator | FR-513, FR-514, NFR-1105; load harness for NFR-201 | `simulator` |
| E4 | Real-time delivery | ICD-002; FR-708, FR-509 (push), FR-1005; NFR-101, NFR-104 | `realtime-gateway` |
| E5 | Coverage | FR-601–615; NFR-105 | `coverage`, C2 layers |
| E6 | Identity and access | FR-101–119, NFR-602–605; Keycloak; authorization library (ADR-0013) | `identity`, Keycloak, all |
| E7 | Incidents and subjects | FR-201–217; FR-1006 (`subject-vault`) | `operations`, `subject-vault`, C2 |
| E8 | Participation and teams | FR-301–320 | `operations`, mobile, C2 |
| E9 | Tasking | FR-401–412 | `operations`, mobile, C2 |
| E10 | Alerts, priority channel, critical broadcast | FR-801–811, FR-509 (queues) | `operations`, C2, mobile |
| E11 | Event log | FR-901–906 | `operations`, C2 |
| E12 | Mobile field app | Field parts of Areas 3–6, 8, 10; NFR-301, NFR-303, NFR-5xx, NFR-903, NFR-905 | `apps/mobile` |
| E13 | Data protection | FR-1001–1005, FR-1007–1012; NFR-701, NFR-702, NFR-606 | `operations`, `subject-vault`, `realtime-gateway`, mobile |
| E14 | Localization and UX quality | NFR-901–905, NFR-1001–1003 | C2, mobile, `packages/i18n` |
| E15 | Early extensions | FR-812–819 (findings, messaging), FR-907–910 (export), FR-116, FR-118, FR-514 | various |
| E16 | Verification | NFR-201, NFR-203, NFR-301–305, NFR-801–803 test campaigns with the simulator and network shaping | all |
 
## 2. Future Epics (P3, title level, from vision §9.3)
Full offline support; additional location sources and `source-gateway`; difficult terrain; advanced coverage (POD/POA, sectors); planning support and AI; field reporting with photos; searcher safety; incident lifecycle (handoff, replay, after-action review); volunteer management (QR join); interoperability (KML/GPX import, CoT/TAK, public API); multi-organization; Kubernetes deployment; iOS distribution beyond the developer's device.
 
---
 
## 3. Proposed Roadmap
 
Follows the planned order in the project instructions: map with mock data → telemetry backend → phone app → advanced capabilities. Each sprint ends with a demoable increment. Sprint lengths are set by the Product Owner.
 
| Sprint | Goal (demo) | Main epics |
|---|---|---|
| 0 (closing) | Repository skeleton with green CI; contracts for ICD-001–003 committed | E0 |
| 1 | **3D C2 map with simulated searchers from a recorded feed**; iPhone/Android feasibility spike result | E1, E0 |
| 2 | **Same map, live:** simulator → `telemetry` → `realtime-gateway` → C2; communication status; restart without data loss (see `sprint-02.md`) | E0 (.NET foundation), E2, E3, E4, E7 (minimal exercise incident and simulated participations, ICD-004) |
| 3 | **Coverage:** swept areas, coverage %, gaps, raw tracks, back-fill after a simulated outage (plan: `sprint-03.md`, ADR-0018) | E5, E3 (scenario injection, lane model), E16 (NFR-105) |
| 4 | **Login and roles:** Keycloak, `identity`, capability enforcement, administration screens (plan: `sprint-04.md`, ADR-0019, ICD-005) | E6, E5 (ADR-0020 fix), E16 (NFR-104) |
| 5 | **Incident management:** incident list, open/edit/end search/close incident, reference points and search area on the map, subjects with photo and `subject-vault`, live event log; coverage latency fix (NFR-105). Plan: `sprint-05.md`. FR-211 (tasks, broadcast), FR-212 AC 2 (accounted-for marking) and AC 3 (phone, team) completed in Sprints 6–8 | E7, E11, E13 (FR-1006, FR-1007), E5 (fix) |
| 6 | **Participation, teams, tasking** (C2 side, with simulated participants answering as the field): approval, release, removal, accounted-for; teams, leaders, invitations; area tasks drawn on the map, assignments, queue, outcomes, per-task coverage; end search closes or suspends tasks (FR-211 AC 1). Plan: `sprint-06.md`, ADR-0024. Field notifications and the FR-314 alert in Sprint 7; Team Leader distribution and approval (FR-305 AC 4, FR-405) and device purge (FR-319 AC 1) with the mobile app | E8, E9, E5 (per-task coverage), E11 (new log types) |
| 6-UI (side sprint) | **C2 look and feel:** full-screen tilted 3D map with buildings, icon rail and glass side panel, floating top bar, selection with camera fly-to, glowing track and floating card, role badges, movement tails, reserved chat dock, transitions. No contract or backend change. Plan: `sprint-06-ui.md`, design: `docs/design/ui-direction.md` | E1 (C2 experience, G-5) |
| 7 | **Alerts and priority channel:** full MVP alert catalog (Critical takeover with sound, Warnings, Info), SOS / subject found / critical finding / false alarm from the simulated field, critical broadcast with per-recipient delivery status, Team Leader copies and field notifications through the downlink, field hub, cross-incident indicator. Plan: `sprint-07.md`, ADR-0025 | E10, E8 and E9 (field notifications), E11 (new log types) |
| 8 | **Field web app on the iPhone:** interim foreground-only PWA (`apps/field-web`, ADR-0026): real sign-in, incident list, join with notice, readiness, scanning with real GPS on a field map, device buffer, priority outbox, downlink takeover, check-out, purge; server side through a loopback gateway and a field fixture (M1), then live against the backend through ICD-004 v0.7 §1.21: join, SOS to C2, critical broadcast to the phone, check-out (M2). Plan: `sprint-08.md`, design: `docs/design/field-web-direction.md` | E12 (web client), E13 (device purge), E14 |
| 9 | **Green baseline and field closure:** Sprint 8 gaps, clock-skew warning, live demo setup, read-only Team Leader screens, ADR-0027 proposal. Merged 2026-12-24 with red CI; the device run and the backend carry-overs moved to Sprint 10. Plan: `sprint-09.md` | E8, E9, E10, E12, E13 |
| 10 | **Trusted green, verified on the iPhone:** CI and nightly e2e green, PR #346 review findings, device Run 3 outdoors, OQ-063 warm-up rule, S6U-14 and S6U-15 on `main`, carry-overs S6-11, S6-10, S5-00, S3-17; below the cut line the native app spike S1-13. Plan: `sprint-10.md` | E0, E1, E5, E12, E16 |
| 11 | **Team Leader commands from the field:** own-team capabilities, answering assignments, team roster, approving join requests, task distribution. Done 2026-12-26. Plan: `sprint-11.md`, ADR-0028, ADR-0029 | E8, E9, E12 |
| 12 | **The searcher's mission on the phone:** subject profile with visibility by participation state, task outcome, team invitations, sign-out, battery reporting. Plan: `sprint-12.md` | E7, E8, E9, E12, E13 |
| 13 | **Command's safety controls:** incident-wide disconnect, safety tracking, purge signal on removal, commander summary. Plan: `sprint-13.md` | E5, E7, E13 |
| 14 | **UI and UX upgrade** of the C2 and the field app: animation, user experience, colour (Product Owner request, 2026-12-29) | E1, E12, E14 |
| 15 | **The searcher's map:** own coverage on the device, marked as an estimate (FR-406, FR-613, sprint-15.md) | E8, E12 |
| 16 | **Reaching the people** (proposed, sprint-16.md): phone numbers for command and Team Leaders, text after a critical action, blocked searchers, no silent data loss | E2, E10, E12, E15 |
| 17+ | **Field leftovers:** the remaining Sprint 7 field leftovers (OQ-054 phone, OQ-058, OQ-059, OQ-061 ICD text); **React Native field app** (ADR-0010) after S1-13: background location, reference-device NFR tests (NFR-501, NFR-502); then end-to-end flow (vision §10.2), verification campaigns, early extensions | E8, E9, E12, E13, E14, E15, E16 |
 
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
 
