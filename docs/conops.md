# Concept of Operations (ConOps)

| Field         | Value                                                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Document      | conops.md                                                                                                                               |
| Version       | 1.2                                                                                                                                     |
| Status        | Approved by Product Owner (v1.0: 2026-11-24; v1.1: 2026-11-24; v1.2: 2026-11-25)                                                        |
| Date          | 2026-11-25                                                                                                                              |
| Product Owner | Yossi                                                                                                                                   |
| Related       | `docs/vision.md` (v1.2), `docs/srs.md` (v1.1), `docs/architecture.md`, `docs/adr/`, `docs/research/2026-11-sar-research-conclusions.md` |

### Change Log

| Version | Date       | Change                                                                                                                                                                                                                                                                |
| ------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.0     | 2026-11-24 | Initial approved version.                                                                                                                                                                                                                                             |
| 1.1     | 2026-11-24 | Aligned with SRS decisions: manual additional reference points in P1 (§4.3, §4.4, §8), Demobilizing sub-status (§4.1, OS-12), Incident Commander authority for ending the search and closure (OS-12, OS-13), open questions annotated with their SRS resolution (§9). |
| 1.2     | 2026-11-25 | Header references updated (SRS v1.1 approved, vision v1.2, architecture and ADRs). §10 annotated with the ADRs that record each decision (ADR-0013 to ADR-0017). No operational change.                                                                               |

---

## 1. Introduction

### 1.1 Purpose

This document describes **how the system is used in practice**: who uses it, in what environment, and what happens step by step during a missing-person search, including what happens when things go wrong. It is the bridge between the vision (`vision.md`) and the formal requirements (`srs.md`).

This document does **not** contain formal requirements. Statements such as "the C2 sees X" describe operational intent; the SRS turns them into numbered, testable requirements.

### 1.2 Scope

The ConOps describes the **target operational state** (real search operations), and marks every capability with the phase in which it is expected. v1 itself is used for development, simulation, and exercises only (vision §5).

### 1.3 Phase Legend

| Tag      | Meaning                                          | Relation to vision          |
| -------- | ------------------------------------------------ | --------------------------- |
| **[P1]** | Core: the first end-to-end flow                  | Vision §9.1 (initial scope) |
| **[P2]** | Early extension: right after the core loop works | Vision §9.2                 |
| **[P3]** | Later: future epics, detailed when promoted      | Vision §9.3                 |

Section 8 maps all capabilities to phases in one table.

---

## 2. Actors and Roles

### 2.1 System Users

| ID  | Actor                       | Description                                                                                                                                                                                                                                    | Phase                   |
| --- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| A-1 | **Incident Commander (IC)** | Owns the incident. Sets priorities, approves plans, verifies critical reports, decides to stop or close the search, and can trigger the incident-wide disconnect. In P1, works from the same C2 station as the operator.                       | P1                      |
| A-2 | **C2 Operator**             | Runs the incident day to day: opens incidents, approves joins, forms teams, creates and assigns tasks, monitors, keeps the event log, handles reports and alerts.                                                                              | P1                      |
| A-3 | **Team Leader (TL)**        | A searcher appointed to lead a team within an incident. Has more capabilities and information than team members: sees team members, assigns them within the team's task, approves Casual joins to the team, communicates with the team and C2. | P1                      |
| A-4 | **Trained Searcher**        | A registered, trusted volunteer. May work independently (directly under C2) without a Team Leader.                                                                                                                                             | P1                      |
| A-5 | **Casual Searcher**         | A volunteer with limited trust (in v1, still a registered user). Must work inside a team with an active Team Leader. Sees limited information.                                                                                                 | P1                      |
| A-6 | **System Administrator**    | Manages users system-wide: registration, qualifications, global blocking.                                                                                                                                                                      | P1                      |
| A-7 | **Exercise Controller**     | Runs an exercise: creates a fictional incident and subjects, launches simulated searchers, and (later) injects faults.                                                                                                                         | P1 (fault injection P3) |
| A-8 | **Simulated Searcher**      | A non-human location source that behaves like a searcher. The main field actor in v1 development and demos. Uses the same contracts as a phone (location source abstraction).                                                                  | P1                      |

### 2.2 External Parties (not system users)

| Party                               | Relevance                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Missing person (subject)**        | The person being searched for. Their data is the most sensitive data in the system.                          |
| **Family / reporting party**        | Source of information (last seen, habits, identification of findings). Interacts with C2 outside the system. |
| **Security and emergency services** | Receive handovers from C2 (for example, an unaccounted searcher). Integration is out of scope (vision §9.4). |

### 2.3 Role Model

- **Permissions, not role names.** Every action is guarded by a capability ("may assign tasks", "may verify findings"). A role is a named bundle of capabilities. In P1 the bundles are fixed in configuration; in P3 an administration screen allows editing them.
- **Hierarchy.** Higher roles get more capabilities and more information.
- **Global vs. incident-scoped.**
  - _Global:_ qualifications held by a user, for example Trained, Team-Leader-qualified, medical training, firearm licence. Qualifications are an open list of tags.
  - _Incident-scoped:_ appointments within one incident, for example "Team Leader of Team 2". Only a Team-Leader-qualified user can be appointed Team Leader.
- **One person, several roles.** In a small incident the IC may also operate the C2.
- **One incident at a time.** A searcher participates in at most one incident at a time.

### 2.4 Trust Levels in the Field

| Level                 | Can work independently                  | Join approval                                              | Notes                                                                                 |
| --------------------- | --------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Casual                | No: must be in a team with an active TL | Required (C2 or TL)                                        | Waits in "awaiting team" until assigned.                                              |
| Trained               | Yes, directly under C2                  | Automatic (P1). For sensitive incidents: C2 approval (P3). |                                                                                       |
| Team-Leader-qualified | Yes                                     | Automatic                                                  | Can be appointed TL. Two qualified leaders form two teams; joint work of teams is P3. |

### 2.5 Information Visibility (provisional)

Final per-field visibility is defined in the SRS (FR-1001 to FR-1005). Provisional tiers for the subject profile:

| Tier                 | Sees                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Casual               | Photo, first name, age, general description                                                                                    |
| Trained, Team Leader | The above, plus clothing, equipment, circumstances of disappearance                                                            |
| C2 Operator, IC      | Everything, including medical or mental background and contacts. Sensitive data lives in a separate data domain (vision §8.2). |

Searcher qualifications that are sensitive (for example, a firearm licence) are visible to C2 only.

---

## 3. Operational Environment and Constraints

### 3.1 Usage Context

- **v1:** development, simulation, demos, and exercises only. Every incident has a mode, **Exercise** or **Real**; v1 allows Exercise only.
- **Target:** real ground searches by a single volunteer search organization (vision §5). Police and multi-agency operation come later.

### 3.2 Terrain

- v1: open, flat-to-moderate terrain where phone GNSS is acceptable.
- Later: wadis, mountains, urban canyons. Tunnels and caves remain out of scope.

### 3.3 Connectivity

- v1 assumes field devices are **generally connected**, with short drops handled by on-device buffering.
- Connectivity loss is nevertheless treated as a **normal operating condition**, not an exception (research finding 2). Every scenario has a defined behavior for it (Section 6).
- Extended offline operation, a local C2 server, and mesh networking are P3.

### 3.4 Field Devices

- P1: the searcher's own smartphone (Android, iOS). Later: low-cost and professional external devices, vehicles, and more, all through the same location-source abstraction.
- **Battery is the key constraint.** A searcher who drops out after an hour because of the app has contributed nothing. This drives the two-channel telemetry concept (Section 4.7).
- The operating system may stop background tracking. Mitigation starts at join (readiness check, OS-02).

### 3.5 Command Station

- P1: a web application on a local computer (laptop or desktop). The IC and the operator share the station; the view adapts to the role.
- Later: tablets and phones, a mobile forward command post, and a commander who moves between key locations and still acts (not only views) from a mobile device.

### 3.6 Language and Localization

- Hebrew and English from P1, including right-to-left (RTL) and left-to-right layouts.
- The backend is language-neutral (it returns codes and data, not display text).
- Frontends use translation resource files. Adding a language means adding a file; the code is identical for every language.

### 3.7 Data Handling

- v1 uses **synthetic data only** (vision §5).
- Tracking is time-boxed: location is transmitted only while the searcher is actively scanning, and during safety tracking (demobilization or after an incident-wide disconnect) until check-out.
- After incident closure, data is **retained** for debriefing and system improvement. After a configurable period, personal identifiers are removed (pseudonymization) and only raw operational data remains (tracks, log, timings). Subject sensitive data follows a separate policy. Users are informed at join that their scan data is retained. _(P1: retain everything; pseudonymization mechanism P3.)_ Legal review is required before real use (research caveats).

---

## 4. Key Operational Concepts

### 4.1 Incident

The container for one search. Has a name, type (open list: adult, child, elderly or dementia, and so on), sensitivity level, mode (Exercise or Real), state, and one or more subjects.

Incident states: **Open → Closed** (P1). Within Open, the **Demobilizing** sub-status marks that the search has ended while searchers are still returning and checking out (OS-12). **Suspended** and **Reopened** for multi-day searches are P3.

### 4.2 Subject

A missing person. An incident has **one or more subjects**. The search ends when all subjects are resolved.

### 4.3 Reference Point

A point that anchors the search: a type, location, time, source, and confidence. Types are an open list using standard SAR terms:

- **IPP**: Initial Planning Point
- **PLS**: Point Last Seen
- **LKP**: Last Known Position (for example, from the subject's phone)
- Family report, verified finding, and more
  An incident may have many reference points; one of them is the **primary** reference point. In P1, C2 adds additional reference points manually. **A verified finding can become a new reference point** (OS-10, P2).

### 4.4 Search Area

The boundary within which searching happens.

- P1: a circle around the primary reference point, with a radius. Additional reference points (§4.3) are shown on the map and can anchor tasks, but do not change the search area.
- P3: search areas derived from multiple typed reference points, hand-drawn polygons, sectors, and suggested areas based on lost-person behavior statistics.

### 4.5 Task

A unit of work assigned by C2.

- **Type:** area scan, route scan, point check, or general (open list).
- **Geometry:** area, line, point, or none.
- **Parameters:** instructions text and sweep width (P1); search type and terrain-aware parameters (P3).
- **Assignees:** a team, individual searchers, or several of either.
- **Lifecycle:** Created → Assigned → Accepted (or Rejected) → In Progress → Reported (Completed / Partially Completed / Not Completed, with a reason) → Closed by C2.
- **Rejection** is always allowed; the task returns to the C2 queue.

### 4.6 Team

A group of searchers within one incident, with exactly one Team Leader. In P1 teams are formed per incident; permanent organizational teams are P3.

### 4.7 Telemetry Channels

| Channel      | Content                                                                                                        | Behavior                                                                                                                                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Routine**  | Location samples, track, battery level, accuracy                                                               | Sampled and buffered on the device; uploaded in batches at a configurable interval to save battery. C2 shows "last updated X ago" per searcher. Sampling rate is also configurable (GNSS itself costs battery). |
| **Priority** | SOS, subject found, critical finding, battery critical; and C2 → field critical messages such as "stop search" | Sent immediately, bypassing the routine queue, with retries.                                                                                                                                                    |

Adaptive battery-saving modes are P3.

### 4.8 Coverage

- **Area coverage (on foot):** the track buffered by the sweep width.
- **Line coverage (vehicle, P3):** a line that marks a route as checked. It is shallow and is not counted as thorough area coverage.
- Coverage has a **type and depth** in the model from P1.
- Low-accuracy segments are shown distinctly; outliers (impossible jumps, poor reported accuracy) are filtered; segments above a speed threshold in on-foot mode are not counted and are flagged.
- Coverage is always presented as an **estimate**, not proof (vision C-2).

### 4.9 Searcher Participation States

| State            | Meaning                                                                        |
| ---------------- | ------------------------------------------------------------------------------ |
| Pending approval | Casual searcher requested to join (or Trained, for sensitive incidents in P3). |
| Awaiting team    | Casual searcher approved, not yet in a team with an active TL. Cannot scan.    |
| Joined           | In the incident, not scanning.                                                 |
| Scanning         | Actively scanning; telemetry flows.                                            |
| Paused           | Break or travel; telemetry stops, coverage not counted.                        |
| Checked out      | Ended participation and confirmed out of the field.                            |

Overlay statuses (shown alongside the state): **No comms**, **Lost contact**, **Battery critical**, **Probably battery depleted**, **In distress (SOS)**, **Low accuracy**.

The SRS adds the terminal states Removed and Rejected (FR-307).

### 4.10 Alert Levels in C2

| Level        | Behavior                                                                                                                                                           | Examples                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| **Critical** | Takes over the screen and requires acknowledgement. Who acknowledged and when is logged. All operators see it. Multiple critical alerts are queued; none are lost. | Subject found, critical finding, SOS                                               |
| **Warning**  | Stays in a side panel until handled                                                                                                                                | Lost contact, battery critical, team without a leader, unaccounted searcher at end |
| **Info**     | Transient side notification                                                                                                                                        | Searcher joined, task accepted                                                     |

All alerts are recorded in the event log.

### 4.11 Event Log

Chronological, **append-only**. Contains automatic system events and manual entries by the operator. Corrections are new entries, never edits. Exportable (OS-17).

---

## 5. Operational Scenarios

Each scenario lists its goal, actors, steps (tagged by phase), variations, and related degraded modes (Section 6).

### OS-01: Open an Incident

**Goal:** Start an incident fast; the first minutes matter most (research finding 5).
**Actors:** C2 Operator or IC.

1. A report of a missing person reaches the organization (outside the system). **[P1]**
2. The operator or IC opens a new incident with the **minimum required data**: incident name and one reference point. **[P1]**
3. The system creates the incident and its default search area (reference point + radius). **[P1]**
4. The operator adds one or more subject profiles (name, photo, age, description, clothing, circumstances, sensitive background). This may happen after the search has already started. **[P1]**
5. The operator sets incident type and sensitivity. **[P1]** Sensitivity-driven policies (restricting Casual joins, tighter visibility) are **[P3]**.
6. The organization calls out volunteers **outside the system** (phone, messaging). **[P1]** Call-out notifications from the system are **[P3]**.
7. The event log records the opening. **[P1]**
   **Variations:** add more reference points of different types manually **[P1]**; derive search areas from them and draw polygons **[P3]**; automatic task generation from subject addresses and locations, including periodic vehicle patrols of main routes **[P3]**.

### OS-02: Searcher Joins an Incident

**Goal:** Get a searcher into the incident and ready to transmit, with minimal friction.
**Actors:** Trained / Casual / TL-qualified searcher, C2 Operator, TL.

1. The searcher logs in to the mobile app and sees the list of active incidents. **[P1]**
2. The searcher selects an incident and requests to join. The app shows a notice that scan data is retained for debriefing. **[P1]**
3. The app runs a **readiness check**: **[P1]**
   - **Blocking:** precise background location permission missing, location services off, no GNSS fix, battery-optimization exemption missing (Android). The searcher sees what is missing and how to fix it. C2 does not see blocked attempts.
   - **Warning:** low battery. The searcher may join; both the searcher and C2 are notified.
4. Approval: Trained and TL-qualified searchers join automatically; Casual searchers wait for approval by C2 or a TL. **[P1]**
5. An approved Casual searcher enters "Awaiting team" until assigned to a team with an active TL (OS-03). **[P1]**
6. The searcher appears in the C2 searcher list with state and qualifications. **[P1]**
   **Variations:** C2 or TL invites a searcher directly to the incident **[P3]**; join by link or QR code **[P3]**; "en route" status, ETA, vehicle, and equipment at check-in **[P3]**.
   **Degraded modes:** DM-06.

### OS-03: Form Teams and Appoint Team Leaders

**Goal:** Organize searchers into supervised teams.
**Actors:** C2 Operator, TL, searchers.

1. C2 creates a team and appoints a TL-qualified searcher as its Team Leader. **[P1]**
2. C2 or the TL invites searchers to the team. **The searcher must accept** the invitation. **[P1]**
3. The TL approves Casual searchers who requested to join and adds them to the team. **[P1]**
4. Trained searchers may stay independent and work directly with C2. **[P1]**
5. C2 sees teams, their leaders, and members. **[P1]**
   **Variations:** permanent organizational teams **[P3]**; two teams working jointly on a task or area **[P3]**; automatic deputy TL **[P3]**.
   **Degraded modes:** DM-08.

### OS-04: Initial Tasking

**Goal:** Send searchers to the right places quickly.
**Actors:** C2 Operator, TL, searchers.

1. C2 creates a task: type, geometry (P1: area), sweep width, and instructions. **[P1]**
2. C2 assigns the task to a team, to independent searchers, or to several of these. **[P1]**
3. The TL assigns team members to the team's task. **[P1]** Splitting a task into sub-tasks is **[P3]**.
4. The assignee accepts or rejects (with an optional reason). A rejected task returns to the C2 queue. **[P1]**
5. The searcher sees everything needed to perform the task, within role permissions: task boundary, instructions, own track and coverage, and subject profile per tier. **[P1]**
6. A TL who needs a new task (for example, "check park X, he walks there") asks C2 by message **[P2]**; a structured task request is **[P3]**; a TL creating tasks directly is a permission grant **[P3]**.
   **Variations:** route and point tasks **[P3]**; search type and terrain-aware parameters **[P3]**; qualification-based matching (medical, firearm) **[P3]**.

### OS-05: Field Scanning

**Goal:** Record where the searcher actually searched, reliably and with minimal battery use.
**Actors:** Searcher (or simulated searcher), C2.

1. The searcher presses **Start scan**. Telemetry starts. **[P1]**
2. The device samples position and buffers it. Routine telemetry uploads in batches at the configured interval. Every report carries the device timestamp, accuracy, and battery level. **[P1]**
3. The searcher sees own track and coverage, task boundary, and indicators: connectivity ("no signal, data saved locally") and low GNSS accuracy. **[P1]**
4. The searcher presses **Pause** for travel or breaks (coverage not counted) and **Resume** to continue. **[P1]**
5. Moving above the speed threshold in on-foot mode marks the segment as not counted. **[P1]**
6. On task end, the searcher or TL reports the outcome (OS-04 lifecycle). **[P1]**
   **Variations:** vehicle scanning mode producing line coverage **[P3]**; adaptive battery modes **[P3]**.
   **Degraded modes:** DM-01 to DM-05, DM-11.

### OS-06: C2 Monitoring

**Goal:** Maintain a live, shared, trustworthy picture.
**Actors:** C2 Operator(s).

1. The 3D map shows searchers (with state, overlay status, and "last updated"), reference points, search area, tasks, and coverage. **[P1]**
2. Coverage layers: overall coverage, color by task, coverage % per task and per search area, always marked as an estimate. Raw-track toggle. **[P1]** Layers per searcher and per team, and a heat map of duplicate coverage, are **[P3]**.
3. Alerts appear at three levels (Section 4.10). **[P1]**
4. The operator adds manual entries to the event log at any time. **[P1]**
5. Several operators can work on the same incident; every change appears to all immediately. If an operator acts on stale state (for example, assigns a searcher someone just assigned), the action is rejected with an explanation ("already assigned by X a moment ago"). **[P1]**
6. An operator views one incident at a time and can switch; critical alerts from other incidents they belong to appear as an indicator. **[P1]**
   **Degraded modes:** DM-09, DM-10.

### OS-07: Commander Assessment and Decisions

**Goal:** Give the IC a high-level picture and the authority to act.
**Actors:** IC.

1. The IC uses the same C2 application with a commander-oriented view: coverage %, gaps, key findings, searcher status. **[P1]**
2. The IC decides on priorities, area expansion, refocusing after a verified finding, stopping the search, and closure. **[P1]**
3. The IC verifies critical reports (OS-10, OS-12). **[P1]**
   **Variations:** commander on a mobile device, moving between key locations and acting from there **[P3]**.

### OS-08: Re-tasking During the Search

**Goal:** Adapt the plan as the situation changes.
**Actors:** C2 Operator, TL.

1. C2 reassigns searchers or teams, changes task parameters, or creates new tasks (for example, around a new reference point). **[P1]**
2. Tasks returned by rejection, departure, or a partial outcome appear in the C2 queue for reassignment. **[P1]**
3. The TL reassigns members within the team's task. **[P1]**
4. Affected searchers see the change immediately (on next sync if offline). **[P1]**

### OS-09: Communication (Chat and Broadcast)

**Goal:** Keep everyone coordinated without leaving the app.
**Actors:** All.

1. C2 broadcasts a message to everyone or to a specific team. **[P2]**
2. Each team has a team chat. **[P2]**
3. Each searcher can message their own TL directly. **[P2]**
4. Anyone can message C2 directly at any time. **[P2]**
5. Messages are text plus optional location. **[P2]** Photos and voice messages are **[P3]**.
6. Critical C2 broadcasts (for example, "stop search, return to assembly point") use the priority channel. **[P1]**
   **Variations:** C2 mutes or blocks a user who floods the chat **[P3]**.

### OS-10: Field Reports and Findings

**Goal:** Get information from the field to decision-makers, fast for critical items.
**Actors:** Searchers, TL, C2, IC.

1. **Critical one-tap actions** (SOS, subject found, critical finding) are sent immediately with location and time, with no form. Activation uses press-and-hold or slide to prevent pocket triggers. Details can be added afterwards. A "false alarm" cancel is available and logged. **[P1]**
2. Report types: subject found, SOS, finding (text + location), hazard, general update. **[P1]** for the one-tap critical types; **[P2]** for finding lifecycle, hazard, and general update. Requests (water, backup, task) are sent via chat in P2 and become a report type in **[P3]**. Photos are **[P3]**.
3. **Finding lifecycle:** New → Under review → Verified or Rejected (with reason, for example "family confirmed it is not his"). The reporter may mark a finding critical; C2 may upgrade or downgrade it. **[P2]**
4. A verified finding may become a **new reference point**, and C2 refocuses tasks and teams around it. **[P2]**
5. **SOS (searcher in distress):** critical alert at C2 and the searcher's TL, with location. The searcher is marked "In distress" until C2 resolves it; the resolution is logged. **[P1]** Fall detection, escalation to emergency services, and alerting nearby searchers are **[P3]**.

### OS-11: Searcher Ends Participation

**Goal:** Let anyone leave at any time, while keeping accountability and task state accurate.
**Actors:** Searcher, C2, TL.

1. The searcher presses **End participation** at any time. Volunteers owe nothing; professional teams may have overriding duties. **[P1]**
2. End participation is the **check-out**: it confirms the searcher has left the field. Telemetry stops. **[P1]**
3. The app offers an optional one-tap outcome for the current task (completed / partial / not done), which can be skipped. **[P1]**
4. If skipped and the searcher was the last assignee, the task returns to C2 as "Partial: assignee left", with the computed coverage. **[P1]**
5. C2 may also release a searcher from the incident. **[P1]**

### OS-12: Subject Found

**Goal:** Verify fast, stop the search safely, and protect sensitive information.
**Actors:** Reporting searcher, C2, IC, TLs.

1. A searcher sends a one-tap **Subject found** report (priority channel). **[P1]**
2. The report goes **only** to C2, the IC, and Team Leaders (a permission-defined senior group), as a critical alert. It is **not** sent to all volunteers. **[P1]**
3. The senior group verifies the report. **[P1]**
4. If there are several subjects, the search continues for the others; the found subject is marked resolved. **[P1]**
5. When the search ends, the IC ends the search and the incident enters **Demobilizing**. C2 broadcasts to all: "Search ended, return to the assembly point", **without details**. **[P1]**
6. All tasks are closed or suspended. **[P1]**
7. Telemetry **continues** until each searcher checks out (searcher safety and accountability). **[P1]**

### OS-13: Close an Incident

**Goal:** End the incident with every searcher accounted for.
**Actors:** IC (C2 Operator supports; closure is reserved for the IC per SRS FR-213).

1. C2 sees the list of searchers who have not checked out; they also appear to their TL. **[P1]**
2. C2 and TLs contact them and confirm they are safe. **[P1]**
3. The incident **cannot be closed** while searchers are unaccounted for, unless the IC explicitly overrides with a reason (logged). **[P1]**
4. The IC closes the incident with an outcome: found alive, found deceased, stopped without finding, false alarm, exercise, other. **[P1]**
5. Data is retained (Section 3.7). **[P1]** Pseudonymization after a retention period is **[P3]**.
   **Variations:** suspend and resume (multi-day search), reopen a closed incident **[P3]**.
   **Degraded modes:** DM-12.

### OS-14: Remove or Block a User

**Goal:** Stop a problematic participant immediately.
**Actors:** C2 Operator, System Administrator.

1. **Remove from incident** (C2): the searcher loses access to the incident immediately. **[P1]**
2. **Block in system** (Administrator): the user cannot log in or join any incident. **[P1]**
3. Data already collected is retained. The user receives a general notice without details. **[P1]**
4. A removal by C2 with a reason is flagged to the Administrator for review **[P3]**.

### OS-15: Incident-Wide Disconnect (Kill-Switch)

**Goal:** Immediately cut field access to incident information, for example when criminal suspicion arises (research finding 7).
**Actors:** C2 at senior permission level (IC).

1. The IC triggers the disconnect. **[P1]**
2. All field devices immediately lose access to incident data (subject profile, map layers, chat), and cached incident data is removed from devices. **[P1]**
3. Searchers receive a basic message stating the general reason for stopping, without confidential details. **[P1]**
4. **Location telemetry continues** until each searcher checks out (searcher safety). **[P1]**
5. The action is logged. **[P1]**
6. Restoring access to selected participants **[P3]**.

### OS-16: Exercise or Demo with Simulated Searchers

**Goal:** Develop, test, demonstrate, and train without real incidents. The main v1 use case.
**Actors:** Exercise Controller, C2, simulated and real searchers.

1. The Exercise Controller creates an incident in **Exercise** mode with fictional subjects. **[P1]**
2. A prominent "EXERCISE" banner appears on every C2 and mobile screen of that incident. **[P1]**
3. The controller launches simulated searchers; real phones may join the same incident alongside them. **[P1]**
4. The exercise runs through the normal scenarios (OS-01 to OS-13). **[P1]**
5. Fault injection (comms loss, battery depletion, simulated SOS, GNSS degradation) **[P3]**.

### OS-17: Export

**Goal:** Support debriefing and system improvement.
**Actors:** C2.

1. C2 exports tracks and coverage (GPX, GeoJSON) and the event log (CSV). **[P2]**
2. An **anonymized** export option removes names and identifiers. **[P2]**
3. Export is restricted to C2 and is recorded in the event log. **[P2]**

---

## 6. Degraded and Failure Modes

| ID    | Situation                                      | Field behavior                                                                                                                                                                                             | C2 behavior                                                                                                                                                                                                                                       | Phase   |
| ----- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| DM-01 | **Short connectivity loss**                    | Keeps sampling and buffering; shows "no signal, data saved". Priority messages retry until delivered.                                                                                                      | Searcher becomes **No comms** after threshold T1 (configurable per incident; T1 > routine upload interval). On reconnect, buffered data arrives and coverage is back-filled.                                                                      | P1      |
| DM-02 | **Prolonged silence**                          | —                                                                                                                                                                                                          | After T2, **Lost contact** (warning alert). Shows last known position and phone number. The searcher is **never removed automatically**; removal is a C2 decision. TL confirms "OK, with me", escalation, and direct contact are P3.              | P1 / P3 |
| DM-03 | **Low / critical battery**                     | Every report carries battery level. Low battery warns the searcher; at the critical threshold, a priority "battery critical" message is sent. The searcher keeps transmitting until the device shuts down. | Warning alert. If silence follows a battery-critical message, the searcher is classified **Probably battery depleted**, not an unexplained disappearance.                                                                                         | P1      |
| DM-04 | **Poor GNSS accuracy / jumps**                 | Low-accuracy indicator to the searcher.                                                                                                                                                                    | Low-accuracy segments shown distinctly; outliers filtered. Thresholds configurable.                                                                                                                                                               | P1      |
| DM-05 | **OS stops background tracking**               | Prevented as far as possible by the readiness check (battery-optimization exemption, background permission).                                                                                               | Appears as No comms / Lost contact (DM-01, DM-02).                                                                                                                                                                                                | P1      |
| DM-06 | **Readiness check fails at join**              | Blocking items prevent joining, with fix instructions.                                                                                                                                                     | Not visible to C2.                                                                                                                                                                                                                                | P1      |
| DM-07 | **Accidental critical action**                 | Press-and-hold or slide activation; "false alarm" cancel after sending.                                                                                                                                    | Cancellation logged; alert resolved.                                                                                                                                                                                                              | P1      |
| DM-08 | **Team Leader lost** (left, battery, no comms) | The team **keeps working**.                                                                                                                                                                                | Warning "team without a leader". C2 appoints a replacement from qualified members or supervises directly. Automatic deputy P3.                                                                                                                    | P1 / P3 |
| DM-09 | **Concurrent operator conflict**               | —                                                                                                                                                                                                          | Stale action rejected with explanation (OS-06).                                                                                                                                                                                                   | P1      |
| DM-10 | **Several critical alerts at once**            | —                                                                                                                                                                                                          | Queued; each requires acknowledgement; none lost.                                                                                                                                                                                                 | P1      |
| DM-11 | **Forgot to pause while driving**              | —                                                                                                                                                                                                          | Segments above the speed threshold are not counted and are flagged.                                                                                                                                                                               | P1      |
| DM-12 | **Unaccounted searcher at end**                | —                                                                                                                                                                                                          | Incident cannot close without override. C2 and TL attempt contact; if unreachable, C2 hands all known details (last position, track, phone, team) to security forces (manual in P1; handover package and "open incident for the searcher" in P3). | P1 / P3 |
| DM-13 | **Device clock wrong**                         | Device timestamp still sent.                                                                                                                                                                               | Server records receive time too; large skew is flagged. Out-of-order and delayed reports are accepted (vision C-6).                                                                                                                               | P1      |
| DM-14 | **Backend or C2 unavailable**                  | Devices keep buffering routine telemetry and retrying priority messages.                                                                                                                                   | On recovery, data is ingested in device-time order. Local C2 server and mesh fallback are P3. _(Assumption; see OQ-08.)_                                                                                                                          | P1 / P3 |

---

## 7. Future Direction

Beyond the items tagged [P3] above, the long-term direction is listed in vision §9.3 (additional location sources, difficult terrain, advanced coverage and POD/POA, planning support and AI, interoperability, multi-organization, and more). These are not detailed here; each will be described when it is promoted.

One direction is worth stating here because it shapes current concepts: **automatic task generation**. When a subject is defined with addresses and locations, the system will propose tasks automatically: targeted scans of specific places and periodic vehicle patrols of main routes. The Reference Point, Task, and Coverage-type concepts in Section 4 are designed to support this.

---

## 8. Phase Mapping

| Capability                                                                       | P1 Core | P2 Early | P3 Later |
| -------------------------------------------------------------------------------- | ------- | -------- | -------- |
| Incident open/close, minimal open, type, sensitivity field                       | ✔      |          |          |
| Demobilizing sub-status ("search ended")                                         | ✔      |          |          |
| Multiple subjects per incident                                                   | ✔      |          |          |
| Primary reference point + radius search area; manual additional reference points | ✔      |          |          |
| Search areas from multiple reference points, polygons, sectors, suggested areas  |         |          | ✔       |
| Sensitivity-driven policies                                                      |         |          | ✔       |
| Call-out notifications from the system                                           |         |          | ✔       |
| Join by request; Trained auto-approve, Casual approval                           | ✔      |          |          |
| Readiness check (blocking / warning)                                             | ✔      |          |          |
| Join by invitation, QR or link; en-route status, ETA, equipment                  |         |          | ✔       |
| Teams per incident, TL appointment, invite + accept                              | ✔      |          |          |
| Permanent teams, joint teams, automatic deputy TL                                |         |          | ✔       |
| Permission-based roles (fixed bundles)                                           | ✔      |          |          |
| Permission editing UI                                                            |         |          | ✔       |
| Qualification tags (TL-qualified, medical, firearm), C2 filter                   | ✔      |          |          |
| Qualification-based task matching                                                |         |          | ✔       |
| Area tasks, team/individual/multiple assignees, accept/reject, outcome reporting | ✔      |          |          |
| Route and point tasks, sub-tasks, search types, terrain-aware parameters         |         |          | ✔       |
| Structured task requests; TL creates tasks                                       |         |          | ✔       |
| Start/pause/end scan; on-foot area coverage; speed filter; accuracy indicator    | ✔      |          |          |
| Vehicle mode (line coverage)                                                     |         |          | ✔       |
| Routine (batched) and priority telemetry channels                                | ✔      |          |          |
| Adaptive battery modes                                                           |         |          | ✔       |
| 3D map, searcher states, coverage overall/per task, coverage %                   | ✔      |          |          |
| Per-searcher/per-team layers, duplicate-coverage heat map                        |         |          | ✔       |
| Three alert levels; event log (auto + manual, append-only)                       | ✔      |          |          |
| Multiple operators with conflict detection                                       | ✔      |          |          |
| Critical C2 broadcast via priority channel                                       | ✔      |          |          |
| Chat (broadcast, team, to TL, to C2), text + location                            |         | ✔       |          |
| Photos and voice in chat and reports; chat moderation                            |         |          | ✔       |
| One-tap SOS, subject found, critical finding                                     | ✔      |          |          |
| Finding lifecycle, verified finding → reference point, hazard, general update    |         | ✔       |          |
| SOS escalation, fall detection, nearby-searcher alert                            |         |          | ✔       |
| Check-out, accountability before closure, closure outcomes                       | ✔      |          |          |
| Handover package for unaccounted searcher                                        |         |          | ✔       |
| Suspend / resume / reopen incident                                               |         |          | ✔       |
| Remove from incident; system block                                               | ✔      |          |          |
| Incident-wide disconnect (telemetry continues)                                   | ✔      |          |          |
| Restore access after disconnect                                                  |         |          | ✔       |
| Exercise mode, banner, mixed simulated and real searchers                        | ✔      |          |          |
| Fault injection                                                                  |         |          | ✔       |
| Export (GPX, GeoJSON, CSV), anonymized export                                    |         | ✔       |          |
| Data retention                                                                   | ✔      |          |          |
| Pseudonymization after retention period                                          |         |          | ✔       |
| Hebrew + English, RTL, translation files                                         | ✔      |          |          |
| Mobile command view (IC acting from mobile)                                      |         |          | ✔       |

---

## 9. Open Questions

| ID    | Question                                                                                                                                                       | Raised in             | Status                                                            |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------- |
| OQ-01 | Should a Casual searcher be allowed to scan under direct C2 supervision when no TL is available?                                                               | OS-02, OS-03          | Assumed **No** for v1 (SRS A-SRS-11).                             |
| OQ-02 | Who replaces a lost Team Leader automatically (deputy rules)?                                                                                                  | DM-08                 | Open; P3. Manual replacement in P1 (SRS FR-314).                  |
| OQ-03 | Default values for T1, T2, routine upload interval, sampling rate, battery thresholds, speed threshold, and accuracy thresholds. To be set from field testing. | OS-05, DM-01 to DM-04 | Initial values in SRS NFR-402; calibration pending field testing. |
| OQ-04 | Final per-field visibility of the subject profile per role.                                                                                                    | §2.5                  | Initial mapping in SRS FR-1001 (configurable).                    |
| OQ-05 | Is a missing battery-optimization exemption always blocking, or a warning on some devices? (Assumed blocking.)                                                 | OS-02                 | Assumed **blocking** (SRS A-SRS-12).                              |
| OQ-06 | Retention period before pseudonymization, and the subject sensitive-data policy. Requires legal review before real use.                                        | §3.7                  | Open; legal review before real use (SRS OQ-S4).                   |
| OQ-07 | Is the disconnect reversible, and who may restore access?                                                                                                      | OS-15                 | Not reversible in P1 (SRS A-SRS-21); restore is P3.               |
| OQ-08 | Expected behavior and recovery when the backend is unavailable (DM-14 is an assumption).                                                                       | DM-14                 | Specified in SRS NFR-304.                                         |
| OQ-09 | Should a C2 removal from an incident automatically inform or affect the global user status?                                                                    | OS-14                 | Assumed **No** (SRS A-SRS-22); flag to administrator is P3.       |
| OQ-10 | Which roles beyond the senior group (if any) learn the outcome of a subject-found report?                                                                      | OS-12                 | None beyond the senior group (SRS FR-809).                        |
| OQ-11 | Field statistics (headcount, duration, area by terrain) are needed from practitioners to validate scale assumptions (research caveats).                        | §3                    | Open (SRS OQ-S6).                                                 |

---

## 10. Decisions Requiring ADRs

The following decisions in this document have architectural impact and are recorded as ADRs:

1. Permission-based authorization with global qualifications and incident-scoped appointments. _Recorded in ADR-0013._
2. Two telemetry message classes: routine (batched) and priority (immediate), in both directions. _Recorded in ADR-0014._
3. Optimistic concurrency for C2 operations (reject stale actions). _Recorded in ADR-0015._
4. Data model: incident with 1..N subjects; typed reference points; tasks with optional geometry; coverage with type and depth. _Recorded in ADR-0016._
5. Language-neutral backend; frontend localization through translation resource files. _Recorded in ADR-0017._

---

## 11. Glossary (additions to vision §16)

| Term                        | Meaning                                                                                                        |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **ConOps**                  | Concept of Operations: how the system is used in practice.                                                     |
| **IPP / PLS / LKP**         | Initial Planning Point / Point Last Seen / Last Known Position.                                                |
| **Reference point**         | A typed point that anchors the search area.                                                                    |
| **Primary reference point** | The reference point that the P1 search area is centered on.                                                    |
| **Subject**                 | A missing person within an incident.                                                                           |
| **Check-out**               | A searcher's confirmation of leaving the field; ends participation.                                            |
| **Demobilizing**            | Sub-status of an open incident after the search has ended, while searchers return and check out.               |
| **Safety tracking**         | Continued location collection, without coverage, during demobilization or after a disconnect, until check-out. |
| **Priority channel**        | Immediate, retried messaging for critical events.                                                              |
| **Kill-switch**             | Incident-wide disconnect of field access to incident data.                                                     |
| **Qualification**           | A global attribute of a user (Trained, TL-qualified, medical, and so on).                                      |
| **Appointment**             | An incident-scoped role assignment (for example, Team Leader of Team 2).                                       |
