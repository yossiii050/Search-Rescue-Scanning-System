# Product Vision

| Field         | Value                                                                            |
| ------------- | -------------------------------------------------------------------------------- |
| Document      | vision.md                                                                        |
| Version       | 1.2                                                                              |
| Status        | Approved by Product Owner (v1.0: 2026-11-24; v1.1: 2026-11-24; v1.2: 2026-11-25) |
| Date          | 2026-11-25                                                                       |
| Product Owner | Yossi                                                                            |
| System name   | TBD (a name and logo will be chosen later)                                       |

### Change Log

| Version | Date       | Change                                                                                                                                                                                                                                                                                           |
| ------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1.0     | 2026-11-24 | Initial approved version.                                                                                                                                                                                                                                                                        |
| 1.1     | 2026-11-24 | Section 4 aligned with the approved ConOps: Team Leader, System Administrator, and Exercise Controller are v1 roles. OQ-2 resolved. Related documents updated.                                                                                                                                   |
| 1.2     | 2026-11-25 | Related documents updated (architecture, ADRs, ICDs, backlog now exist; SRS v1.1, ConOps v1.2). CON-3 annotated with the chosen runtime (ADR-0001). CON-5, CON-6, A-5, A-6, and R-3 annotated with the Sprint 1 validation spike and the approved fallback (ADR-0010 §6). No constraint changed. |

---

## 1. Vision Statement

Provide search teams with a **live, shared, trustworthy picture of what has actually been searched** during a missing-person search. It is delivered through a command center with a modern, cinematic 3D interface and simple mobile apps for field searchers.

The system should become the tool everyone in the incident relies on. It should outperform existing market solutions in both **user experience** and **functionality**.

## 2. Problem Statement

During ground searches for missing persons, there is no single real-time picture of which areas have been covered, by whom, and how thoroughly.

- Coordination relies on paper maps, markers, whiteboards, radios, and messaging groups.
- The result is **duplicate coverage** of some areas and **unsearched gaps** in others.
- Command staff lack live visibility into where field teams are.
- Raw GPS tracks from phones can be misleading. Positioning errors can make an unsearched strip look covered.
- Existing digital tools each cover only part of the workflow. They are often complex, dated in their UX, and two-dimensional.
  Research background: `docs/research/2026-11-sar-research-conclusions.md`.

## 3. Goals

### 3.1 Product Goals

- **G-1:** Show live searcher positions and **covered areas** (swept areas, not only track lines) on an interactive 3D map.
- **G-2:** Enable the command center to manage an incident: open it, define the missing person's profile, assign searchers, and monitor progress.
- **G-3:** Let field searchers join an incident and report their location with minimal friction from their own phones (Android and iOS).
- **G-4:** Protect sensitive data through role-based access, user blocking, and an incident-wide disconnect.
- **G-5:** Provide a command-center experience that is visually impressive and operationally clear, better than current market tools.

### 3.2 Project Goals (Personal)

- **G-6:** Serve as a learning and engineering challenge. Build domain knowledge (GNSS, search methodology, geospatial computation) and professional engineering practice.
- **G-7:** Keep the quality of a real product, so the project can become the basis for a startup if it succeeds.

## 4. Users and Roles

v1 roles. Roles are permissions, so one person may hold several roles (in a small incident, the commander may also operate the C2). The detailed role model (global qualifications, incident-scoped appointments, trust levels) is defined in `docs/conops.md` §2.

| Role                     | Description                                                                                                                                                                                       | Primary Needs                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Incident Commander**   | Owns the incident and makes decisions. Sets priorities, approves sector plans, expands or closes the incident.                                                                                    | High-level situational picture: coverage %, gaps, key findings, searcher status. Authority for incident-wide disconnect.              |
| **C2 Operator**          | Runs the incident day to day. Assigns searchers or teams to areas, monitors status, maintains the event log, and handles field reports.                                                           | Detailed, fast operational tools: live map, searcher list, event log, task dispatch.                                                  |
| **Team Leader**          | A Team-Leader-qualified searcher appointed to lead a team within one incident.                                                                                                                    | Mobile app: see team members, assign them within the team's task, approve Casual joins to the team, communicate with the team and C2. |
| **Trained Searcher**     | A registered, trained volunteer. May work independently, directly under C2.                                                                                                                       | Mobile app: transmit location, see assigned area, and receive more incident details (per permissions).                                |
| **Casual Searcher**      | A volunteer who joins an incident ad hoc. In v1 this is a registered user with a restricted permission set; join codes or QR join come later. Must work inside a team with an active Team Leader. | Mobile app: transmit location and see limited information (for example, the missing person's photo only).                             |
| **System Administrator** | Manages users system-wide.                                                                                                                                                                        | User management: qualifications, roles, global blocking.                                                                              |
| **Exercise Controller**  | Runs exercises and demos.                                                                                                                                                                         | Create fictional incidents and subjects; launch simulated searchers.                                                                  |

Simulated searchers are non-human location sources (conops A-8), not user roles.

Additional roles (for example, family liaison) may be added in later versions.

## 5. Operating Context (v1)

- **Usage:** v1 is intended for development, simulation, and exercises. It is not intended for use in live search operations.
- **Organization:** The system serves a single search organization. Multi-organization use and external APIs are possible future extensions.
- **Connectivity:** v1 assumes field devices are generally connected. Short connectivity drops are handled by basic on-device buffering (see C-6).
- **Terrain:** v1 targets open, flat-to-moderate terrain. Difficult terrain (canyons, dense urban areas, mountains) comes later.
- **Scale:** v1 starts small (a single device or a handful of devices plus simulators). The design must allow growth to many concurrent searchers, long incidents, and multiple concurrent incidents.

## 6. Key Capabilities (Initial Scope)

| #   | Capability                           | Notes                                                                                                                                                                                                                                                                                                        |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C-1 | **3D C2 web application**            | Dark-mode, cinematic, operational look. Live 3D map with smooth animations, real-time movement, and slide-in side panels (missing-person profile with photo, details, and more).                                                                                                                             |
| C-2 | **Coverage visualization**           | Swept-area coverage per searcher and overall, based on a configurable sweep width. A toggle shows raw tracks. In v1, coverage is an **estimate, not proof** that an area was searched. It is visually marked as such. Obvious outliers (impossible speed jumps, poor OS-reported accuracy) are filtered out. |
| C-3 | **Location source abstraction**      | A generic scanner/location-source interface. Initial implementations: phone GPS and a simulator.                                                                                                                                                                                                             |
| C-4 | **Simulator**                        | Simulated searchers for development, testing, and demos.                                                                                                                                                                                                                                                     |
| C-5 | **Mobile field app (Android + iOS)** | Join an incident, transmit location reports, and view information by role.                                                                                                                                                                                                                                   |
| C-6 | **Location telemetry**               | Every report carries a device timestamp and all relevant position fields. The phone buffers reports locally during short connectivity drops and uploads them on reconnect. The backend accepts delayed and out-of-order reports. The exact data model is to be defined after the research task.              |
| C-7 | **Incident management (basic)**      | Open and close an incident, create a missing-person profile, and assign searchers. In v1, only synthetic (fictional) missing-person data is used.                                                                                                                                                            |
| C-8 | **Event log**                        | A chronological log of incident events.                                                                                                                                                                                                                                                                      |
| C-9 | **Identity, roles, and permissions** | Registration and login, role-based access, user blocking, and an incident-wide disconnect.                                                                                                                                                                                                                   |

The exact functional breakdown will be specified in `srs.md`.

## 7. Differentiators

1. **User experience:** a modern, cinematic, 3D command-center UI and a clean mobile app. This is a primary differentiator, not decoration.
2. **Coverage, not just tracks:** the map shows the areas actually covered. Over time, coverage will take positioning uncertainty into account.
3. **Extensibility by design:** new location sources, hardware, and capabilities plug in without reworking the core.

## 8. Guiding Principles

### 8.1 Product

- **Simplest first, then extend.** Every capability starts with the simplest useful implementation (for example, simple coverage calculation) and evolves in later sprints (polygons, probability of detection, AI).
- **Examples are not limits.** Lists of devices, capabilities, and extensions are open categories, not fixed sets.
- **Security and privacy from day one.** Role-based access and data minimization are built in from the first version; they are not added later. No real personal data is used in v1.
- **Impressive, but never at the expense of clarity.** Visual effects must never reduce legibility, alert clarity, or real-time responsiveness of the C2.
- **Do not get blocked.** Unknowns (future hardware, advanced algorithms) must never block progress. The design leaves extension points instead.

### 8.2 Architecture

- **Location source abstraction:** phone, simulator, and future hardware families are interchangeable implementations of one interface.
- **Modules with clear boundaries and contracts.** A change in one module cannot break another.
- **Contract-first.** Interfaces are defined before implementation.
- **Future-proof contracts.** For example, device timestamps and tolerance for delayed or out-of-order reports from day one enable full offline support later without breaking changes.
- **Data separation.** Searcher location telemetry and missing-person data live in separate data domains.

### 8.3 Engineering

- **Microservices architecture.** Each service is independently buildable, testable, and deployable, with its own clear folder and project structure. Service boundaries are defined in `architecture.md` and ADRs.
- Unit tests in every module. Tests are part of the Definition of Done.
- Containerization (Docker) from the start; Docker Compose for local and dev environments.
- Automated CI that builds and tests every change.
- Kubernetes as a future deployment target (future epic). The structure prepares for it from the start.
- Every task is small and self-contained enough for a developer or an AI agent to complete using only the docs and the issue.

## 9. Scope

### 9.1 In Scope (Initial Releases)

Everything listed in Section 6, under the operating context in Section 5.

### 9.2 Early Extensions (Right After the Core Loop Works)

- **Finding markers:** mark a clue or finding on the map with a location and short description.
- **Export:** export tracks and coverage as GPX/GeoJSON.

### 9.3 Future Epics (Nice to Have)

These are listed at title level only. Each will be detailed when it becomes relevant.

- **Full offline support:** extended offline operation, local C2 server, mesh networking.
- **Additional location sources:** low-cost external GNSS receivers, high-accuracy professional devices, vehicles, K9 tracking, drones, wearables, radios. This is an open list.
- **Difficult terrain:** elevation and slope handling, mountainous and urban-canyon accuracy.
- **Advanced coverage:** uncertainty-aware coverage, probability of detection (POD) and probability of area (POA), search polygons and sectors, gap detection.
- **Planning support:** sector suggestions and AI-assisted planning.
- **Field reporting:** findings with photos, and a verification queue.
- **Communication:** chat, alerts, emergency/SOS reporting.
- **Searcher safety:** inactivity alerts, low-battery alerts, hazard-zone warnings.
- **Incident lifecycle:** shift handoff, timeline replay, after-action review.
- **Volunteer management:** QR join, qualifications, availability.
- **Interoperability:** KML and GPX/GeoJSON import, CoT/TAK, public API.
- **Multi-organization support.**
- **Deployment:** Kubernetes.
- **iOS distribution** beyond the developer's own device (paid Apple Developer account).

### 9.4 Out of Scope (Until Explicitly Revisited)

Anything that requires external approvals, regulation, or integration with systems outside the Product Owner's control:

- Police integration and accredited or government hosting.
- Formal regulatory compliance work (for example, legal opinions on privacy law). Privacy-by-design principles still apply.
- Underground and tunnel positioning (no proven GNSS alternative).
- Integration with third-party organizational systems.

## 10. Success Criteria

### 10.1 Per Sprint

Every sprint ends with a **working, demoable increment** that shows visible progress. Examples:

- A 3D map is displayed.
- Simulated searchers move on the map in real time.
- Coverage areas are drawn from simulated tracks.
- A user can register and log in.
- A real phone transmits its location and appears on the map.

### 10.2 End State (Vision Fulfilled)

A complete **end-to-end flow** works, even with a single real device:

1. Open an incident and create a missing-person profile.
2. Searchers join through the mobile app (Android and iOS).
3. Live locations and coverage appear in the 3D C2.
4. Role-based permissions are enforced.
5. The incident is closed.
   The C2 must look and feel professional and impressive, at a level that clearly competes with existing market tools.

## 11. Constraints

| #     | Constraint                                                                                                                                                                                                                                                                                                                                                                                           |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CON-1 | **Solo developer** (personal project).                                                                                                                                                                                                                                                                                                                                                               |
| CON-2 | **Zero budget at this stage.** Maps, 3D engine, terrain and imagery layers, and other tooling must be free or open source for personal use. Paid and commercial options are considered only if the project becomes official.                                                                                                                                                                         |
| CON-3 | **Backend: .NET** (the developer's expertise). The frontend framework, 3D map engine, real-time layer, and mobile framework are chosen through ADRs. _Runtime version: .NET 10 LTS (ADR-0001)._                                                                                                                                                                                                      |
| CON-4 | **Mobile: Android and iOS from an early stage.** The mobile framework must support both.                                                                                                                                                                                                                                                                                                             |
| CON-5 | **No access to a Mac.** iOS builds require macOS, so they must rely on a cloud build service or CI macOS runners. _Note (2026-11-25): if the Sprint 1 validation spike shows that iPhone builds and installation are not workable under this constraint, the Product Owner will arrange a Mac before the mobile sprint, and this constraint will be revised then (ADR-0010 §6)._                     |
| CON-6 | **iOS distribution is limited to the developer's own device** during development (free Apple ID provisioning, with periodic re-signing). Other testers use Android. A paid Apple Developer account is deferred. _Note (2026-11-25): under the same spike outcome, a paid Apple Developer account will be arranged before the mobile sprint, and this constraint will be revised then (ADR-0010 §6)._ |

## 12. Assumptions

| #   | Assumption                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A-1 | Field devices are generally connected; only short drops occur (v1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| A-2 | v1 operates in open, flat-to-moderate terrain where phone GPS accuracy is acceptable for a first version.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| A-3 | One organization uses the system (v1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A-4 | Free or open-source 3D map engines and data sources are sufficient for a high-quality UI. **Evidence (2026-11-24):** engines verified: CesiumJS (Apache 2.0) and MapLibre GL JS (open source, 3D terrain and globe) are free for commercial and non-commercial use. Terrain data verified: Copernicus GLO-30 (free license) and Mapterhorn open terrain tiles. Cesium ion's free Community tier allows non-commercial personal projects. **Open:** free satellite imagery is limited to about 10 m resolution (Sentinel-2 cloudless), and recent years are licensed non-commercial only. Validated in practice during the map sprint. _Engine chosen: MapLibre GL JS + deck.gl (ADR-0009)._                                                    |
| A-5 | Reliable background location tracking is possible on Android and iOS from a cross-platform framework. **Evidence:** both operating systems officially support continuous background location (an Android foreground service; iOS location background mode). Reliability on a specific framework is not yet proven. The leading Flutter plugin requires a paid license for release builds; open-source alternatives exist. _Framework chosen: React Native with Expo (ADR-0010). Validated early by the Sprint 1 spike (task S1-13) on the iPhone 16 Plus and a mid-range Android phone._                                                                                                                                                       |
| A-6 | An iOS build can be produced and installed without a Mac and without a paid Apple account. **Evidence:** cloud macOS build services offer free tiers (Codemagic: 500 macOS minutes per month for individuals). Windows tools (Sideloadly, AltStore) can install an IPA with a free Apple ID: valid for 7 days, at most 3 apps. .NET MAUI's no-Mac path (Hot Restart) requires a paid Apple Developer Program enrollment and is not supported in Visual Studio 2026. **Finding (2026-11-25):** Expo's cloud build service requires a paid Apple account for iOS device builds, so the path is an unsigned build on a CI macOS runner plus sideloading. _Validated early by the Sprint 1 spike (task S1-13); fallback in CON-5 and CON-6 notes._ |

## 13. Risks

| #   | Risk                                                                                                                                                                                                | Mitigation                                                                                                                                                                                                                                                                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-1 | Phone GPS error causes false coverage (unsearched areas shown as covered).                                                                                                                          | Start in open terrain; coverage marked as an estimate; outlier filtering; raw tracks visible; uncertainty-aware coverage as a future epic.                                                                                                                                 |
| R-2 | The OS stops background location tracking, and continuous GPS drains the battery, causing silent data gaps.                                                                                         | Foreground service, guided permission and battery-exemption setup, configurable reporting interval. Mobile framework choice through an ADR (ADR-0010). Early validation in the Sprint 1 spike.                                                                             |
| R-3 | Building iOS without a Mac adds friction (cloud builds, 7-day re-signing, no live debugging on the iPhone). This may rule out frameworks that need a Mac or a paid account (for example .NET MAUI). | Develop and debug mainly on Android; validate on iOS periodically. Early validation in the Sprint 1 spike. Approved fallback (2026-11-25): if the spike fails, continue on Android only and arrange a Mac and a paid Apple account before the mobile sprint (ADR-0010 §6). |
| R-4 | Free satellite imagery is low resolution (about 10 m) and partly non-commercial.                                                                                                                    | Design the cinematic look around stylized dark maps and terrain, not photo imagery. Keep imagery providers swappable.                                                                                                                                                      |
| R-5 | Domain knowledge gaps (GNSS, search theory, geospatial math).                                                                                                                                       | Knowledge prerequisite tasks in each sprint (Section 14).                                                                                                                                                                                                                  |
| R-6 | Scope creep from the many possible extensions.                                                                                                                                                      | Strict "simplest first" principle; extensions stay as future epics until promoted by the Product Owner.                                                                                                                                                                    |
| R-7 | Handling sensitive personal data (missing-person profile, volunteer locations).                                                                                                                     | Privacy by design: synthetic data only in v1, data separation, role-based access, data minimization, time-boxed tracking.                                                                                                                                                  |
| R-8 | A microservices architecture adds operational complexity for a solo developer (deployment, inter-service communication, debugging).                                                                 | Start with a small number of services (ADR-0002); Docker Compose for local runs; shared contracts and CI from the start.                                                                                                                                                   |

## 14. Knowledge Prerequisites

Each sprint that depends on domain knowledge has **knowledge prerequisite tasks** that must be completed before implementation. Initial learning tracks:

- How GNSS/GPS works, and which data a phone provides (position, accuracy, altitude, speed, heading, timestamps).
- Location telemetry data model: which fields to capture and store.
- Geospatial basics: coordinate systems, polygons, buffers, distances.
- Search methodology: search areas and sectors, sweep width, coverage, probability of detection (POD) and probability of area (POA).
- 3D map engines and terrain or imagery data sources.
- Mobile background location on Android and iOS.

## 15. Open Questions

| #    | Question                                                                                  | Status                                                                                                                             |
| ---- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| OQ-1 | System name and logo.                                                                     | Open                                                                                                                               |
| OQ-2 | Should additional roles (for example, system administrator or team leader) be part of v1? | **Resolved (v1.1):** Team Leader, System Administrator, and Exercise Controller are v1 roles, per the approved ConOps (Section 4). |
| OQ-3 | Exact information visible to each role (detailed in the SRS).                             | Open (SRS Area 10)                                                                                                                 |

## 16. Glossary

| Term                | Meaning                                                                               |
| ------------------- | ------------------------------------------------------------------------------------- |
| **C2**              | Command and control: the command-center application (Hebrew: חמ"ל).                   |
| **Coverage**        | The area considered searched, derived from searcher tracks and a sweep width.         |
| **Sweep width**     | The effective width of the strip a searcher scans while moving.                       |
| **Track**           | The sequence of location reports from a single searcher.                              |
| **Location source** | Any provider of position data (phone, simulator, external device, and so on).         |
| **POD / POA**       | Probability of detection / probability of area (search-theory metrics; future scope). |
| **Epic**            | A large body of work grouped as one backlog item, broken down into tasks.             |

## 17. Related Documents

- `docs/research/2026-11-sar-research-conclusions.md`: research conclusions
- `docs/conops.md`: operational scenarios (approved, v1.2)
- `docs/srs.md`: requirements (approved, v1.1)
- `docs/architecture.md`: software architecture (draft v0.9, pending Product Owner review)
- `docs/adr/`: architecture decision records (ADR-0001 to ADR-0017, accepted)
- `docs/icd/`: interface contracts (ICD-001 to ICD-003, draft v0.1)
- `docs/backlog/`: epics, roadmap, and sprint plans (draft)
