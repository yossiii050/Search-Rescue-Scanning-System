# Software Requirements Specification (SRS)

| Field         | Value                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Document      | srs.md                                                                                                                                                  |
| Version       | 1.1                                                                                                                                                     |
| Status        | Approved by Product Owner (v1.0: 2026-11-25; v1.1: 2026-11-25)                                                                                          |
| Date          | 2026-11-25                                                                                                                                              |
| Product Owner | Yossi                                                                                                                                                   |
| Related       | `docs/vision.md` (v1.2), `docs/conops.md` (v1.2), `docs/research/2026-11-sar-research-conclusions.md`, `docs/architecture.md`, `docs/adr/`, `docs/icd/` |

### Change Log

| Version | Date       | Change                                                                                                                                                                                                       |
| ------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1.0     | 2026-11-25 | Baseline approved.                                                                                                                                                                                           |
| 1.1     | 2026-11-25 | Area 1 reference corrections COR-1 to COR-4 approved and applied (Section 9.1). Related-document versions updated. Open question OQ-S7 added (credential recovery channel for FR-118). No behavioral change. |

---

## 1. Introduction

### 1.1 Purpose

This document specifies **what** the system shall do: numbered, testable functional and non-functional requirements. It does not prescribe **how** (technologies, protocols, frameworks). Those decisions belong in `architecture.md` and `docs/adr/`.

### 1.2 Scope

- Full requirements (with acceptance criteria) are written for ConOps phases **P1** and **P2** only.
- **P3** capabilities remain in the ConOps phase mapping (conops §8) and become backlog epics. They are not specified here, except where a P3 capability requires an extension point now; such cases appear as MVP model requirements or extensibility NFRs.

### 1.3 Traceability Sources

Every requirement traces to at least one of:

- Vision goals and capabilities: `G-n`, `C-n`, vision sections (`vision §n`).
- ConOps scenarios, degraded modes, and concepts: `OS-nn` (step `.n`), `DM-nn`, `conops §n`.

---

## 2. Conventions

### 2.1 Requirement IDs

- Functional: `FR-<area><nn>`, in blocks of 100 per functional area (Area 1 = FR-101…FR-199, Area 10 = FR-1001…FR-1099).
- Non-functional: `NFR-<category><nn>`, in blocks of 100 per category.
- IDs are never reused or renumbered. A removed requirement is marked **Withdrawn**, with a reason.

### 2.2 Priority

| Priority            | Meaning                                                                    | ConOps phase |
| ------------------- | -------------------------------------------------------------------------- | ------------ |
| **MVP**             | Required for the first end-to-end flow                                     | P1           |
| **Early**           | Right after the core loop works                                            | P2           |
| **Later**           | Future epic; listed only when it creates an extension point now            | P3           |
| **Future-hardware** | Depends on dedicated location hardware (elevation, slope, higher accuracy) | —            |

### 2.3 Requirement Format

Each requirement has: ID, title, statement ("The system shall…"), priority, source, client (Mobile / C2 web / All / N/A), the guarding capability where applicable, and acceptance criteria (AC).

### 2.4 Capabilities

Every protected action names the capability that guards it (for example, `users.block`). Appendix A aggregates them into a role × capability matrix.

---

## 3. Functional Areas

| #   | Area                              | ID block | Main sources                                   | Status       |
| --- | --------------------------------- | -------- | ---------------------------------------------- | ------------ |
| 1   | Identity & Access                 | FR-1xx   | G-4, C-9, conops §2.3, OS-14                   | **Approved** |
| 2   | Incident & Subject Management     | FR-2xx   | G-2, C-7, OS-01, 07, 12, 13, 16, DM-12         | **Approved** |
| 3   | Participation & Teams             | FR-3xx   | G-3, OS-02, 03, 11, 14, DM-06, DM-08           | **Approved** |
| 4   | Tasking                           | FR-4xx   | G-2, OS-04, 08, 11                             | **Approved** |
| 5   | Location Sources & Telemetry      | FR-5xx   | C-3, C-4, C-6, OS-05, DM-01–05, 13, 14         | **Approved** |
| 6   | Coverage                          | FR-6xx   | G-1, C-2, conops §4.8, OS-05, 06, DM-04, DM-11 | **Approved** |
| 7   | C2 Situational Picture            | FR-7xx   | G-1, G-5, C-1, OS-06, 07, DM-09                | **Approved** |
| 8   | Alerts, Field Reports & Messaging | FR-8xx   | OS-09, 10, 12, DM-03, 07, 10                   | **Approved** |
| 9   | Event Log & Export                | FR-9xx   | C-8, conops §4.11, OS-17                       | **Approved** |
| 10  | Data Protection                   | FR-10xx  | G-4, OS-15, conops §2.5, §3.7                  | **Approved** |

Areas are organized by domain, not by client application. The client column on each requirement shows where it applies.

---

## 4. Functional Requirements

### 4.1 Area 1: Identity & Access (FR-1xx)

Removal from an incident (OS-14.1) and Team Leader appointment are specified in Area 3. This area defines the identity and authorization model those actions rely on.

---

**FR-101: User registration**
The system shall allow any person to create a user account by providing a display name, a mobile phone number, and login credentials.

- Priority: MVP · Source: C-9, G-3, vision §4 (Casual = registered user), OS-02.1, DM-02 (phone shown to C2), research finding 6 · Client: Mobile, C2 web
- AC:
  1. A new account has no qualifications and no global roles; its effective trust level is Casual.
  2. Registration with a login identifier that already exists is rejected with a reason code.
  3. Registration without a display name or phone number is rejected.
  4. The new account can log in immediately, without administrator approval.
     **FR-102: Login**
     The system shall authenticate users with their credentials before granting access to any functionality other than registration and credential recovery.
- Priority: MVP · Source: C-9, G-4 · Client: Mobile, C2 web
- AC:
  1. Valid credentials produce an authenticated session.
  2. Invalid credentials are rejected. The response does not reveal whether the identifier or the secret was wrong.
  3. A blocked user is rejected with a general "account blocked" notice and no further details.
  4. Every request without a valid session is rejected.
     **FR-103: Logout and active participation**
     The system shall let a user log out, and shall not let an active incident participant log out without first ending participation (check-out, FR-317).
- Priority: MVP · Source: OS-11, OS-13 (accountability) · Client: Mobile, C2 web
- AC:
  1. After logout, the previous session is rejected.
  2. A user in state Joined, Scanning, or Paused who tries to log out is prompted to end participation first; logout does not happen silently.
     **FR-104: Initial administrator**
     The system shall provide, on a fresh deployment, one System Administrator account defined by deployment configuration.
- Priority: MVP · Source: conops A-6 · Client: C2 web
- AC:
  1. On an empty deployment, the configured account can log in and assign global roles (FR-108).
     **FR-105: Capability-based authorization**
     The system shall guard every protected action by a named capability, and shall reject any action that the requesting user's effective capabilities do not include.
- Priority: MVP · Source: conops §2.3, G-4 · Client: All
- AC:
  1. An action without the required capability is rejected with a reason code.
  2. A rejected action makes no change to system state.
  3. Enforcement is server-side: an action sent directly, bypassing the UI, is also rejected.
  4. The UI hides or disables actions the user cannot perform.
     **FR-106: Roles as fixed capability bundles**
     The system shall define roles as named bundles of capabilities, set in deployment configuration and not editable at runtime.
- Priority: MVP · Source: conops §2.3 (bundles fixed in configuration in P1) · Client: N/A
- AC:
  1. Global role bundles exist for System Administrator, Incident Commander, C2 Operator, and Exercise Controller.
  2. An incident-scoped bundle exists for Team Leader.
  3. Trust-level bundles exist for Casual, Trained, and TL-qualified.
  4. A bundle can be changed only through configuration; no user-facing function edits bundles (an editing UI is P3).
     **FR-107: Effective capabilities**
     The system shall compute a user's effective capabilities as the union of the user's global role bundles, trust-level bundle, and active incident-scoped appointments.
- Priority: MVP · Source: conops §2.3 (one person, several roles), vision §4 · Client: N/A
- AC:
  1. A user holding both Incident Commander and C2 Operator can perform the actions of both roles.
  2. Revoking one role removes only the capabilities that no other source still grants.
     **FR-108: Global role assignment**
     The system shall allow a System Administrator to assign and revoke global roles for any user.
- Priority: MVP · Source: conops A-6, §2.3 · Capability: `users.roles.manage` · Client: C2 web
- AC:
  1. An assigned role takes effect on the user's next action, without the user logging in again.
  2. A revoked role stops granting its capabilities on the user's next action.
  3. The System Administrator role cannot be revoked from the last remaining administrator.
     **FR-109: Qualification catalog**
     The system shall maintain an open catalog of qualification tags, each with a sensitivity flag, which a System Administrator can extend.
- Priority: MVP · Source: conops §2.3 (open list), §2.5 (sensitive qualifications) · Capability: `qualifications.catalog.manage` · Client: C2 web
- AC:
  1. The initial catalog contains Trained, TL-qualified, Medical, and Firearm licence; Firearm licence is flagged sensitive.
  2. An administrator can add a new tag without a code change.
  3. Visibility of sensitive tags is governed by FR-1003.
     **FR-110: Qualification assignment**
     The system shall allow a System Administrator to assign and revoke qualification tags for any user.
- Priority: MVP · Source: conops A-6, §2.3 · Capability: `users.qualifications.manage` · Client: C2 web
- AC:
  1. A change takes effect on the user's next action.
  2. Revoking TL-qualified from a user who is currently an appointed Team Leader does not end the current appointment automatically; C2 receives a warning instead.
     **FR-111: Trust level derivation**
     The system shall derive each user's field trust level from their qualifications: Casual (neither Trained nor TL-qualified), Trained, or TL-qualified (implies Trained).
- Priority: MVP · Source: conops §2.4 · Client: N/A
- AC:
  1. A user with no qualifications is Casual.
  2. Adding Trained makes the user Trained.
  3. Adding TL-qualified makes the user TL-qualified, even without the Trained tag.
     **FR-112: Incident-scoped appointments**
     The system shall grant the capabilities of an incident-scoped appointment (for example, Team Leader of Team 2) only within that incident and scope, and shall revoke them when the appointment or the participation ends.
- Priority: MVP · Source: conops §2.3 · Client: N/A
- AC:
  1. A Team Leader of Team 2 cannot perform Team Leader actions on Team 3 or in another incident.
  2. After check-out, or after being replaced as Team Leader, the Team Leader capabilities stop working.
     **FR-113: Global block**
     The system shall allow a System Administrator to block and unblock a user. A blocked user cannot log in or join any incident, and the user's active sessions end immediately.
- Priority: MVP · Source: OS-14.2–3, OS-13, G-4 · Capability: `users.block` · Client: C2 web
- AC:
  1. Within the propagation time (NFR-104), every active session of the user is rejected.
  2. The user receives a general notice without details.
  3. Data already collected is retained.
  4. If the user is an active incident participant, they immediately lose access to all incident data, their telemetry stops, and they appear in the incident's accountability list as "Blocked: not checked out". The incident cannot close until they are accounted for or C2 overrides with a reason (FR-212, FR-213).
  5. Unblocking restores login. It does not restore any incident participation.
     **FR-114: User administration view**
     The system shall allow a System Administrator to list and search users, and to view each user's status (active / blocked), global roles, qualifications, and current incident.
- Priority: MVP · Source: conops A-6 · Capability: `users.view` · Client: C2 web
- AC:
  1. Searching by name or phone returns the matching users.
  2. Each result shows all the fields listed in the statement.
     **FR-115: Administrative audit trail**
     The system shall record every administrative change (role, qualification, block / unblock, catalog change, credential reset) with actor, target, time, and old and new values, in an append-only trail.
- Priority: MVP · Source: G-4, vision §8.1 (security from day one) · Capability: `audit.view` · Client: C2 web
- AC:
  1. Every action in FR-108, FR-109, FR-110, FR-113, and FR-117 produces an entry.
  2. No function edits or deletes an entry.
- Note: added in the SRS. The ConOps event log is incident-scoped, and administrative changes do not belong to any incident.
  **FR-116: Own profile**
  The system shall allow a user to view their own qualifications and roles, and to edit their display name and phone number.
- Priority: Early · Source: G-3 · Client: Mobile, C2 web
- AC:
  1. The user sees their own tags, including sensitive tags.
  2. A changed display name or phone number is saved and becomes visible to C2.
     **FR-117: Credential reset by administrator**
     The system shall allow a System Administrator to force a credential reset for a user.
- Priority: MVP · Source: conops A-6 · Capability: `users.credentials.reset` · Client: C2 web
- AC:
  1. After a reset, the old credentials are rejected.
  2. The user can set new credentials.
  3. The reset appears in the audit trail (FR-115).
     **FR-118: Self-service credential recovery**
     The system shall allow a user to recover access to their account without administrator involvement.
- Priority: Early · Source: G-3 · Client: Mobile, C2 web
- AC:
  1. A user who forgot their credentials completes recovery without an administrator.
  2. The old credentials are rejected after recovery.
     **FR-119: C2 access to incidents**
     The system shall give every user who holds the Incident Commander, C2 Operator, or Exercise Controller global role access to all incidents, according to that role's capabilities.
- Priority: MVP · Source: vision §5 (single organization), OS-06.6 · Client: C2 web
- AC:
  1. A user with the C2 Operator role sees and can act on every open incident without a per-incident assignment.
  2. A user without any of these roles sees no C2 functions.
- Note: per-incident staff assignment is a possible later extension and must not be precluded by the model.

---

### 4.2 Area 2: Incident & Subject Management (FR-2xx)

This area covers the incident itself, its subjects, reference points, search area, and lifecycle. The "search ended" broadcast is in Area 8, task closure in Area 4, per-role visibility of subject fields and data retention in Area 10, and simulated searchers in Area 5.

---

**FR-201: Open an incident with minimum data**
The system shall allow an authorized user to open an incident by providing only an incident name and one reference point location.

- Priority: MVP · Source: OS-01.2, OS-01.3, G-2, C-7, research finding 5 · Capability: `incidents.create` · Client: C2 web
- AC:
  1. The incident is created in state Open, with a unique identifier, a start time, and the default search area (FR-207).
  2. A request without a name or without a reference point location is rejected.
  3. All other incident fields can be completed after opening.
  4. The opening is recorded in the event log.
     **FR-202: Incident mode**
     The system shall assign every incident a mode, Exercise or Real, at creation. The mode cannot be changed afterwards, and deployment configuration determines which modes are allowed.
- Priority: MVP · Source: conops §3.1, vision §5, C-7 · Client: C2 web
- AC:
  1. With the v1 configuration, creating an incident in Real mode is rejected.
  2. No function changes the mode of an existing incident.
     **FR-203: Incident type and sensitivity**
     The system shall record an incident type, from an open configurable catalog, and a sensitivity level for every incident.
- Priority: MVP · Source: OS-01.5, conops §4.1 · Client: C2 web
- AC:
  1. The initial type catalog contains Adult, Child, Elderly/Dementia, and Other; a type can be added through configuration without a code change.
  2. The initial sensitivity levels are Standard (default) and Sensitive.
  3. In MVP the sensitivity level is recorded and displayed but drives no policy (sensitivity-driven policies are P3).
     **FR-204: Edit incident details**
     The system shall allow an authorized user to edit an open incident's name, type, and sensitivity level.
- Priority: MVP · Source: OS-01.4, OS-01.5, OS-07.2 · Capability: `incidents.edit` · Client: C2 web
- AC:
  1. Changes are visible to all C2 users of the incident within the propagation time (NFR-104).
  2. Each change is recorded in the event log with old and new values.
     **FR-205: Reference point model**
     The system shall represent each reference point with a type (from an open catalog), location, time, source, and confidence. One reference point of each incident is the **primary** reference point.
- Priority: MVP · Source: conops §4.3, conops §10 · Client: C2 web
- AC:
  1. The initial type catalog contains IPP, PLS, LKP, Family report, Verified finding, and Other; a type can be added through configuration.
  2. The reference point supplied at opening becomes the primary reference point, with type IPP by default.
  3. Only the location is mandatory; other attributes can be completed later.
     **FR-206: Manage reference points**
     The system shall allow an authorized user to add reference points to an open incident, and to edit or move them.
- Priority: MVP · Source: OS-08.1, OS-07.2, conops §4.3 · Capability: `incidents.refpoints.manage` · Client: C2 web
- AC:
  1. A reference point can be added with a type and a location; it is displayed on the map with its type.
  2. Moving the primary reference point moves the search area (FR-207).
  3. Existing tasks and recorded coverage are not changed by adding or moving a reference point.
  4. Every addition and change is recorded in the event log.
     **FR-207: Search area**
     The system shall define each incident's search area as a circle around the primary reference point, with a radius that an authorized user can change.
- Priority: MVP · Source: conops §4.4, OS-01.3 · Capability: `incidents.searcharea.edit` · Client: C2 web
- AC:
  1. A new incident gets a configurable default radius.
  2. A changed radius appears on every C2 view of the incident within the propagation time.
  3. Coverage % per search area (FR-608) is computed against the current circle.
  4. The incident model allows the search area to be replaced later by other geometries (polygons, sectors) without changing other incident data (extension point for P3).
     **FR-208: Subjects**
     The system shall allow an authorized user to add one or more subjects to an incident at any time while it is open, including after the search has started.
- Priority: MVP · Source: OS-01.4, conops §4.2, C-7 · Capability: `subjects.manage` · Client: C2 web
- AC:
  1. Profile fields: name, photo, age, general description, clothing, equipment, circumstances of disappearance, sensitive background (medical / mental), and contacts.
  2. All fields are optional except a display label ("Unknown" is acceptable).
  3. An incident can hold at least 5 subjects.
  4. The subject form shows a notice that only fictional data may be entered (v1).
     **FR-209: Edit subject profile**
     The system shall allow an authorized user to edit a subject's profile while the incident is open, and shall propagate the changes to every participant permitted to see the changed fields.
- Priority: MVP · Source: OS-01.4, OS-02.6, conops §2.5 · Capability: `subjects.manage` · Client: C2 web (edit); Mobile (view)
- AC:
  1. A changed field reaches permitted field devices on their next sync.
  2. The event log records which fields changed and who changed them, but **not** the values of sensitive fields.
     **FR-210: Resolve a subject**
     The system shall allow an authorized user to mark a subject as resolved, with an outcome (Found alive, Found deceased, Other with text). The search continues for subjects not yet resolved.
- Priority: MVP · Source: OS-12.3, OS-12.4, conops §4.2 · Capability: `subjects.resolve` · Client: C2 web
- AC:
  1. A resolved subject is shown as resolved on every C2 view.
  2. While other subjects remain unresolved, tasks and participation are unaffected.
  3. When the last subject is resolved, C2 is prompted to end the search (FR-211); the search is not ended automatically.
  4. The resolution is recorded in the event log.
     **FR-211: End search (demobilization)**
     The system shall allow an authorized user to end the search in an open incident. Ending the search closes or suspends all tasks, triggers the "search ended" critical broadcast, and puts the incident into the **Demobilizing** sub-status of the Open state. Location telemetry continues until each participant checks out.
- Priority: MVP · Source: OS-12.5, OS-12.6, OS-12.7, OS-07.2 · Capability: `incidents.endsearch` · Client: C2 web; Mobile (effect)
- AC:
  1. After the action, every task is Closed or Suspended (FR-412).
  2. The broadcast is sent through the priority channel without incident details (FR-811).
  3. New join requests and new tasks are rejected.
  4. Location from participants who have not checked out is still accepted and displayed (FR-515).
  5. The action is recorded in the event log.
     **FR-212: Accountability list**
     The system shall maintain, for every incident, a list of participants who have not checked out, including users removed or blocked without check-out. The list is visible to C2 for the whole incident and to each Team Leader for their own team.
- Priority: MVP · Source: OS-13.1, OS-13.2, DM-12, conops §4.9 · Capability: `accountability.view` · Client: C2 web, Mobile (TL)
- AC:
  1. A participant who checks out leaves the list within the propagation time.
  2. A removed or blocked user without check-out stays on the list until C2 marks them "accounted for" with a mandatory note.
  3. Each entry shows last known position, last update time, phone number, and team.
     **FR-213: Close an incident**
     The system shall allow an authorized user to close an incident with an outcome (Found alive, Found deceased, Stopped without finding, False alarm, Exercise, Other). Closing is rejected while the accountability list is not empty, unless an authorized user overrides with a mandatory reason.
- Priority: MVP · Source: OS-13.3, OS-13.4, DM-12, conops A-1 · Capability: `incidents.close`, `incidents.close.override` · Client: C2 web
- AC:
  1. A close attempt with a non-empty accountability list is rejected and lists the unaccounted participants.
  2. An override without a reason is rejected.
  3. The closure and any override are recorded in the event log with actor, outcome, and reason.
     **FR-214: Effects of closure**
     The system shall make a closed incident read-only, end all of its participations, and remove it from the field incident list. Delayed telemetry whose device timestamp precedes the closure time is still accepted.
- Priority: MVP · Source: OS-13.5, C-6, DM-01, DM-14 · Client: All
- AC:
  1. Any change to a closed incident is rejected.
  2. Field devices no longer show the incident.
  3. A buffered report with a device time earlier than the closure time is stored and included in coverage.
  4. A report with a device time later than the closure time is rejected and flagged.
     **FR-215: Concurrent incidents**
     The system shall support several incidents open at the same time, each with separate participants, tasks, coverage, and log.
- Priority: MVP · Source: vision §5, OS-06.6, conops §2.3 · Client: All
- AC:
  1. Two open incidents never share participants, tasks, coverage, or log entries.
  2. An action in one incident does not change the other.
     **FR-216: Incident list (C2)**
     The system shall show C2 users a list of incidents with name, identifier, mode, state, sub-status, start time, and number of active participants, filterable by state.
- Priority: MVP · Source: OS-06.6, G-2 · Capability: `incidents.view` · Client: C2 web
- AC:
  1. Open and closed incidents both appear; filtering by Open shows only open incidents.
  2. Selecting an incident opens its view.
     **FR-217: Exercise indication**
     The system shall show a prominent, persistent "EXERCISE" indication on every C2 and mobile screen that belongs to an incident in Exercise mode.
- Priority: MVP · Source: OS-16.2 · Client: C2 web, Mobile
- AC:
  1. Every screen of an Exercise incident shows the indication, and it cannot be dismissed.
  2. Screens not belonging to an incident (login, incident list) do not show it.

### 4.3 Area 3: Participation & Teams (FR-3xx)

This area covers how a user becomes, stays, and stops being a participant in an incident, and how participants are organized into teams.

---

**FR-301: Field incident list**
The system shall show a logged-in field user the list of open incidents they may join, with name, type, mode, and whether new joins are accepted.

- Priority: MVP · Source: OS-02.1, G-3 · Capability: `incidents.join` · Client: Mobile
- AC:
  1. Closed incidents are not listed.
  2. An incident in the Demobilizing sub-status, or after an incident-wide disconnect, is listed as not accepting joins.
  3. Exercise incidents are marked as such in the list.
     **FR-302: One incident at a time**
     The system shall allow a user to participate in at most one incident at a time.
- Priority: MVP · Source: conops §2.3 · Client: Mobile
- AC:
  1. A join request from a user with an active participation (any state other than Checked out, Removed, or Rejected) is rejected with a reason code.
     **FR-303: Join request with data notice**
     The system shall require a user to acknowledge a notice that their scan data is retained for debriefing before a join request is submitted.
- Priority: MVP · Source: OS-02.2, conops §3.7 · Capability: `incidents.join` · Client: Mobile
- AC:
  1. A join request cannot be submitted without the acknowledgement.
  2. The acknowledgement time is stored with the participation.
     **FR-304: Readiness check**
     The system shall run a readiness check on the field device before a join request is submitted and before scanning starts. Blocking items prevent the action and show fix instructions; warning items allow it and are reported.
- Priority: MVP · Source: OS-02.3, DM-05, DM-06, conops §3.4 · Client: Mobile
- AC:
  1. Blocking items: precise location permission including background access missing; location services off; no position fix; battery-optimization exemption missing (Android).
  2. Each blocking item shows the searcher what is missing and how to fix it.
  3. Attempts blocked by the readiness check are not sent to C2.
  4. Warning item: battery below the low-battery threshold. The searcher may proceed; both the searcher and C2 are notified (Warning alert, FR-805).
  5. If a blocking condition arises during participation (for example, permission revoked), the device alerts the searcher with fix instructions.
     **FR-305: Join approval by trust level**
     The system shall approve join requests from Trained and TL-qualified users automatically, and shall hold join requests from Casual users in Pending approval until a C2 user or a Team Leader of the incident approves or rejects them.
- Priority: MVP · Source: OS-02.4, OS-03.3, conops §2.4 · Capability: `participants.approve` · Client: C2 web, Mobile (TL)
- AC:
  1. A Trained or TL-qualified user's request results in state Joined without human action.
  2. A Casual user's request results in Pending approval and appears to C2 and to the incident's Team Leaders.
  3. Approval by C2 moves the Casual user to Awaiting team.
  4. Approval by a Team Leader moves the Casual user directly into that Team Leader's team (state Joined).
  5. Rejection (optional reason) ends the request in state Rejected, and the user is notified.
  6. The user may cancel a pending request.
     **FR-306: Awaiting team**
     The system shall keep an approved Casual participant who is not a member of a team in state Awaiting team, in which scanning is not allowed.
- Priority: MVP · Source: OS-02.5, conops §2.4, conops §4.9 · Client: Mobile, C2 web
- AC:
  1. A participant in Awaiting team cannot start scanning.
  2. The participant is notified when added to a team.
  3. C2 sees Awaiting-team participants as a distinct group.
     **FR-307: Participation state model**
     The system shall track each participation in one of the states Pending approval, Awaiting team, Joined, Scanning, Paused, Checked out, Removed, or Rejected, and shall allow only defined transitions.
- Priority: MVP · Source: conops §4.9 · Client: All
- AC:
  1. Allowed transitions: Pending approval → Awaiting team / Joined / Rejected; Awaiting team → Joined; Joined ↔ Scanning; Scanning ↔ Paused; any non-terminal state → Checked out or Removed.
  2. Any other transition is rejected.
  3. Checked out, Removed, and Rejected are terminal.
  4. Overlay statuses (No comms, Lost contact, Battery critical, Probably battery depleted, In distress, Low accuracy) are tracked separately from the state (FR-511, FR-512, FR-808).
     **FR-308: C2 participant list**
     The system shall show C2 users all participants of an incident with name, state, overlay statuses, trust level, qualifications, team, current task, battery level, and time since last update, filterable by state, team, and qualification.
- Priority: MVP · Source: OS-02.6, OS-06.1, conops §8 · Capability: `participants.view` · Client: C2 web
- AC:
  1. A new participant appears within the propagation time.
  2. Filtering by a qualification (for example, Medical) shows only participants holding it.
  3. Simulated participants are visibly marked as simulated.
     **FR-309: Create team and appoint Team Leader**
     The system shall allow C2 to create a team within an incident and to appoint a TL-qualified participant as its Team Leader. A team has at most one Team Leader at a time.
- Priority: MVP · Source: OS-03.1, conops §4.6, conops §2.3 · Capability: `teams.manage` · Client: C2 web
- AC:
  1. Appointing a participant who is not TL-qualified is rejected.
  2. Appointing a second Team Leader to a team replaces the first only through an explicit replacement action.
  3. The appointed Team Leader receives the incident-scoped Team Leader capabilities (FR-112).
     **FR-310: Team invitations**
     The system shall allow C2 or a team's Team Leader to invite participants to that team, and shall add the participant only after they accept.
- Priority: MVP · Source: OS-03.2 · Capability: `teams.invite` · Client: C2 web, Mobile
- AC:
  1. The invited participant sees the invitation and can accept or decline.
  2. On acceptance, the participant becomes a member; an Awaiting-team participant moves to Joined.
  3. On decline, the inviter is notified.
  4. A participant can be a member of at most one team.
     **FR-311: Casual searchers work in teams**
     The system shall allow a Casual participant to start scanning only while a member of a team.
- Priority: MVP · Source: conops §2.4, conops A-5, DM-08 · Client: Mobile
- AC:
  1. A Casual participant outside a team cannot start scanning.
  2. If the team's Team Leader is lost (DM-08), Casual members already in the team continue to work.
  3. A Casual participant who is Scanning or Paused cannot be removed from a team except by moving them to another team.
     **FR-312: Independent participants**
     The system shall allow Trained and TL-qualified participants to work without a team, directly under C2.
- Priority: MVP · Source: OS-03.4, conops §2.4 · Client: All
- AC:
  1. A Trained participant outside a team can start scanning and can be assigned tasks directly.
     **FR-313: Move participants between teams**
     The system shall allow C2 to move a participant from one team to another, or out of a team, subject to FR-311.
- Priority: MVP · Source: OS-08.1, OS-03 · Capability: `teams.manage` · Client: C2 web
- AC:
  1. The participant and both Team Leaders are notified.
  2. Coverage already recorded keeps its original team attribution.
     **FR-314: Team without a leader**
     The system shall detect a team whose Team Leader has checked out, been removed, or become Lost contact or Probably battery depleted, and shall let C2 appoint a replacement or mark the team as supervised directly by C2.
- Priority: MVP · Source: DM-08 · Capability: `teams.manage` · Client: C2 web
- AC:
  1. A Warning alert "team without a leader" is raised within the propagation time of the triggering event.
  2. Team members continue to work and their telemetry is unaffected.
  3. C2 can appoint a TL-qualified member as the new Team Leader, or mark the team "supervised by C2".
  4. The alert is resolved when either action is taken or the Team Leader's communication returns.
     **FR-315: Team overview in C2**
     The system shall show C2 every team with its Team Leader, members, members' states, and current task.
- Priority: MVP · Source: OS-03.5 · Capability: `participants.view` · Client: C2 web
- AC:
  1. Team membership changes appear within the propagation time.
     **FR-316: Team Leader field view**
     The system shall show a Team Leader, on the mobile app, their team members with state, overlay statuses, last position, and time since last update.
- Priority: MVP · Source: conops A-3, OS-03, OS-13.1 · Client: Mobile (TL)
- AC:
  1. The Team Leader sees only their own team's members.
  2. Pending Casual join requests appear to the Team Leader for approval (FR-305).
     **FR-317: End participation (check-out)**
     The system shall allow a participant to end participation at any time. Ending participation is the check-out: it confirms the participant has left the field and stops location collection.
- Priority: MVP · Source: OS-11.1, OS-11.2, OS-11.3, conops §4.9 · Client: Mobile
- AC:
  1. Check-out is available from every non-terminal state; in Pending approval it cancels the request.
  2. The app offers an optional one-tap outcome for the current task (Completed / Partially completed / Not completed), which can be skipped (FR-411).
  3. The check-out is sent through the priority channel; buffered routine telemetry is uploaded first.
  4. Until the server confirms the check-out, the device shows it as pending.
  5. After confirmation, the device collects no further location data for the incident.
     **FR-318: Release by C2**
     The system shall allow C2 to release a participant from the incident, which ends the participation as a check-out confirmed by C2.
- Priority: MVP · Source: OS-11.5 · Capability: `participants.release` · Client: C2 web
- AC:
  1. The participant is notified and their state becomes Checked out.
  2. The release, with the releasing user, is recorded in the event log.
     **FR-319: Remove from incident**
     The system shall allow C2 to remove a participant from an incident. The removed user immediately loses access to the incident, receives a general notice without details, and cannot rejoin the same incident.
- Priority: MVP · Source: OS-14.1, OS-14.3 · Capability: `participants.remove` · Client: C2 web
- AC:
  1. Within the propagation time, the user's access to all incident data is rejected and cached incident data is removed from the device (FR-1009).
  2. Location collection stops.
  3. The user stays on the accountability list until accounted for (FR-212).
  4. Data already collected is retained.
  5. A later join request by the same user for the same incident is rejected.
     **FR-320: Rejoin after check-out**
     The system shall allow a checked-out participant to request to join the same incident again, as a new participation subject to the normal approval rules.
- Priority: MVP · Source: OS-11.1, OS-02 · Capability: `incidents.join` · Client: Mobile
- AC:
  1. The new participation follows FR-303 to FR-305.
  2. Tracks and coverage from both participations are attributed to the same user.

### 4.4 Area 4: Tasking (FR-4xx)

A task is a unit of work assigned by C2 (conops §4.5). An **assignment** links a task to one assignee (a team or an individual participant); a task may have several assignments.

---

**FR-401: Create an area task**
The system shall allow C2 to create an area-scan task with a name, an area geometry drawn on the map, a sweep width, and instruction text.

- Priority: MVP · Source: OS-04.1, conops §4.5, G-2 · Capability: `tasks.manage` · Client: C2 web
- AC:
  1. An invalid area (self-intersecting or zero area) is rejected.
  2. The sweep width defaults to the incident default and must be within the configured allowed range.
  3. A task area that extends beyond the search area is accepted, with a warning.
  4. The new task appears in state Created in the task queue (FR-409).
     **FR-402: Task model extensibility**
     The system shall represent each task with a type from an open catalog and an optional geometry (area, line, point, or none), so that route, point, and general tasks can be added without changing the task model.
- Priority: MVP · Source: conops §4.5, conops §7, conops §10 · Client: N/A
- AC:
  1. In MVP, only the Area scan type with area geometry can be created through the UI.
  2. The data model and interface contracts accept the other geometry kinds (verified by contract tests).
     **FR-403: Assign a task**
     The system shall allow C2 to assign a task to one or more assignees, each being a team or an independent (Trained or TL-qualified) participant.
- Priority: MVP · Source: OS-04.2, conops §4.5 · Capability: `tasks.manage` · Client: C2 web
- AC:
  1. Assigning a task directly to a Casual participant is rejected; Casual participants receive tasks through their Team Leader (FR-405).
  2. A participant or team can hold at most one active (Accepted or In progress) assignment at a time; a new assignment is offered as pending until the current one ends.
  3. Assigning an assignee that was assigned by another C2 user a moment earlier is rejected as stale (FR-709).
  4. The task state becomes Assigned.
     **FR-404: Accept or reject an assignment**
     The system shall allow the assignee (the Team Leader for a team, or the individual participant) to accept or reject an assignment, with an optional reason.
- Priority: MVP · Source: OS-04.4, conops §4.5 · Capability: `tasks.respond` · Client: Mobile
- AC:
  1. Acceptance changes the assignment to Accepted and notifies C2 (Info).
  2. Rejection is always allowed; the assignment ends, C2 is notified with the reason, and the task returns to the queue if no other assignment is active.
     **FR-405: Team Leader distributes the team's task**
     The system shall allow a Team Leader to assign members of their team to the team's accepted task.
- Priority: MVP · Source: OS-04.3, OS-08.3 · Capability: `tasks.distribute` · Client: Mobile (TL)
- AC:
  1. Assigned members see the task (FR-406).
  2. The Team Leader can reassign members within the task at any time.
  3. Splitting a task into sub-tasks is not provided (P3).
     **FR-406: Field task view**
     The system shall show each assigned searcher the task area, instructions, sweep width, their own track and coverage, and the subject profile fields permitted for their tier.
- Priority: MVP · Source: OS-04.5, OS-05.3, conops §2.5 · Client: Mobile
- AC:
  1. The task area is shown on the device map together with the searcher's own position.
  2. Subject fields follow FR-1001.
     **FR-407: Task lifecycle**
     The system shall track each task through the states Created, Assigned, Accepted, In progress, Reported, Closed, and Suspended, with the transitions defined in conops §4.5.
- Priority: MVP · Source: conops §4.5, OS-04, OS-12.6 · Client: All
- AC:
  1. A task becomes In progress when an assigned searcher starts scanning while assigned to it.
  2. A task becomes Reported when every active assignment has reported an outcome or ended.
  3. Only C2 can move a task to Closed or Suspended.
  4. Any other transition is rejected.
     **FR-408: Report task outcome**
     The system shall allow the assignee or their Team Leader to report a task outcome of Completed, Partially completed, or Not completed.
- Priority: MVP · Source: OS-05.6, OS-04, conops §4.5 · Capability: `tasks.respond` · Client: Mobile
- AC:
  1. A reason is mandatory for Partially completed and Not completed.
  2. The report automatically includes the task's coverage % at the time of reporting (FR-608).
  3. C2 receives an Info notification.
     **FR-409: C2 task queue**
     The system shall present C2 with a queue of tasks that need attention: unassigned, rejected, returned (assignee left or partial outcome), and reported awaiting closure.
- Priority: MVP · Source: OS-08.2, OS-04.4, OS-11.4 · Capability: `tasks.manage` · Client: C2 web
- AC:
  1. Each queued task shows the reason it is in the queue and the time it entered.
  2. A task leaves the queue when assigned, closed, or suspended.
     **FR-410: Re-tasking**
     The system shall allow C2 to reassign tasks and to change the area, sweep width, and instructions of an active task.
- Priority: MVP · Source: OS-08.1, OS-08.4 · Capability: `tasks.manage` · Client: C2 web, Mobile (effect)
- AC:
  1. Affected searchers see the change within the propagation time when connected, and on next sync when offline.
  2. Coverage already recorded is not changed (see FR-612 for sweep width).
  3. Each change is recorded in the event log.
     **FR-411: Assignee leaves without outcome**
     The system shall return a task to the C2 queue as "Partial: assignee left", with its computed coverage, when its last active assignee ends participation or is removed without reporting an outcome.
- Priority: MVP · Source: OS-11.4 · Client: C2 web
- AC:
  1. The task appears in the queue with reason "assignee left" and the current coverage %.
     **FR-412: Close or suspend tasks**
     The system shall allow C2 to close a reported task, and to suspend any task. Ending the search (FR-211) closes or suspends all tasks at once.
- Priority: MVP · Source: OS-12.6, conops §4.5 · Capability: `tasks.manage` · Client: C2 web
- AC:
  1. A closed or suspended task accepts no new assignments.
  2. Assigned searchers are notified.
  3. Coverage recorded for the task remains visible.

### 4.5 Area 5: Location Sources & Telemetry (FR-5xx)

The exact telemetry field list is finalized after the knowledge-prerequisite task on the telemetry data model (vision §14). FR-502 defines the minimum the system shall handle.

---

**FR-501: Location source abstraction**
The system shall accept location data from any location source type (phone, simulator, and future hardware) through one common location report contract, and shall process reports identically regardless of source type.

- Priority: MVP · Source: C-3, vision §8.2, conops §3.4, conops A-8 · Client: All
- AC:
  1. Phone and simulator sources produce reports in the same contract.
  2. Two identical report sequences from different source types produce identical coverage, map display, and statuses.
  3. Every report identifies its source type.
     **FR-502: Location report content**
     The system shall require each location report to carry the participation identifier, source type, a per-source sequence number, device timestamp, latitude, longitude, and horizontal accuracy, and shall accept optional altitude, vertical accuracy, speed, heading, and battery level. The server shall record the receive time of every report.
- Priority: MVP · Source: C-6, OS-05.2, DM-03, DM-13 · Client: All
- AC:
  1. A report missing a mandatory field is rejected with a reason code.
  2. A report without optional fields is accepted.
  3. Every stored report has both device time and server receive time.
     **FR-503: Start, pause, and resume scanning**
     The system shall let a participant start scanning, pause, and resume. Location is collected and coverage is counted only while Scanning.
- Priority: MVP · Source: OS-05.1, OS-05.4, conops §4.9 · Capability: `scan.operate` · Client: Mobile
- AC:
  1. Start scan is allowed only from Joined, after the readiness check passes (FR-304) and subject to FR-311.
  2. Pause stops routine location collection; Resume restarts it.
  3. The priority channel remains available while Paused (for example, SOS).
  4. C2 sees each state change within the propagation time.
     **FR-504: Sampling and routine upload**
     The system shall sample position at a configurable sampling interval and upload routine telemetry in batches at a configurable upload interval. Both values are set per incident.
- Priority: MVP · Source: OS-05.2, conops §4.7 · Capability: `incidents.settings.edit` (to change the values) · Client: Mobile, C2 web
- AC:
  1. A change to the incident values takes effect on field devices at their next sync.
  2. Each uploaded batch contains all samples since the previous successful upload.
     **FR-505: On-device buffering**
     The system shall keep sampling and storing reports on the device while it cannot reach the server, and shall upload them in order once connectivity returns.
- Priority: MVP · Source: C-6, DM-01, DM-14, conops §3.3 · Client: Mobile
- AC:
  1. During connectivity loss, the searcher sees an indication that data is being saved locally.
  2. After reconnection, all buffered reports are uploaded (capacity per NFR-301).
  3. Buffered data survives an app restart.
     **FR-506: Delayed, duplicate, and out-of-order reports**
     The system shall accept reports that arrive late or out of order, shall order processing by device time, and shall discard duplicates.
- Priority: MVP · Source: C-6, DM-01, DM-14, vision §8.2 · Client: N/A
- AC:
  1. A report delivered twice is stored once.
  2. A report arriving after later reports from the same source is inserted in device-time order, and coverage is updated (FR-607).
     **FR-507: Device clock skew**
     The system shall compare device time with server receive time, and shall flag a source whose skew exceeds a configurable threshold, while still accepting its reports.
- Priority: MVP · Source: DM-13 · Client: C2 web
- AC:
  1. A source with skew above the threshold is flagged on its participant in C2.
  2. Its reports are stored and processed.
     **FR-508: Priority channel, field to C2**
     The system shall send the critical field events SOS, Subject found, Critical finding, Battery critical, and Check-out immediately, bypassing the routine queue, with retries until the server confirms receipt. Each event carries the current location and device time.
- Priority: MVP · Source: conops §4.7, OS-10.1, DM-01, DM-03 · Client: Mobile
- AC:
  1. A priority event is sent without waiting for the routine upload interval.
  2. When offline, it is retried until confirmed, including after an app restart.
  3. The sender sees whether it has been delivered.
     **FR-509: Priority channel, C2 to field**
     The system shall deliver critical C2-to-field messages (critical broadcast, incident-wide disconnect, removal) immediately to connected devices, queue them for disconnected devices, and show C2 the delivery and acknowledgement status per recipient.
- Priority: MVP · Source: conops §4.7, OS-09.6, OS-15.2 · Client: C2 web, Mobile
- AC:
  1. A connected device receives the message within NFR-103.
  2. A device that reconnects receives pending critical messages before any other incident data.
  3. C2 sees per recipient: pending, delivered, or acknowledged.
     **FR-510: Battery reporting**
     The system shall include battery level in reports, warn the searcher locally at a configurable low threshold, and send a Battery critical priority event at a configurable critical threshold. The device keeps transmitting until it shuts down.
- Priority: MVP · Source: DM-03, conops §4.7 · Client: Mobile, C2 web
- AC:
  1. Crossing the low threshold shows a local warning.
  2. Crossing the critical threshold sends one Battery critical event and raises a Warning alert at C2.
     **FR-511: Communication status**
     The system shall classify each participant's communication status from the server receive time of their latest data: **No comms** after T1, **Lost contact** after T2 (T1 and T2 configurable per incident, T1 greater than the upload interval), and **Probably battery depleted** when silence follows a Battery critical event. The system shall never remove a participant automatically.
- Priority: MVP · Source: DM-01, DM-02, DM-03, conops §4.7 · Client: C2 web, Mobile (TL)
- AC:
  1. With no data for longer than T1, the participant shows No comms.
  2. After T2, the status is Lost contact and a Warning alert is raised showing last known position and phone number.
  3. Silence after a Battery critical event is classified as Probably battery depleted instead of Lost contact.
  4. Arrival of new data clears the status.
  5. Time since last update is shown for every participant.
     **FR-512: Position accuracy indication**
     The system shall indicate to the searcher when the device's reported horizontal accuracy is worse than a configurable threshold, and shall show the Low accuracy overlay status in C2.
- Priority: MVP · Source: OS-05.3, DM-04 · Client: Mobile, C2 web
- AC:
  1. The indication appears and clears as the reported accuracy crosses the threshold.
     **FR-513: Simulated searchers**
     The system shall allow an Exercise Controller to launch, configure, and stop simulated searchers in an Exercise incident. Each simulated searcher is a participant that produces location reports through the common contract (FR-501).
- Priority: MVP · Source: C-4, OS-16.3, conops A-7, conops A-8 · Capability: `simulation.manage` · Client: C2 web
- AC:
  1. Launching simulated searchers in a Real incident is rejected.
  2. Each simulated searcher has a configurable movement pattern (a drawn path, or a random walk within an area), speed, and sampling interval.
  3. Simulated searchers join as Trained participants and can be added to teams and assigned tasks.
  4. At least 50 simulated searchers can run in one incident (NFR-201).
  5. Simulated searchers are marked as simulated in C2.
     **FR-514: Simulated searcher sweeps an assigned task**
     The system shall allow a simulated searcher assigned to an area task to sweep the task area automatically, in lanes spaced by the task's sweep width.
- Priority: Early · Source: C-4, OS-16.4 · Capability: `simulation.manage` · Client: C2 web
- AC:
  1. A simulated searcher assigned to a task produces a track that covers the task area, and coverage % rises toward 100%.
     **FR-515: Time-boxed location collection**
     The system shall collect location only while a participant is Scanning, or while **safety tracking** is in effect (incident in Demobilizing, or after an incident-wide disconnect) until the participant checks out. No location is collected after check-out, removal, or incident closure.
- Priority: MVP · Source: conops §3.7, OS-12.7, OS-15.4, G-4 · Client: Mobile
- AC:
  1. A participant in Joined or Paused (outside safety tracking) produces no location reports.
  2. Under safety tracking, location is reported in Joined and Paused as well; it is not counted as coverage.
  3. No reports are produced after check-out.
  4. The searcher sees whether location is currently being collected.
     **FR-516: Reports from ended participations**
     The system shall reject location reports for a participation that has ended, except buffered reports whose device time precedes the end of the participation.
- Priority: MVP · Source: C-6, OS-14.1, FR-214 · Client: N/A
- AC:
  1. A report from a removed participant with a device time after removal is rejected.
  2. A buffered report with a device time before check-out is accepted.

### 4.6 Area 6: Coverage (FR-6xx)

Coverage is always an **estimate**, not proof that an area was searched (vision C-2). Threshold defaults are listed in NFR-402.

---

**FR-601: Area coverage from tracks**
The system shall compute on-foot area coverage as each participant's track, during Scanning, widened by the applicable sweep width.

- Priority: MVP · Source: C-2, G-1, conops §4.8, OS-05 · Client: C2 web, Mobile
- AC:
  1. The sweep width is the assigned task's sweep width; without a task, the incident default.
  2. Track portions recorded while Paused, under safety tracking only, or outside participation do not produce coverage.
  3. For a straight track of known length L and sweep width W, the computed covered area equals L × W (plus end caps), within 1%.
     **FR-602: Coverage type and depth**
     The system shall record a type and a depth for every coverage item.
- Priority: MVP · Source: conops §4.8, conops §10 · Client: N/A
- AC:
  1. MVP produces type Area with depth Thorough.
  2. The model and contracts accept type Line and depth Shallow (vehicle mode, P3) without change.
     **FR-603: Outlier filtering**
     The system shall exclude from coverage any report whose reported accuracy is worse than the rejection threshold, or which implies a movement speed above the maximum plausible speed. Excluded reports remain stored and flagged.
- Priority: MVP · Source: C-2, DM-04, R-1 · Client: C2 web
- AC:
  1. A report with accuracy worse than the threshold adds no coverage.
  2. A single jump implying an impossible speed adds no coverage.
  3. Excluded reports appear as flagged in the raw-track view (FR-611).
     **FR-604: On-foot speed threshold**
     The system shall exclude from coverage track segments whose speed exceeds the on-foot speed threshold, and shall flag them.
- Priority: MVP · Source: OS-05.5, DM-11 · Client: C2 web
- AC:
  1. A segment driven at vehicle speed while Scanning produces no coverage.
  2. The segment is flagged in C2.
     **FR-605: Low-accuracy segments**
     The system shall count coverage from reports whose accuracy is between the low-accuracy and rejection thresholds, and shall display that coverage distinctly from normal coverage.
- Priority: MVP · Source: conops §4.8, DM-04 · Client: C2 web
- AC:
  1. Low-accuracy coverage has a distinct visual style.
  2. It is included in coverage %, and the share of low-accuracy coverage is shown alongside the percentage.
     **FR-606: Gaps are not bridged**
     The system shall not create coverage between two consecutive reports separated by more than the gap time threshold or the gap distance threshold.
- Priority: MVP · Source: R-1, C-2, DM-04 · Client: C2 web
- AC:
  1. Two reports 10 minutes apart (default thresholds) produce no coverage between them.
     **FR-607: Coverage back-fill**
     The system shall update coverage when delayed reports arrive, so that coverage always reflects all received reports in device-time order.
- Priority: MVP · Source: DM-01, C-6 · Client: C2 web
- AC:
  1. After a simulated 15-minute outage, the uploaded buffered reports produce the same coverage as if they had arrived live.
     **FR-608: Coverage percentage**
     The system shall compute coverage % per task (covered area inside the task area divided by the task area) and per search area. Overlapping coverage is counted once.
- Priority: MVP · Source: OS-06.2, OS-07.1 · Client: C2 web
- AC:
  1. Two searchers sweeping the same strip do not double the percentage.
  2. Coverage outside the task area does not count toward that task.
     **FR-609: Coverage attribution**
     The system shall attribute each coverage item to its participant, team, task (if any), time span, and source type.
- Priority: MVP · Source: OS-06.2, conops §8 · Client: N/A
- AC:
  1. Coverage can be filtered by task (MVP display) and by participant or team (data available for later layers).
     **FR-610: Estimate marking**
     The system shall present coverage, wherever it is displayed, as an estimate.
- Priority: MVP · Source: C-2, conops §4.8 · Client: C2 web, Mobile
- AC:
  1. Every coverage display and every coverage % carries a visible estimate indication (for example, in the legend or label).
     **FR-611: Raw tracks**
     The system shall make each participant's raw track available, including excluded and flagged reports, as a toggleable view.
- Priority: MVP · Source: C-2, OS-06.2 · Client: C2 web
- AC:
  1. With the raw-track toggle on, all received reports are shown, and flagged reports are distinguishable.
     **FR-612: Sweep width configuration**
     The system shall allow C2 to set a default sweep width per incident and a sweep width per task, within configured limits. A change applies to coverage recorded after the change.
- Priority: MVP · Source: C-2, OS-04.1, conops §4.5 · Capability: `incidents.settings.edit`, `tasks.manage` · Client: C2 web
- AC:
  1. Coverage recorded before a change keeps its original width.
  2. A value outside the limits is rejected.
     **FR-613: Own coverage on the device**
     The system shall show the searcher their own track and coverage, and shall keep showing their locally recorded track while offline.
- Priority: MVP · Source: OS-04.5, OS-05.3 · Client: Mobile
- AC:
  1. While connected, the searcher's coverage is shown with the estimate indication.
  2. While offline, the locally recorded track is still displayed.
     **FR-614: Search-area gaps**
     The system shall show the part of the search area not yet covered.
- Priority: MVP · Source: OS-07.1, G-1 · Client: C2 web
- AC:
  1. The uncovered part of the search area can be displayed as its own layer and updates as coverage grows.
- Note: this is the simple geometric complement. Analytical gap detection is part of advanced coverage (P3).
  **FR-615: Terrain-aware coverage (extension point)**
  The system shall allow coverage computation to take elevation and slope into account when sources provide reliable altitude data, without changing the coverage contracts.
- Priority: Future-hardware · Source: vision §9.3, conops §3.2 · Client: N/A
- AC:
  1. The coverage contract includes optional fields for elevation-related attributes; MVP leaves them empty.

### 4.7 Area 7: C2 Situational Picture (FR-7xx)

---

**FR-701: Interactive 3D map**
The system shall present the incident on an interactive 3D map with terrain elevation, supporting pan, zoom, rotate, and tilt, in a dark operational style.

- Priority: MVP · Source: C-1, G-1, G-5, vision §7 · Capability: `c2.view` · Client: C2 web
- AC:
  1. Terrain relief is visible when the view is tilted.
  2. All map interactions are available with mouse and keyboard.
  3. The interface uses a dark theme by default.
     **FR-702: Map layers**
     The system shall display, as individually toggleable layers: participants, reference points (by type), the search area, tasks (with state), coverage (overall and colored by task), search-area gaps (FR-614), and raw tracks.
- Priority: MVP · Source: OS-06.1, OS-06.2, C-2 · Client: C2 web
- AC:
  1. Each layer can be turned on and off independently.
  2. Each layer has a legend entry; the coverage legend carries the estimate indication (FR-610).
     **FR-703: Live participant display**
     The system shall show each participant's latest position on the map, moving smoothly as updates arrive, with symbols that distinguish state, overlay statuses, and team, and with time since last update.
- Priority: MVP · Source: OS-06.1, C-1, conops §4.7 · Client: C2 web
- AC:
  1. A position update appears on the map within NFR-101.
  2. Movement between updates is animated, never extrapolated beyond the last received position.
  3. A participant with No comms or Lost contact is visually distinct.
     **FR-704: Participant details panel**
     The system shall show, when a participant is selected, a side panel with name, state, overlay statuses, trust level, qualifications, team, task, battery, accuracy, time since last update, and phone number.
- Priority: MVP · Source: OS-06.1, C-1, DM-02 · Client: C2 web
- AC:
  1. Selecting a participant on the map or in the list opens the panel and highlights the participant.
     **FR-705: Subject panel**
     The system shall show a slide-in panel with each subject's profile, including photo, for the fields permitted to the C2 user.
- Priority: MVP · Source: C-1, OS-01.4 · Client: C2 web
- AC:
  1. The panel lists all subjects of the incident with their resolution status.
     **FR-706: Commander summary**
     The system shall provide a commander-oriented summary of the incident: overall and per-task coverage %, number of participants per state, open Critical and Warning alerts, unresolved subjects, and key findings (when findings exist, Area 8).
- Priority: MVP · Source: OS-07.1, conops A-1, vision §4 · Client: C2 web
- AC:
  1. The summary updates within the propagation time.
  2. It is available on the same C2 screen without leaving the map.
     **FR-707: Map editing**
     The system shall allow C2 to draw task areas, place and move reference points, and set the search-area radius directly on the map.
- Priority: MVP · Source: OS-01.2, OS-04.1, OS-08.1 · Capability: `tasks.manage`, `incidents.refpoints.manage`, `incidents.searcharea.edit` · Client: C2 web
- AC:
  1. Drawing a polygon on the map creates the task geometry (FR-401).
  2. Dragging a reference point moves it (FR-206).
     **FR-708: Shared real-time state**
     The system shall show every change in an incident to all C2 users viewing it, without a manual refresh.
- Priority: MVP · Source: OS-06.5, G-1 · Client: C2 web
- AC:
  1. A change made by one C2 user appears to another C2 user within NFR-104.
     **FR-709: Stale action rejection**
     The system shall reject a C2 action that was based on outdated state, with an explanation of what changed, by whom, and when, and without applying any part of the action.
- Priority: MVP · Source: OS-06.5, DM-09, conops §10 · Client: C2 web
- AC:
  1. When two operators assign the same searcher concurrently, the second action is rejected with "already assigned by X at T".
  2. A rejected action leaves no partial change.
     **FR-710: Incident switching and cross-incident alerts**
     The system shall let a C2 user view one incident at a time and switch between incidents, and shall show an indicator of open Critical alerts in other incidents.
- Priority: MVP · Source: OS-06.6 · Client: C2 web
- AC:
  1. The indicator shows the number of unacknowledged Critical alerts per other incident.
  2. Selecting the indicator switches to that incident.
     **FR-711: Map navigation aids**
     The system shall let C2 focus the map on a selected participant, team, task, or the whole search area.
- Priority: MVP · Source: OS-06, G-5 · Client: C2 web
- AC:
  1. Each focus action frames the selected item within the view.

### 4.8 Area 8: Alerts, Field Reports & Messaging (FR-8xx)

---

**FR-801: Alert levels**
The system shall classify every alert as Critical, Warning, or Info, and shall record every alert, acknowledgement, and resolution in the event log.

- Priority: MVP · Source: conops §4.10, OS-06.3 · Client: C2 web
- AC:
  1. Each alert type in the catalog (FR-805) has exactly one level.
  2. The event log contains every raised alert with its level.
     **FR-802: Critical alerts**
     The system shall show a Critical alert to every C2 user of the incident in a way that takes over the screen and requires acknowledgement. Multiple Critical alerts are queued, and none is lost.
- Priority: MVP · Source: conops §4.10, DM-10, OS-10, OS-12 · Capability: `alerts.acknowledge` · Client: C2 web
- AC:
  1. The acknowledgement records user and time, and is visible to all C2 users.
  2. Three Critical alerts raised within one second are all presented, in order, each requiring acknowledgement.
  3. Acknowledging an alert does not resolve it; resolution is a separate action (for example, FR-808).
     **FR-803: Warning alerts**
     The system shall keep a Warning alert in a side panel until a C2 user marks it handled, or until its cause clears automatically.
- Priority: MVP · Source: conops §4.10 · Capability: `alerts.acknowledge` · Client: C2 web
- AC:
  1. Marking handled records user and time.
  2. A Lost contact warning clears automatically when data arrives again.
     **FR-804: Info notifications**
     The system shall show Info notifications transiently, without requiring action.
- Priority: MVP · Source: conops §4.10 · Client: C2 web
- AC:
  1. Info notifications disappear on their own and remain available in the event log.
     **FR-805: MVP alert catalog**
     The system shall raise at least the following alerts: **Critical:** SOS, Subject found, Critical finding. **Warning:** Lost contact, Battery critical, Probably battery depleted, Team without a leader, Low battery at join, TL qualification revoked from an active Team Leader. **Info:** participant joined, join request pending, task accepted or rejected, task outcome reported, participant checked out.
- Priority: MVP · Source: conops §4.10, DM-02, DM-03, DM-08, OS-02.3, OS-04.4, FR-110 · Client: C2 web, Mobile (TL)
- AC:
  1. Each listed event raises its alert at the stated level.
  2. A Team Leader also receives SOS, Lost contact, and Battery critical alerts concerning their own team's members.
  3. The catalog is extensible by configuration and code without changing the alert contract.
     **FR-806: One-tap critical actions**
     The system shall provide, on the mobile app, one-tap SOS, Subject found, and Critical finding actions that are sent immediately through the priority channel with location and time, without a form.
- Priority: MVP · Source: OS-10.1, OS-12.1, DM-07 · Capability: `reports.critical.send` · Client: Mobile
- AC:
  1. Activation requires press-and-hold or slide, so that an accidental tap does not send.
  2. The actions are available in every participation state from Awaiting team until check-out, including while Paused and after an incident-wide disconnect.
  3. After sending, the sender can add a text description.
     **FR-807: False alarm cancellation**
     The system shall let the sender cancel a sent critical action as a false alarm.
- Priority: MVP · Source: OS-10.1, DM-07 · Client: Mobile, C2 web
- AC:
  1. The cancellation is sent through the priority channel.
  2. The related C2 alert is marked cancelled and resolved, and the cancellation is recorded in the event log.
     **FR-808: SOS lifecycle**
     The system shall raise an SOS as a Critical alert to C2 and to the sender's Team Leader, mark the sender In distress, show their live location prominently, and keep the status until C2 resolves it with a note.
- Priority: MVP · Source: OS-10.5 · Capability: `sos.resolve` · Client: C2 web, Mobile (TL)
- AC:
  1. The In distress status persists after acknowledgement and clears only on resolution or false-alarm cancellation.
  2. The resolution note is recorded in the event log.
     **FR-809: Subject-found distribution and verification**
     The system shall deliver a Subject found report only to users who hold the `alerts.subjectfound.receive` capability (C2 users, Incident Commander, and Team Leaders), and shall let an authorized user mark it Verified or Rejected.
- Priority: MVP · Source: OS-12.2, OS-12.3, OS-07.3, conops OQ-10 · Capability: `alerts.subjectfound.receive`, `reports.verify` · Client: C2 web, Mobile (TL)
- AC:
  1. Participants without the capability receive no indication of the report.
  2. Marking Verified prompts C2 to resolve the subject (FR-210).
  3. Marking Rejected requires a reason.
     **FR-810: Critical finding**
     The system shall raise a one-tap Critical finding as a Critical alert at C2 and the sender's Team Leader, with location and time.
- Priority: MVP · Source: OS-10.1, OS-10.2 · Client: C2 web, Mobile (TL)
- AC:
  1. The finding appears on the map at the reported location.
     **FR-811: Critical broadcast**
     The system shall allow C2 to send a critical broadcast, written or chosen from predefined templates, to all participants or to one team, through the priority channel. Recipients must acknowledge it.
- Priority: MVP · Source: OS-09.6, OS-12.5, conops §4.7 · Capability: `broadcast.critical.send` · Client: C2 web, Mobile
- AC:
  1. A template "Search ended, return to the assembly point" exists.
  2. The message is shown full-screen on the recipient's device until acknowledged.
  3. C2 sees delivery and acknowledgement status per recipient (FR-509).
     **FR-812: Field reports**
     The system shall allow participants to send field reports of type Finding (text and location), Hazard, and General update.
- Priority: Early · Source: OS-10.2, vision §9.2 · Capability: `reports.send` · Client: Mobile
- AC:
  1. A report carries type, text, location, time, and sender.
  2. The report appears to C2 and to the sender's Team Leader.
     **FR-813: Finding lifecycle**
     The system shall track each finding through New, Under review, Verified, and Rejected (with reason). The reporter may mark a finding critical, and C2 may upgrade or downgrade its criticality.
- Priority: Early · Source: OS-10.3 · Capability: `findings.manage` · Client: C2 web, Mobile
- AC:
  1. Every state change and criticality change is recorded in the event log.
     **FR-814: Verified finding as a reference point**
     The system shall allow C2 to convert a verified finding into a reference point of type Verified finding in one action.
- Priority: Early · Source: OS-10.4, conops §4.3 · Capability: `findings.manage`, `incidents.refpoints.manage` · Client: C2 web
- AC:
  1. The new reference point carries the finding's location, time, and a link to the finding.
     **FR-815: Findings on the map**
     The system shall display findings on the C2 map as a layer, with type, status, and criticality.
- Priority: Early · Source: vision §9.2, OS-10 · Client: C2 web
- AC:
  1. Selecting a finding shows its details and history.
     **FR-816: Broadcast messages**
     The system shall allow C2 to send non-critical text messages to all participants or to one team.
- Priority: Early · Source: OS-09.1 · Capability: `messages.broadcast` · Client: C2 web, Mobile
- AC:
  1. Recipients see the message in their message view, and it is not shown full-screen.
     **FR-817: Team chat**
     The system shall provide each team with a chat shared by its members, its Team Leader, and C2.
- Priority: Early · Source: OS-09.2 · Capability: `messages.send` · Client: Mobile, C2 web
- AC:
  1. Only team members, the Team Leader, and C2 can read and post.
     **FR-818: Direct messages**
     The system shall allow a participant to message their own Team Leader, and any participant to message C2. Team Leaders and C2 can reply.
- Priority: Early · Source: OS-09.3, OS-09.4, OS-04.6 · Capability: `messages.send` · Client: Mobile, C2 web
- AC:
  1. A Casual participant cannot message participants other than their Team Leader and C2.
     **FR-819: Message content and delivery**
     The system shall support messages of text with an optional attached location, delivered in order and buffered while offline.
- Priority: Early · Source: OS-09.5, conops §3.3 · Client: Mobile, C2 web
- AC:
  1. An attached location opens on the recipient's map.
  2. A message written offline is delivered after reconnection.

### 4.9 Area 9: Event Log & Export (FR-9xx)

---

**FR-901: Incident event log**
The system shall keep a chronological event log per incident, containing automatic system events and manual entries.

- Priority: MVP · Source: C-8, conops §4.11, OS-01.7 · Capability: `log.view` · Client: C2 web
- AC:
  1. Every entry has a server timestamp, an actor (user or "system"), an event type, and references to related entities.
     **FR-902: Automatic events**
     The system shall automatically record at least: incident lifecycle changes, subject changes (without sensitive values), reference point and search-area changes, participation state changes, team changes, task lifecycle changes, alerts with their acknowledgements and resolutions, critical broadcasts, removals, incident-wide disconnects, closure overrides, and exports.
- Priority: MVP · Source: conops §4.11, conops §4.10, OS-13.3, OS-15.5, OS-17.3 · Client: N/A
- AC:
  1. Each event type listed above produces a log entry when it occurs (verified per event type by automated tests).
     **FR-903: Manual entries**
     The system shall allow C2 users to add free-text log entries at any time, with an optional location and an optional related entity.
- Priority: MVP · Source: OS-06.4, conops §4.11 · Capability: `log.write` · Client: C2 web
- AC:
  1. A manual entry appears in the log of all C2 users within the propagation time.
     **FR-904: Append-only log**
     The system shall not allow any log entry to be edited or deleted. A correction is a new entry that references the corrected one.
- Priority: MVP · Source: conops §4.11 · Client: All
- AC:
  1. No function edits or deletes an entry.
  2. A correction entry links to the original, and both are displayed.
     **FR-905: Log view**
     The system shall show C2 users the log with live updates, filterable by event type, actor, and time range.
- Priority: MVP · Source: OS-06.4, C-8 · Capability: `log.view` · Client: C2 web
- AC:
  1. New entries appear without refresh.
  2. Filters can be combined.
     **FR-906: Log visibility**
     The system shall make the event log visible only to C2 roles (Incident Commander, C2 Operator, and Exercise Controller).
- Priority: MVP · Source: G-4, conops §2.5 · Client: N/A
- AC:
  1. A field user's request for log data is rejected.
     **FR-907: Export tracks and coverage**
     The system shall allow C2 to export an incident's tracks and coverage as GPX and GeoJSON.
- Priority: Early · Source: OS-17.1, vision §9.2 · Capability: `incidents.export` · Client: C2 web
- AC:
  1. The exported files open in a standard GIS viewer and match what is shown on the map.
     **FR-908: Export event log**
     The system shall allow C2 to export an incident's event log as CSV.
- Priority: Early · Source: OS-17.1 · Capability: `incidents.export` · Client: C2 web
- AC:
  1. The export contains all entries, including corrections, in chronological order.
     **FR-909: Anonymized export**
     The system shall offer every export in an anonymized form that removes names, phone numbers, and other personal identifiers.
- Priority: Early · Source: OS-17.2, conops §3.7 · Capability: `incidents.export` · Client: C2 web
- AC:
  1. An anonymized export contains no user names, phone numbers, or subject identifying fields; participants are replaced by stable pseudonyms.
     **FR-910: Export control**
     The system shall restrict export to authorized C2 users and record every export in the event log.
- Priority: Early · Source: OS-17.3 · Client: C2 web
- AC:
  1. An export attempt without the capability is rejected.
  2. Each export creates a log entry with actor, scope, and whether it was anonymized.

### 4.10 Area 10: Data Protection (FR-10xx)

---

**FR-1001: Subject profile visibility tiers**
The system shall expose subject profile fields to each user according to a configurable field-to-tier mapping. The initial mapping is: **Casual** sees photo, first name, age, and general description. **Trained and Team Leader** also see clothing, equipment, and circumstances of disappearance. **C2 Operator and Incident Commander** see all fields, including sensitive background and contacts.

- Priority: MVP · Source: conops §2.5, G-4, conops OQ-04 · Capability: `subjects.view.basic`, `subjects.view.extended`, `subjects.sensitive.view` · Client: All
- AC:
  1. Fields above the user's tier are never sent to the user's device (verified by inspecting the server response, not the UI).
  2. Changing the mapping in configuration changes visibility without a code change.
     **FR-1002: Visibility by participation state**
     The system shall show a participant in Pending approval only the incident name, type, and mode, and shall show subject fields to a participant in Awaiting team according to the Casual tier.
- Priority: MVP · Source: conops §2.5, OS-02 · Client: Mobile
- AC:
  1. A pending participant's device receives no subject data.
     **FR-1003: Sensitive qualifications**
     The system shall show qualification tags flagged sensitive only to C2 roles, System Administrators, and the user who holds them.
- Priority: MVP · Source: conops §2.5, FR-109 · Client: All
- AC:
  1. A Team Leader viewing a team member does not see that member's sensitive tags.
     **FR-1004: Participant personal data minimization**
     The system shall show participants' phone numbers only to C2 and, for team members, to their own Team Leader; team members see their Team Leader's phone number. Field users otherwise see only display names of their own team.
- Priority: MVP · Source: vision §8.1, R-7, OS-13.2, DM-02 · Client: Mobile
- AC:
  1. A team member's device receives no phone numbers other than their Team Leader's.
     **FR-1005: Location visibility**
     The system shall show participants' live positions and tracks to C2 for the whole incident and to a Team Leader for their own team. Other field users see only their own position, track, and coverage.
- Priority: MVP · Source: vision §8.1, R-7, conops A-3 · Client: Mobile
- AC:
  1. A non-leader searcher's device receives no other participant's positions.

**FR-1006: Separation of sensitive subject data**
The system shall store and serve sensitive subject data (sensitive background and contacts) separately from operational and telemetry data, so that access to operational data never grants access to sensitive subject data.

- Priority: MVP · Source: vision §8.2, research finding 7, conops §2.5 · Client: N/A
- AC:
  1. A user with full access to telemetry and tasks, but without `subjects.sensitive.view`, cannot obtain sensitive subject fields through any interface.
     **FR-1007: Sensitive data access record**
     The system shall record every view of sensitive subject fields, with user and time, and make the record available to the Incident Commander and System Administrators.
- Priority: Early · Source: research finding 7, G-4 · Capability: `subjects.sensitive.audit` · Client: C2 web
- AC:
  1. Opening a subject's sensitive fields creates a record.
  2. The record is append-only.
     **FR-1008: Incident-wide disconnect (kill-switch)**
     The system shall allow the Incident Commander to trigger an incident-wide disconnect. All field devices immediately lose access to incident data (subject profiles, map layers other than their own position and track, tasks, chat), cached incident data is removed from devices, and participants receive a general message without confidential details. Location telemetry continues until each participant checks out.
- Priority: MVP · Source: OS-15.1, OS-15.2, OS-15.3, OS-15.4, OS-15.5, G-4, research finding 7 · Capability: `incidents.killswitch` · Client: C2 web, Mobile
- AC:
  1. Connected devices lose access and purge cached incident data within NFR-103.
  2. A device that reconnects later processes the disconnect before displaying any incident data, and purges its cached incident data (FR-1012).
  3. After the disconnect, the field app shows only the general message, the participant's own state, own position, check-out, and the one-tap critical actions (FR-806).
  4. Location collection continues under safety tracking (FR-515) until check-out.
  5. New join requests are rejected.
  6. The action is recorded in the event log.
  7. Restoring access is not provided (P3).
     **FR-1009: Purge on removal or block**
     The system shall remove cached incident data from a device when its user is removed from the incident or blocked.
- Priority: MVP · Source: OS-14.1, OS-14.2, FR-113, FR-319 · Client: Mobile
- AC:
  1. After removal is delivered, the device holds no subject or task data for the incident.
     **FR-1010: Purge on check-out and closure**
     The system shall remove cached incident data from a device after the participant checks out or the incident closes, keeping only the participant's own data needed to finish uploading.
- Priority: MVP · Source: vision §8.1, conops §3.7, R-7 · Client: Mobile
- AC:
  1. After check-out is confirmed and buffered reports are uploaded, the device holds no subject or task data for the incident.
     **FR-1011: Data retention**
     The system shall retain all incident data after closure, and shall provide no user function that deletes incident data in MVP.
- Priority: MVP · Source: conops §3.7, OS-13.5, OS-14.3 · Client: N/A
- AC:
  1. A closed incident's tracks, coverage, log, and subjects remain available to authorized C2 users.
- Note: the retention period and pseudonymization are P3 and require legal review before real use (conops OQ-06).
  **FR-1012: Purge on reconnection after disconnect**
  The system shall make a field device that reconnects after an incident-wide disconnect delete all cached incident data immediately, before it processes or displays any other incident data.
- Priority: MVP · Source: OS-15.2, G-4, research finding 7 · Client: Mobile
- AC:
  1. A device that was offline when the disconnect was triggered holds no subject, task, map-layer, or chat data for the incident once it reconnects, before any other incident message is handled.
  2. The device's own buffered location reports are still uploaded (FR-505, FR-515).
  3. The purge happens even if the app was restarted while offline.

---

## 5. Non-Functional Requirements

Numeric values marked _(initial)_ are starting targets. They will be calibrated through field testing (conops OQ-03) and updated here through the normal change process. Unless stated otherwise, performance targets apply at the MVP capacity defined in NFR-201, with the device connected, on the reference environment below.

**Reference environment** (decided 2026-11-25, closes OQ-S2):

| Item                      | Reference                           |
| ------------------------- | ----------------------------------- |
| Reference mobile device 1 | The Product Owner's personal phone  |
| Reference mobile device 2 | A mid-range Android phone           |
| Reference C2 workstation  | Google Chrome on a desktop computer |

Exact models, OS versions, and hardware specifications are recorded in `architecture.md`.

### 5.1 Performance (NFR-1xx)

**NFR-101: Location display latency**
The system shall display a routine location report on the C2 map within 2 seconds (95th percentile) of the server receiving it.

- Priority: MVP · Source: G-1, OS-06.1, C-1
- AC:
  1. Measured with simulated searchers at MVP capacity.
- Note: end-to-end delay also includes the configurable upload interval (FR-504).
  **NFR-102: Priority event latency (field to C2)**
  The system shall raise the C2 alert for a priority field event within 5 seconds (95th percentile) of the action on a connected device.
- Priority: MVP · Source: conops §4.7, OS-10.1, OS-12.1
- AC:
  1. Measured from the moment the action is confirmed on the device to the alert appearing on the C2 screen.
     **NFR-103: Priority message latency (C2 to field)**
     The system shall deliver a critical C2-to-field message (broadcast, disconnect, removal) to a connected device within 5 seconds (95th percentile).
- Priority: MVP · Source: conops §4.7, OS-09.6, OS-15.2
- AC:
  1. Measured from the C2 action to display on the device.
     **NFR-104: Propagation time**
     The system shall propagate state changes (incident, task, participation, team, alert acknowledgement) to all affected C2 users and connected field devices within 2 seconds (95th percentile), and permission, role, and block changes within 10 seconds.
- Priority: MVP · Source: OS-06.5, FR-108, FR-113
- AC:
  1. Verified with two C2 sessions and one field device.
     **NFR-105: Coverage update latency**
     The system shall reflect a received report in displayed coverage and coverage % within 5 seconds (95th percentile).
- Priority: MVP · Source: OS-06.2, G-1
- AC:
  1. Measured at MVP capacity.
     **NFR-106: C2 rendering fluency**
     The C2 map shall render at no less than 30 frames per second (target 60) during pan, zoom, and live updates at MVP capacity.
- Priority: MVP · Source: G-5, C-1, vision §8.1
- AC:
  1. Measured on the reference C2 workstation with all MVP layers on.
     **NFR-107: Critical alert precedence**
     The system shall display a Critical alert within 1 second of the C2 client receiving it, regardless of animations or other rendering load.
- Priority: MVP · Source: vision §8.1, conops §4.10
- AC:
  1. Verified while the map is animating at MVP capacity.

### 5.2 Capacity and Scalability (NFR-2xx)

**NFR-201: MVP capacity**
The system shall meet all performance NFRs with at least 50 concurrent participants (real and simulated) per incident, 3 concurrently open incidents, and 5 concurrent C2 users per incident.

- Priority: MVP · Source: vision §5, OS-16.3
- AC:
  1. Verified by a simulator load run.
- Note: the simulator load run is also the scalability test harness for later targets.
  **NFR-202: Growth capacity**
  The system shall support at least 500 concurrent participants per incident and 10 concurrently open incidents without architectural change.
- Priority: Later · Source: vision §5, research finding 6
- AC:
  1. Verified by a simulator load run when promoted.
  2. Until then, architecture reviews (PDR/CDR) must show no design element that prevents this target.
     **NFR-203: Incident duration**
     The system shall sustain an incident with continuous telemetry for at least 24 hours (MVP) and 7 days (Later) without performance degradation.
- Priority: MVP · Source: vision §5, conops §3.1
- AC:
  1. A 24-hour simulated run meets NFR-101 and NFR-105 at its end.

### 5.3 Connectivity Resilience (NFR-3xx)

**NFR-301: Device buffer capacity**
The mobile app shall buffer at least 8 hours of routine telemetry, at the default sampling interval, without data loss.

- Priority: MVP · Source: DM-01, C-6, conops §3.3
- AC:
  1. After 8 hours offline with scanning active, all samples are uploaded after reconnection.
     **NFR-302: No silent data loss**
     The system shall deliver every location sample taken while Scanning to the server after reconnection, within the buffer capacity.
- Priority: MVP · Source: DM-01, R-2, C-6
- AC:
  1. A 30-minute outage test shows zero missing samples (by sequence number).
     **NFR-303: Durable priority events**
     The mobile app shall persist unsent priority events across app restart and device reboot, and keep retrying until confirmed.
- Priority: MVP · Source: conops §4.7, OS-10.1
- AC:
  1. An SOS sent while offline, followed by a device reboot, is delivered after the device reconnects.
     **NFR-304: Backend outage tolerance**
     The system shall tolerate a backend outage of at least 30 minutes without loss of field data: devices keep buffering and retrying, and after recovery all data is ingested in device-time order.
- Priority: MVP · Source: DM-14, conops OQ-08
- AC:
  1. After a 30-minute backend stop, all buffered reports and priority events are ingested, and coverage matches a no-outage run.
     **NFR-305: Weak links**
     The mobile app shall upload routine telemetry and priority events successfully over a degraded link of 50 kbps bandwidth and 1 second latency _(initial)_.
- Priority: MVP · Source: conops §3.3, research finding 2
- AC:
  1. Verified with network shaping.

### 5.4 Location Data Quality (NFR-4xx)

**NFR-401: Honest accuracy**
The system shall store the reported accuracy of every sample, and shall never present a position or coverage as more accurate than the source reported.

- Priority: MVP · Source: C-2, R-1, vision §7
- AC:
  1. Accuracy is available for every stored report and shown in participant details (FR-704).
     **NFR-402: Configurable quality thresholds**
     The system shall make the following thresholds configurable per incident, with these initial defaults _(initial)_: rejection accuracy 50 m; low-accuracy 20 m; on-foot speed threshold 10 km/h; maximum plausible speed 150 km/h; gap time 120 s; gap distance 100 m; T1 = 3 × upload interval; T2 = 10 minutes; low battery 20%; critical battery 10%.
- Priority: MVP · Source: conops OQ-03, DM-01, DM-02, DM-03, DM-04, DM-11
- AC:
  1. Each threshold can be changed for an incident and takes effect without restart.
     **NFR-403: High-precision sources**
     The location report contract shall carry sub-meter accuracy, altitude, vertical accuracy, and a source precision class, so that future high-accuracy hardware needs no contract change.
- Priority: Future-hardware · Source: vision §9.3, C-3, vision §8.2
- AC:
  1. A contract test with sub-meter, altitude-bearing reports passes through ingestion and storage unchanged.

### 5.5 Battery and Background Operation (NFR-5xx)

**NFR-501: Battery consumption**
While scanning with default settings and the screen off, the mobile app shall consume no more than 8% of battery per hour _(initial)_ on the reference mobile devices.

- Priority: MVP · Source: conops §3.4, R-2
- AC:
  1. Measured over a 2-hour scan on each reference device.
     **NFR-502: Background continuity**
     The mobile app shall continue sampling and transmitting in the background, with the screen off, for at least 4 hours without being stopped by the operating system, on each reference mobile device.
- Priority: MVP · Source: R-2, vision A-5, DM-05
- AC:
  1. A 4-hour background scan shows no gap longer than the gap time threshold.

### 5.6 Security (NFR-6xx)

**NFR-601: Encryption in transit**
The system shall encrypt all communication between clients and server and between server components.

- Priority: MVP · Source: G-4, vision §8.1
- AC:
  1. No endpoint accepts unencrypted connections.
     **NFR-602: Credential protection**
     The system shall store credentials only in a non-reversible form and never write credentials or session secrets to logs.
- Priority: MVP · Source: G-4
- AC:
  1. Inspection of storage and logs finds no credential in readable form.
     **NFR-603: Session lifetime**
     The system shall expire C2 sessions after a configurable period of inactivity (default 8 hours _(initial)_), and shall not expire a mobile session while its user is an active participant.
- Priority: MVP · Source: G-4, OS-05, conops §4.9
- AC:
  1. An idle C2 session is rejected after the period.
  2. A scanning participant's session remains valid for at least 24 hours.
     **NFR-604: Login abuse protection**
     The system shall throttle repeated failed login attempts for an account and from a source.
- Priority: MVP · Source: G-4
- AC:
  1. After 5 failed attempts _(initial)_, further attempts are delayed.
     **NFR-605: Security event log**
     The system shall record security events (login success and failure, authorization rejections, session revocations) separately from incident event logs.
- Priority: MVP · Source: G-4, FR-105
- AC:
  1. Each listed event produces a record with time, user (if known), and source.
     **NFR-606: Device data protection**
     The mobile app shall store cached incident data only in app-private storage, and shall remove it as defined in FR-1008 to FR-1010 and FR-1012.
- Priority: MVP · Source: OS-15.2, vision §8.1
- AC:
  1. Cached data is not accessible to other apps.

### 5.7 Privacy (NFR-7xx)

**NFR-701: Data classification**
Every stored data field shall be classified as Public, Internal, Personal, or Sensitive in the interface contracts (ICD), and access rules shall follow the classification.

- Priority: MVP · Source: vision §8.1, R-7, research finding 7
- AC:
  1. ICD review: no field lacks a classification.
     **NFR-702: Minimal field exposure**
     The system shall send to each field device only the data its user's role, tier, and participation state require.
- Priority: MVP · Source: vision §8.1, conops §2.5
- AC:
  1. Server response inspection for each role shows no field beyond FR-1001 to FR-1005.

### 5.8 Availability and Recovery (NFR-8xx)

**NFR-801: Component restart**
Any backend component shall be restartable during an incident without loss of acknowledged data, and clients shall reconnect automatically within 30 seconds of the component's recovery.

- Priority: MVP · Source: DM-14, vision §8.3
- AC:
  1. Restarting each component during a simulated exercise loses no acknowledged report or log entry.
     **NFR-802: Acknowledge after persist**
     The system shall confirm receipt of a report or priority event only after it is durably stored.
- Priority: MVP · Source: C-6, DM-14
- AC:
  1. Killing the server immediately after an acknowledgement loses no acknowledged data.
     **NFR-803: Fault isolation**
     A failure of a non-core capability (for example, messaging or export) shall not stop telemetry ingestion, coverage, the C2 map, or critical alerts.
- Priority: MVP · Source: vision §8.2, vision §8.3
- AC:
  1. With the messaging component stopped, telemetry, coverage, and Critical alerts continue to work.
     **NFR-804: Backup and restore**
     The system shall support backup and restore of all persistent data.
- Priority: Later · Source: conops §3.7
- AC:
  1. A restore onto a clean environment reproduces all incidents.

### 5.9 Usability and C2 Experience (NFR-9xx)

**NFR-901: Fast incident opening**
A trained operator shall be able to open an incident with minimum data in 60 seconds or less.

- Priority: MVP · Source: OS-01, research finding 5
- AC:
  1. Timed usability test.
     **NFR-902: Fast join**
     A registered Trained user shall be able to go from launching the app to Joined in 2 minutes or less, when the device already satisfies the readiness check.
- Priority: MVP · Source: OS-02, G-3, research finding 6
- AC:
  1. Timed usability test.
     **NFR-903: Critical actions reachable**
     The one-tap critical actions shall be reachable within 1 interaction from every field screen while participating.
- Priority: MVP · Source: OS-10.1
- AC:
  1. UI review of every field screen.
     **NFR-904: Legibility**
     Text and essential symbols in the C2 and mobile interfaces shall meet a contrast ratio of at least 4.5:1, and visual effects shall never obscure alerts, participant symbols, or coverage.
- Priority: MVP · Source: G-5, vision §8.1
- AC:
  1. Contrast audit.
  2. Design review against the principle "impressive, but never at the expense of clarity".
     **NFR-905: Field usability**
     Touch targets on the mobile app shall be at least 48 × 48 dp, and the primary scanning screen shall be operable with one hand.
- Priority: MVP · Source: G-3, conops §3.4
- AC:
  1. UI audit.

### 5.10 Localization (NFR-10xx)

**NFR-1001: Hebrew and English**
The C2 and mobile interfaces shall be available in Hebrew and English, with correct right-to-left and left-to-right layouts. The user can choose the language, which defaults to the device language.

- Priority: MVP · Source: conops §3.6, research finding 9
- AC:
  1. Every screen renders correctly in both languages and directions.
     **NFR-1002: Language-neutral backend**
     The backend shall return codes and data, never display text. All user-facing text shall come from translation resources, so that adding a language requires only adding resources.
- Priority: MVP · Source: conops §3.6, conops §10
- AC:
  1. Adding a test language file adds a language without a code change.
     **NFR-1003: Units and time**
     The system shall store all times in UTC and display them in the C2 user's or device's local time zone, and shall use metric units.
- Priority: MVP · Source: conops §3.6, DM-13
- AC:
  1. Times shown on C2 and mobile match local time; stored times are UTC.

### 5.11 Extensibility and Contracts (NFR-11xx)

**NFR-1101: New location sources without core change**
A new location source type shall be addable without modifying the coverage, map, incident, or tasking capabilities.

- Priority: MVP · Source: C-3, vision §8.2, vision §7
- AC:
  1. The simulator is implemented solely through the public location report contract (FR-501, FR-513).
     **NFR-1102: Contract-first interfaces**
     Every interface between components shall be defined in `docs/icd/` before implementation, and shall evolve backward-compatibly. A breaking change requires a new contract version and an ADR.
- Priority: MVP · Source: vision §8.2
- AC:
  1. CI contract tests fail when an implementation diverges from its ICD.
     **NFR-1103: Open catalogs**
     Incident types, reference point types, qualification tags, task types, report types, and alert types shall be extensible without changing existing contracts.
- Priority: MVP · Source: vision §8.1, conops §2.3, conops §4.3, conops §4.5
- AC:
  1. Adding an entry to each catalog requires no contract change.
     **NFR-1104: Module independence**
     A change confined to one functional area shall not require changes in another area's implementation, except through its published contracts.
- Priority: MVP · Source: vision §8.2, vision §8.3
- AC:
  1. Architecture review in PDR/CDR; each area's tests run independently.
     **NFR-1105: Deterministic simulation**
     The simulator shall support deterministic runs, so that the same seed and configuration produce the same tracks, enabling repeatable automated tests and demos.
- Priority: MVP · Source: C-4, OS-16, vision §8.3
- AC:
  1. Two runs with the same seed produce identical report sequences.

---

## 6. Constraints

Engineering and technology constraints are defined in the vision and are not restated as requirements:

- vision §11 (CON-1 to CON-6): solo developer, zero budget, .NET backend, Android + iOS, no Mac, iOS distribution limits.
- vision §8.3: microservices, unit tests in the Definition of Done, containerization, CI, Kubernetes as a future target.
  Constraints added by this SRS:

| ID        | Constraint                                                                                                                                                                                                                                                                         | Related                          |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| CON-SRS-1 | **No real personal data** (of users, searchers, or subjects) may be entered into or processed by the system until OQ-S4 (retention, pseudonymization, and sensitive-data policy) is closed with legal review. Until then, only synthetic data is used, in Exercise-mode incidents. | OQ-S4, FR-202, FR-208, vision §5 |

---

## 7. Assumptions

All assumptions below were approved by the Product Owner on 2026-11-25. Assumptions marked with a ConOps open question (OQ-nn) answer that question for the SRS. They can be revisited through the normal change process.

| ID       | Assumption                                                                                                                                                                                                               | Related                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| A-SRS-1  | Logout must never silently create an unaccounted searcher.                                                                                                                                                               | FR-103                     |
| A-SRS-2  | Revoking a qualification never disrupts an operation already in progress; C2 is warned instead.                                                                                                                          | FR-110                     |
| A-SRS-3  | Open self-registration is acceptable, because control is applied at incident join (approval and Casual restrictions), not at account creation.                                                                           | FR-101                     |
| A-SRS-4  | With a single organization, global C2 roles may access all incidents.                                                                                                                                                    | FR-119                     |
| A-SRS-5  | Continued telemetry after loss of access applies to the incident-wide disconnect and to demobilization. For a blocked or removed user, telemetry stops, and accountability is preserved through the accountability list. | FR-113, FR-319             |
| A-SRS-6  | C2 can add reference points manually in MVP, while the search area remains one circle around the primary reference point. This resolves the difference between conops §4.4 and OS-08.1.                                  | FR-206, FR-207             |
| A-SRS-7  | "Search ended" is modeled as the Demobilizing sub-status of Open; the incident state machine (Open → Closed) is unchanged.                                                                                               | FR-211                     |
| A-SRS-8  | Ending the search, closing, and overriding closure are reserved for the Incident Commander. The Exercise Controller holds Incident Commander capabilities in Exercise-mode incidents only.                               | FR-211, FR-213, Appendix A |
| A-SRS-9  | Sensitivity levels are Standard and Sensitive; subject outcomes are Found alive, Found deceased, and Other.                                                                                                              | FR-203, FR-210             |
| A-SRS-10 | Delayed reports whose device time precedes closure (or the end of participation) are accepted.                                                                                                                           | FR-214, FR-516             |
| A-SRS-11 | A Casual searcher cannot scan outside a team, even under direct C2 supervision (conops OQ-01).                                                                                                                           | FR-311                     |
| A-SRS-12 | A missing battery-optimization exemption is always blocking (conops OQ-05).                                                                                                                                              | FR-304                     |
| A-SRS-13 | A participant or team holds at most one active assignment at a time.                                                                                                                                                     | FR-403                     |
| A-SRS-14 | Low-accuracy coverage is counted, but displayed distinctly and reported as a share of coverage %.                                                                                                                        | FR-605                     |
| A-SRS-15 | A sweep-width change applies only to coverage recorded after the change.                                                                                                                                                 | FR-612                     |
| A-SRS-16 | Under safety tracking, location is collected in all non-terminal states, and is not counted as coverage.                                                                                                                 | FR-515                     |
| A-SRS-17 | A Team Leader receives SOS, Lost contact, and Battery critical alerts for their own team's members.                                                                                                                      | FR-805                     |
| A-SRS-18 | Subject-found reports reach only C2, the Incident Commander, and Team Leaders, and are verified by the Incident Commander or a C2 Operator (conops OQ-10).                                                               | FR-809                     |
| A-SRS-19 | The event log is visible only to C2 roles.                                                                                                                                                                               | FR-906                     |
| A-SRS-20 | Field users see only their own position; Team Leaders see their own team.                                                                                                                                                | FR-1005                    |
| A-SRS-21 | The incident-wide disconnect is not reversible in MVP, and blocks new joins (conops OQ-07).                                                                                                                              | FR-1008                    |
| A-SRS-22 | A removed user cannot rejoin the same incident. Removal does not affect global user status (conops OQ-09).                                                                                                               | FR-319                     |
| A-SRS-23 | Backend unavailability is handled by device buffering and ordered ingestion on recovery (conops OQ-08).                                                                                                                  | NFR-304                    |
| A-SRS-24 | Numeric values marked _(initial)_ are starting targets until field testing (conops OQ-03).                                                                                                                               | Section 5                  |
| A-SRS-25 | Simulated searchers join as Trained participants.                                                                                                                                                                        | FR-513                     |

---

## 8. Open Questions

The handling of questions OQ-S1 to OQ-S6 was approved by the Product Owner on 2026-11-25. None blocks Sprint 0 or the first implementation sprints.

| ID    | Question                                                                                                       | Related                           | Approved handling                                                                                                                                           | Status                       |
| ----- | -------------------------------------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| OQ-S1 | A device that is offline when the disconnect is triggered keeps cached incident data until it reconnects.      | FR-1008, FR-1012                  | Residual risk accepted for v1 (synthetic data only). On reconnection the device purges cached incident data immediately (FR-1012). Revisit before real use. | **Closed**                   |
| OQ-S2 | Which devices form the reference environment for the NFRs?                                                     | Section 5                         | The Product Owner's phone, a mid-range Android phone, and Chrome on a desktop computer as the C2 workstation.                                               | **Closed**                   |
| OQ-S3 | Are the initial battery and threshold targets realistic?                                                       | NFR-402, NFR-501                  | Calibrate during the mobile-app sprint.                                                                                                                     | Open (scheduled)             |
| OQ-S4 | Retention period, pseudonymization, and sensitive-data policy for real use (conops OQ-06).                     | FR-1011, CON-SRS-1                | Legal review before any real use. No real personal data until closed (CON-SRS-1).                                                                           | Open (blocks real use only)  |
| OQ-S5 | Automatic deputy rules for a lost Team Leader (conops OQ-02).                                                  | FR-314                            | P3; manual replacement in MVP.                                                                                                                              | Deferred (P3)                |
| OQ-S6 | Field statistics to validate capacity targets (conops OQ-11).                                                  | NFR-201, NFR-202                  | Practitioner interviews.                                                                                                                                    | Open                         |
| OQ-S7 | Which channel does self-service credential recovery use? FR-101 collects no email, and SMS has a cost (CON-2). | FR-118, FR-101, architecture DD-8 | Proposal (not yet approved): optional email at registration, as an SRS change when FR-118 is scheduled.                                                     | Open (scheduled with FR-118) |

---

## 9. Decision Log (SRS process)

| Date       | Decision                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-24 | Functional areas: 10 domain-based areas (Section 3).                                                                                           |
| 2026-11-24 | ID format: blocks of 100 per area (FR-1xx … FR-10xx; NFR blocks likewise).                                                                     |
| 2026-11-24 | Priority scale: MVP (P1), Early (P2), Later (P3), Future-hardware.                                                                             |
| 2026-11-24 | Scope: full requirements for P1 and P2; P3 only as extension points.                                                                           |
| 2026-11-24 | Engineering constraints referenced from the vision, not restated as NFRs.                                                                      |
| 2026-11-24 | Open self-registration; new accounts are Casual (FR-101).                                                                                      |
| 2026-11-24 | Global C2 roles access all incidents in MVP (FR-119).                                                                                          |
| 2026-11-24 | Blocking an active participant cuts access and telemetry and keeps them on the accountability list (FR-113).                                   |
| 2026-11-24 | Manual additional reference points in MVP; single circular search area (FR-206, FR-207).                                                       |
| 2026-11-24 | Demobilizing sub-status for "search ended" (FR-211).                                                                                           |
| 2026-11-24 | End search, close, and override: Incident Commander only (FR-211, FR-213).                                                                     |
| 2026-11-24 | Areas 3–10, NFRs, and assumptions A-SRS-10 to A-SRS-25 drafted under the Product Owner's instruction to complete the SRS.                      |
| 2026-11-24 | Area 1 text kept as approved; reference corrections proposed separately (Section 9.1).                                                         |
| 2026-11-25 | Areas 3–10 and all NFRs approved.                                                                                                              |
| 2026-11-25 | Assumptions A-SRS-1 to A-SRS-25 approved.                                                                                                      |
| 2026-11-25 | OQ-S1 closed: residual risk accepted; added FR-1012 (purge on reconnection after disconnect).                                                  |
| 2026-11-25 | OQ-S2 closed: reference environment defined (Section 5). NFR-502 now applies to each reference mobile device.                                  |
| 2026-11-25 | OQ-S3, OQ-S5, OQ-S6: proposed handling approved.                                                                                               |
| 2026-11-25 | OQ-S4: added constraint CON-SRS-1 (no real personal data until closed).                                                                        |
| 2026-11-25 | SRS v1.0 baselined. Later changes follow the ID rules in Section 2.1 and are recorded here.                                                    |
| 2026-11-25 | v1.1: corrections COR-1 to COR-4 approved by the Product Owner and applied to Area 1 (Section 9.1).                                            |
| 2026-11-25 | v1.1: OQ-S7 recorded (credential recovery channel), raised during architecture work.                                                           |
| 2026-11-25 | Reference C2 workstation specification recorded in `architecture.md` §1.4; the reference Android model remains open by Product Owner decision. |

### 9.1 Corrections to Area 1 (applied in v1.1)

The corrections below were approved by the Product Owner on 2026-11-25 and applied in v1.1. None changes behavior: they replace area-level references, written before the other areas existed, with exact requirement IDs.

| ID    | Requirement      | Previous text                         | Applied text                                  | Reason                                                                |
| ----- | ---------------- | ------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------- |
| COR-1 | FR-103 statement | "(check-out, Area 3)"                 | "(check-out, FR-317)"                         | Exact reference now exists.                                           |
| COR-2 | FR-109 AC 3      | "governed by Area 10 (FR-10xx)"       | "governed by FR-1003"                         | Exact reference now exists.                                           |
| COR-3 | FR-113 AC 1      | "Within the NFR propagation time"     | "Within the propagation time (NFR-104)"       | Links the AC to its measurable NFR; without it, AC 1 is not testable. |
| COR-4 | FR-113 AC 4      | "C2 overrides with a reason (Area 2)" | "C2 overrides with a reason (FR-212, FR-213)" | Exact references now exist.                                           |

Editorial note: to keep one format across the document, the Priority, Source, Capability, and Client lines of every requirement, including Area 1, are shown on a single line separated by "·". Their content is unchanged.

---

## 10. Traceability Matrix

Generated from the Source field of every requirement. Every requirement traces to at least one vision or ConOps item. All ConOps scenarios (OS-01 to OS-17) and degraded modes (DM-01 to DM-14) are covered.

### 10.1 Source → Requirements

| Source             | Requirements                                                                                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G-1                | FR-601, FR-614, FR-701, FR-708, NFR-101, NFR-105                                                                                                                  |
| G-2                | FR-201, FR-216, FR-401                                                                                                                                            |
| G-3                | FR-101, FR-116, FR-118, FR-301, NFR-902, NFR-905                                                                                                                  |
| G-4                | FR-102, FR-105, FR-113, FR-115, FR-515, FR-906, FR-1001, FR-1007, FR-1008, FR-1012, NFR-601, NFR-602, NFR-603, NFR-604, NFR-605                                   |
| G-5                | FR-701, FR-711, NFR-106, NFR-904                                                                                                                                  |
| C-1                | FR-701, FR-703, FR-704, FR-705, NFR-101, NFR-106                                                                                                                  |
| C-2                | FR-601, FR-603, FR-606, FR-610, FR-611, FR-612, FR-702, NFR-401                                                                                                   |
| C-3                | FR-501, NFR-403, NFR-1101                                                                                                                                         |
| C-4                | FR-513, FR-514, NFR-1105                                                                                                                                          |
| C-6                | FR-214, FR-502, FR-505, FR-506, FR-516, FR-607, NFR-301, NFR-302, NFR-802                                                                                         |
| C-7                | FR-201, FR-202, FR-208                                                                                                                                            |
| C-8                | FR-901, FR-905                                                                                                                                                    |
| C-9                | FR-101, FR-102                                                                                                                                                    |
| vision §4          | FR-101, FR-107, FR-706                                                                                                                                            |
| vision §5          | FR-119, FR-202, FR-215, NFR-201, NFR-202, NFR-203                                                                                                                 |
| vision §7          | FR-701, NFR-401, NFR-1101                                                                                                                                         |
| vision §8.1        | FR-115, FR-1004, FR-1005, FR-1010, NFR-106, NFR-107, NFR-601, NFR-606, NFR-701, NFR-702, NFR-904, NFR-1103                                                        |
| vision §8.2        | FR-501, FR-506, FR-1006, NFR-403, NFR-803, NFR-1101, NFR-1102, NFR-1104                                                                                           |
| vision §8.3        | NFR-801, NFR-803, NFR-1104, NFR-1105                                                                                                                              |
| vision §9.2        | FR-812, FR-815, FR-907                                                                                                                                            |
| vision §9.3        | FR-615, NFR-403                                                                                                                                                   |
| vision A-5         | NFR-502                                                                                                                                                           |
| vision R-1         | FR-603, FR-606, NFR-401                                                                                                                                           |
| vision R-2         | NFR-302, NFR-501, NFR-502                                                                                                                                         |
| vision R-7         | FR-1004, FR-1005, FR-1010, NFR-701                                                                                                                                |
| research finding 2 | NFR-305                                                                                                                                                           |
| research finding 5 | FR-201, NFR-901                                                                                                                                                   |
| research finding 6 | FR-101, NFR-202, NFR-902                                                                                                                                          |
| research finding 7 | FR-1006, FR-1007, FR-1008, FR-1012, NFR-701                                                                                                                       |
| research finding 9 | NFR-1001                                                                                                                                                          |
| conops A-1         | FR-213, FR-706                                                                                                                                                    |
| conops A-3         | FR-316, FR-1005                                                                                                                                                   |
| conops A-5         | FR-311                                                                                                                                                            |
| conops A-6         | FR-104, FR-108, FR-110, FR-114, FR-117                                                                                                                            |
| conops A-7         | FR-513                                                                                                                                                            |
| conops A-8         | FR-501, FR-513                                                                                                                                                    |
| conops §2.3        | FR-105, FR-106, FR-107, FR-109, FR-112, FR-215, FR-302, FR-309, NFR-1103                                                                                          |
| conops §2.4        | FR-111, FR-305, FR-306, FR-311, FR-312                                                                                                                            |
| conops §2.5        | FR-209, FR-406, FR-906, FR-1001, FR-1002, FR-1003, FR-1006, NFR-702                                                                                               |
| conops §3.1        | FR-202, NFR-203                                                                                                                                                   |
| conops §3.2        | FR-615                                                                                                                                                            |
| conops §3.3        | FR-505, FR-819, NFR-301, NFR-305                                                                                                                                  |
| conops §3.4        | FR-304, FR-501, NFR-501, NFR-905                                                                                                                                  |
| conops §3.6        | NFR-1001, NFR-1002, NFR-1003                                                                                                                                      |
| conops §3.7        | FR-303, FR-515, FR-909, FR-1010, FR-1011, NFR-804                                                                                                                 |
| conops §4.1        | FR-203                                                                                                                                                            |
| conops §4.2        | FR-208, FR-210                                                                                                                                                    |
| conops §4.3        | FR-205, FR-206, FR-814, NFR-1103                                                                                                                                  |
| conops §4.4        | FR-207                                                                                                                                                            |
| conops §4.5        | FR-401, FR-402, FR-403, FR-404, FR-407, FR-408, FR-412, FR-612, NFR-1103                                                                                          |
| conops §4.6        | FR-309                                                                                                                                                            |
| conops §4.7        | FR-504, FR-508, FR-509, FR-510, FR-511, FR-703, FR-811, NFR-102, NFR-103, NFR-303                                                                                 |
| conops §4.8        | FR-601, FR-602, FR-605, FR-610                                                                                                                                    |
| conops §4.9        | FR-212, FR-306, FR-307, FR-317, FR-503, NFR-603                                                                                                                   |
| conops §4.10       | FR-801, FR-802, FR-803, FR-804, FR-805, FR-902, NFR-107                                                                                                           |
| conops §4.11       | FR-901, FR-902, FR-903, FR-904                                                                                                                                    |
| conops §7          | FR-402                                                                                                                                                            |
| conops §8          | FR-308, FR-609                                                                                                                                                    |
| conops §10         | FR-205, FR-402, FR-602, FR-709, NFR-1002                                                                                                                          |
| OS-01              | FR-201, FR-203, FR-204, FR-207, FR-208, FR-209, FR-705, FR-707, FR-901, NFR-901                                                                                   |
| OS-02              | FR-101, FR-209, FR-301, FR-303, FR-304, FR-305, FR-306, FR-308, FR-320, FR-805, FR-1002, NFR-902                                                                  |
| OS-03              | FR-305, FR-309, FR-310, FR-312, FR-313, FR-315, FR-316                                                                                                            |
| OS-04              | FR-401, FR-403, FR-404, FR-405, FR-406, FR-407, FR-408, FR-409, FR-612, FR-613, FR-707, FR-805, FR-818                                                            |
| OS-05              | FR-406, FR-408, FR-502, FR-503, FR-504, FR-512, FR-601, FR-604, FR-613, NFR-603                                                                                   |
| OS-06              | FR-119, FR-215, FR-216, FR-308, FR-608, FR-609, FR-611, FR-702, FR-703, FR-704, FR-708, FR-709, FR-710, FR-711, FR-801, FR-903, FR-905, NFR-101, NFR-104, NFR-105 |
| OS-07              | FR-204, FR-206, FR-211, FR-608, FR-614, FR-706, FR-809                                                                                                            |
| OS-08              | FR-206, FR-313, FR-405, FR-409, FR-410, FR-707                                                                                                                    |
| OS-09              | FR-509, FR-811, FR-816, FR-817, FR-818, FR-819, NFR-103                                                                                                           |
| OS-10              | FR-508, FR-802, FR-806, FR-807, FR-808, FR-810, FR-812, FR-813, FR-814, FR-815, NFR-102, NFR-303, NFR-903                                                         |
| OS-11              | FR-103, FR-317, FR-318, FR-320, FR-409, FR-411                                                                                                                    |
| OS-12              | FR-210, FR-211, FR-407, FR-412, FR-515, FR-802, FR-806, FR-809, FR-811, NFR-102                                                                                   |
| OS-13              | FR-103, FR-113, FR-212, FR-213, FR-214, FR-316, FR-902, FR-1004, FR-1011                                                                                          |
| OS-14              | FR-113, FR-319, FR-516, FR-1009, FR-1011                                                                                                                          |
| OS-15              | FR-509, FR-515, FR-902, FR-1008, FR-1012, NFR-103, NFR-606                                                                                                        |
| OS-16              | FR-217, FR-513, FR-514, NFR-201, NFR-1105                                                                                                                         |
| OS-17              | FR-902, FR-907, FR-908, FR-909, FR-910                                                                                                                            |
| DM-01              | FR-214, FR-505, FR-506, FR-508, FR-511, FR-607, NFR-301, NFR-302, NFR-402                                                                                         |
| DM-02              | FR-101, FR-511, FR-704, FR-805, FR-1004, NFR-402                                                                                                                  |
| DM-03              | FR-502, FR-508, FR-510, FR-511, FR-805, NFR-402                                                                                                                   |
| DM-04              | FR-512, FR-603, FR-605, FR-606, NFR-402                                                                                                                           |
| DM-05              | FR-304, NFR-502                                                                                                                                                   |
| DM-06              | FR-304                                                                                                                                                            |
| DM-07              | FR-806, FR-807                                                                                                                                                    |
| DM-08              | FR-311, FR-314, FR-805                                                                                                                                            |
| DM-09              | FR-709                                                                                                                                                            |
| DM-10              | FR-802                                                                                                                                                            |
| DM-11              | FR-604, NFR-402                                                                                                                                                   |
| DM-12              | FR-212, FR-213                                                                                                                                                    |
| DM-13              | FR-502, FR-507, NFR-1003                                                                                                                                          |
| DM-14              | FR-214, FR-505, FR-506, NFR-304, NFR-801, NFR-802                                                                                                                 |
| conops OQ-03       | NFR-402                                                                                                                                                           |
| conops OQ-04       | FR-1001                                                                                                                                                           |
| conops OQ-08       | NFR-304                                                                                                                                                           |
| conops OQ-10       | FR-809                                                                                                                                                            |

### 10.2 Requirement → Sources

| Requirement | Title                                        | Priority        | Sources                                                                                                |
| ----------- | -------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------ |
| FR-101      | User registration                            | MVP             | C-9, G-3, vision §4 (Casual = registered user), OS-02.1, DM-02 (phone shown to C2), research finding 6 |
| FR-102      | Login                                        | MVP             | C-9, G-4                                                                                               |
| FR-103      | Logout and active participation              | MVP             | OS-11, OS-13 (accountability)                                                                          |
| FR-104      | Initial administrator                        | MVP             | conops A-6                                                                                             |
| FR-105      | Capability-based authorization               | MVP             | conops §2.3, G-4                                                                                       |
| FR-106      | Roles as fixed capability bundles            | MVP             | conops §2.3 (bundles fixed in configuration in P1)                                                     |
| FR-107      | Effective capabilities                       | MVP             | conops §2.3 (one person, several roles), vision §4                                                     |
| FR-108      | Global role assignment                       | MVP             | conops A-6, §2.3                                                                                       |
| FR-109      | Qualification catalog                        | MVP             | conops §2.3 (open list), §2.5 (sensitive qualifications)                                               |
| FR-110      | Qualification assignment                     | MVP             | conops A-6, §2.3                                                                                       |
| FR-111      | Trust level derivation                       | MVP             | conops §2.4                                                                                            |
| FR-112      | Incident-scoped appointments                 | MVP             | conops §2.3                                                                                            |
| FR-113      | Global block                                 | MVP             | OS-14.2–3, OS-13, G-4                                                                                  |
| FR-114      | User administration view                     | MVP             | conops A-6                                                                                             |
| FR-115      | Administrative audit trail                   | MVP             | G-4, vision §8.1 (security from day one)                                                               |
| FR-116      | Own profile                                  | Early           | G-3                                                                                                    |
| FR-117      | Credential reset by administrator            | MVP             | conops A-6                                                                                             |
| FR-118      | Self-service credential recovery             | Early           | G-3                                                                                                    |
| FR-119      | C2 access to incidents                       | MVP             | vision §5 (single organization), OS-06.6                                                               |
| FR-201      | Open an incident with minimum data           | MVP             | OS-01.2, OS-01.3, G-2, C-7, research finding 5                                                         |
| FR-202      | Incident mode                                | MVP             | conops §3.1, vision §5, C-7                                                                            |
| FR-203      | Incident type and sensitivity                | MVP             | OS-01.5, conops §4.1                                                                                   |
| FR-204      | Edit incident details                        | MVP             | OS-01.4, OS-01.5, OS-07.2                                                                              |
| FR-205      | Reference point model                        | MVP             | conops §4.3, conops §10                                                                                |
| FR-206      | Manage reference points                      | MVP             | OS-08.1, OS-07.2, conops §4.3                                                                          |
| FR-207      | Search area                                  | MVP             | conops §4.4, OS-01.3                                                                                   |
| FR-208      | Subjects                                     | MVP             | OS-01.4, conops §4.2, C-7                                                                              |
| FR-209      | Edit subject profile                         | MVP             | OS-01.4, OS-02.6, conops §2.5                                                                          |
| FR-210      | Resolve a subject                            | MVP             | OS-12.3, OS-12.4, conops §4.2                                                                          |
| FR-211      | End search (demobilization)                  | MVP             | OS-12.5, OS-12.6, OS-12.7, OS-07.2                                                                     |
| FR-212      | Accountability list                          | MVP             | OS-13.1, OS-13.2, DM-12, conops §4.9                                                                   |
| FR-213      | Close an incident                            | MVP             | OS-13.3, OS-13.4, DM-12, conops A-1                                                                    |
| FR-214      | Effects of closure                           | MVP             | OS-13.5, C-6, DM-01, DM-14                                                                             |
| FR-215      | Concurrent incidents                         | MVP             | vision §5, OS-06.6, conops §2.3                                                                        |
| FR-216      | Incident list (C2)                           | MVP             | OS-06.6, G-2                                                                                           |
| FR-217      | Exercise indication                          | MVP             | OS-16.2                                                                                                |
| FR-301      | Field incident list                          | MVP             | OS-02.1, G-3                                                                                           |
| FR-302      | One incident at a time                       | MVP             | conops §2.3                                                                                            |
| FR-303      | Join request with data notice                | MVP             | OS-02.2, conops §3.7                                                                                   |
| FR-304      | Readiness check                              | MVP             | OS-02.3, DM-05, DM-06, conops §3.4                                                                     |
| FR-305      | Join approval by trust level                 | MVP             | OS-02.4, OS-03.3, conops §2.4                                                                          |
| FR-306      | Awaiting team                                | MVP             | OS-02.5, conops §2.4, conops §4.9                                                                      |
| FR-307      | Participation state model                    | MVP             | conops §4.9                                                                                            |
| FR-308      | C2 participant list                          | MVP             | OS-02.6, OS-06.1, conops §8                                                                            |
| FR-309      | Create team and appoint Team Leader          | MVP             | OS-03.1, conops §4.6, conops §2.3                                                                      |
| FR-310      | Team invitations                             | MVP             | OS-03.2                                                                                                |
| FR-311      | Casual searchers work in teams               | MVP             | conops §2.4, conops A-5, DM-08                                                                         |
| FR-312      | Independent participants                     | MVP             | OS-03.4, conops §2.4                                                                                   |
| FR-313      | Move participants between teams              | MVP             | OS-08.1, OS-03                                                                                         |
| FR-314      | Team without a leader                        | MVP             | DM-08                                                                                                  |
| FR-315      | Team overview in C2                          | MVP             | OS-03.5                                                                                                |
| FR-316      | Team Leader field view                       | MVP             | conops A-3, OS-03, OS-13.1                                                                             |
| FR-317      | End participation (check-out)                | MVP             | OS-11.1, OS-11.2, OS-11.3, conops §4.9                                                                 |
| FR-318      | Release by C2                                | MVP             | OS-11.5                                                                                                |
| FR-319      | Remove from incident                         | MVP             | OS-14.1, OS-14.3                                                                                       |
| FR-320      | Rejoin after check-out                       | MVP             | OS-11.1, OS-02                                                                                         |
| FR-401      | Create an area task                          | MVP             | OS-04.1, conops §4.5, G-2                                                                              |
| FR-402      | Task model extensibility                     | MVP             | conops §4.5, conops §7, conops §10                                                                     |
| FR-403      | Assign a task                                | MVP             | OS-04.2, conops §4.5                                                                                   |
| FR-404      | Accept or reject an assignment               | MVP             | OS-04.4, conops §4.5                                                                                   |
| FR-405      | Team Leader distributes the team's task      | MVP             | OS-04.3, OS-08.3                                                                                       |
| FR-406      | Field task view                              | MVP             | OS-04.5, OS-05.3, conops §2.5                                                                          |
| FR-407      | Task lifecycle                               | MVP             | conops §4.5, OS-04, OS-12.6                                                                            |
| FR-408      | Report task outcome                          | MVP             | OS-05.6, OS-04, conops §4.5                                                                            |
| FR-409      | C2 task queue                                | MVP             | OS-08.2, OS-04.4, OS-11.4                                                                              |
| FR-410      | Re-tasking                                   | MVP             | OS-08.1, OS-08.4                                                                                       |
| FR-411      | Assignee leaves without outcome              | MVP             | OS-11.4                                                                                                |
| FR-412      | Close or suspend tasks                       | MVP             | OS-12.6, conops §4.5                                                                                   |
| FR-501      | Location source abstraction                  | MVP             | C-3, vision §8.2, conops §3.4, conops A-8                                                              |
| FR-502      | Location report content                      | MVP             | C-6, OS-05.2, DM-03, DM-13                                                                             |
| FR-503      | Start, pause, and resume scanning            | MVP             | OS-05.1, OS-05.4, conops §4.9                                                                          |
| FR-504      | Sampling and routine upload                  | MVP             | OS-05.2, conops §4.7                                                                                   |
| FR-505      | On-device buffering                          | MVP             | C-6, DM-01, DM-14, conops §3.3                                                                         |
| FR-506      | Delayed, duplicate, and out-of-order reports | MVP             | C-6, DM-01, DM-14, vision §8.2                                                                         |
| FR-507      | Device clock skew                            | MVP             | DM-13                                                                                                  |
| FR-508      | Priority channel, field to C2                | MVP             | conops §4.7, OS-10.1, DM-01, DM-03                                                                     |
| FR-509      | Priority channel, C2 to field                | MVP             | conops §4.7, OS-09.6, OS-15.2                                                                          |
| FR-510      | Battery reporting                            | MVP             | DM-03, conops §4.7                                                                                     |
| FR-511      | Communication status                         | MVP             | DM-01, DM-02, DM-03, conops §4.7                                                                       |
| FR-512      | Position accuracy indication                 | MVP             | OS-05.3, DM-04                                                                                         |
| FR-513      | Simulated searchers                          | MVP             | C-4, OS-16.3, conops A-7, conops A-8                                                                   |
| FR-514      | Simulated searcher sweeps an assigned task   | Early           | C-4, OS-16.4                                                                                           |
| FR-515      | Time-boxed location collection               | MVP             | conops §3.7, OS-12.7, OS-15.4, G-4                                                                     |
| FR-516      | Reports from ended participations            | MVP             | C-6, OS-14.1, FR-214                                                                                   |
| FR-601      | Area coverage from tracks                    | MVP             | C-2, G-1, conops §4.8, OS-05                                                                           |
| FR-602      | Coverage type and depth                      | MVP             | conops §4.8, conops §10                                                                                |
| FR-603      | Outlier filtering                            | MVP             | C-2, DM-04, R-1                                                                                        |
| FR-604      | On-foot speed threshold                      | MVP             | OS-05.5, DM-11                                                                                         |
| FR-605      | Low-accuracy segments                        | MVP             | conops §4.8, DM-04                                                                                     |
| FR-606      | Gaps are not bridged                         | MVP             | R-1, C-2, DM-04                                                                                        |
| FR-607      | Coverage back-fill                           | MVP             | DM-01, C-6                                                                                             |
| FR-608      | Coverage percentage                          | MVP             | OS-06.2, OS-07.1                                                                                       |
| FR-609      | Coverage attribution                         | MVP             | OS-06.2, conops §8                                                                                     |
| FR-610      | Estimate marking                             | MVP             | C-2, conops §4.8                                                                                       |
| FR-611      | Raw tracks                                   | MVP             | C-2, OS-06.2                                                                                           |
| FR-612      | Sweep width configuration                    | MVP             | C-2, OS-04.1, conops §4.5                                                                              |
| FR-613      | Own coverage on the device                   | MVP             | OS-04.5, OS-05.3                                                                                       |
| FR-614      | Search-area gaps                             | MVP             | OS-07.1, G-1                                                                                           |
| FR-615      | Terrain-aware coverage (extension point)     | Future-hardware | vision §9.3, conops §3.2                                                                               |
| FR-701      | Interactive 3D map                           | MVP             | C-1, G-1, G-5, vision §7                                                                               |
| FR-702      | Map layers                                   | MVP             | OS-06.1, OS-06.2, C-2                                                                                  |
| FR-703      | Live participant display                     | MVP             | OS-06.1, C-1, conops §4.7                                                                              |
| FR-704      | Participant details panel                    | MVP             | OS-06.1, C-1, DM-02                                                                                    |
| FR-705      | Subject panel                                | MVP             | C-1, OS-01.4                                                                                           |
| FR-706      | Commander summary                            | MVP             | OS-07.1, conops A-1, vision §4                                                                         |
| FR-707      | Map editing                                  | MVP             | OS-01.2, OS-04.1, OS-08.1                                                                              |
| FR-708      | Shared real-time state                       | MVP             | OS-06.5, G-1                                                                                           |
| FR-709      | Stale action rejection                       | MVP             | OS-06.5, DM-09, conops §10                                                                             |
| FR-710      | Incident switching and cross-incident alerts | MVP             | OS-06.6                                                                                                |
| FR-711      | Map navigation aids                          | MVP             | OS-06, G-5                                                                                             |
| FR-801      | Alert levels                                 | MVP             | conops §4.10, OS-06.3                                                                                  |
| FR-802      | Critical alerts                              | MVP             | conops §4.10, DM-10, OS-10, OS-12                                                                      |
| FR-803      | Warning alerts                               | MVP             | conops §4.10                                                                                           |
| FR-804      | Info notifications                           | MVP             | conops §4.10                                                                                           |
| FR-805      | MVP alert catalog                            | MVP             | conops §4.10, DM-02, DM-03, DM-08, OS-02.3, OS-04.4, FR-110                                            |
| FR-806      | One-tap critical actions                     | MVP             | OS-10.1, OS-12.1, DM-07                                                                                |
| FR-807      | False alarm cancellation                     | MVP             | OS-10.1, DM-07                                                                                         |
| FR-808      | SOS lifecycle                                | MVP             | OS-10.5                                                                                                |
| FR-809      | Subject-found distribution and verification  | MVP             | OS-12.2, OS-12.3, OS-07.3, conops OQ-10                                                                |
| FR-810      | Critical finding                             | MVP             | OS-10.1, OS-10.2                                                                                       |
| FR-811      | Critical broadcast                           | MVP             | OS-09.6, OS-12.5, conops §4.7                                                                          |
| FR-812      | Field reports                                | Early           | OS-10.2, vision §9.2                                                                                   |
| FR-813      | Finding lifecycle                            | Early           | OS-10.3                                                                                                |
| FR-814      | Verified finding as a reference point        | Early           | OS-10.4, conops §4.3                                                                                   |
| FR-815      | Findings on the map                          | Early           | vision §9.2, OS-10                                                                                     |
| FR-816      | Broadcast messages                           | Early           | OS-09.1                                                                                                |
| FR-817      | Team chat                                    | Early           | OS-09.2                                                                                                |
| FR-818      | Direct messages                              | Early           | OS-09.3, OS-09.4, OS-04.6                                                                              |
| FR-819      | Message content and delivery                 | Early           | OS-09.5, conops §3.3                                                                                   |
| FR-901      | Incident event log                           | MVP             | C-8, conops §4.11, OS-01.7                                                                             |
| FR-902      | Automatic events                             | MVP             | conops §4.11, conops §4.10, OS-13.3, OS-15.5, OS-17.3                                                  |
| FR-903      | Manual entries                               | MVP             | OS-06.4, conops §4.11                                                                                  |
| FR-904      | Append-only log                              | MVP             | conops §4.11                                                                                           |
| FR-905      | Log view                                     | MVP             | OS-06.4, C-8                                                                                           |
| FR-906      | Log visibility                               | MVP             | G-4, conops §2.5                                                                                       |
| FR-907      | Export tracks and coverage                   | Early           | OS-17.1, vision §9.2                                                                                   |
| FR-908      | Export event log                             | Early           | OS-17.1                                                                                                |
| FR-909      | Anonymized export                            | Early           | OS-17.2, conops §3.7                                                                                   |
| FR-910      | Export control                               | Early           | OS-17.3                                                                                                |
| FR-1001     | Subject profile visibility tiers             | MVP             | conops §2.5, G-4, conops OQ-04                                                                         |
| FR-1002     | Visibility by participation state            | MVP             | conops §2.5, OS-02                                                                                     |
| FR-1003     | Sensitive qualifications                     | MVP             | conops §2.5, FR-109                                                                                    |
| FR-1004     | Participant personal data minimization       | MVP             | vision §8.1, R-7, OS-13.2, DM-02                                                                       |
| FR-1005     | Location visibility                          | MVP             | vision §8.1, R-7, conops A-3                                                                           |
| FR-1006     | Separation of sensitive subject data         | MVP             | vision §8.2, research finding 7, conops §2.5                                                           |
| FR-1007     | Sensitive data access record                 | Early           | research finding 7, G-4                                                                                |
| FR-1008     | Incident-wide disconnect (kill-switch)       | MVP             | OS-15.1, OS-15.2, OS-15.3, OS-15.4, OS-15.5, G-4, research finding 7                                   |
| FR-1009     | Purge on removal or block                    | MVP             | OS-14.1, OS-14.2, FR-113, FR-319                                                                       |
| FR-1010     | Purge on check-out and closure               | MVP             | vision §8.1, conops §3.7, R-7                                                                          |
| FR-1011     | Data retention                               | MVP             | conops §3.7, OS-13.5, OS-14.3                                                                          |
| FR-1012     | Purge on reconnection after disconnect       | MVP             | OS-15.2, G-4, research finding 7                                                                       |
| NFR-101     | Location display latency                     | MVP             | G-1, OS-06.1, C-1                                                                                      |
| NFR-102     | Priority event latency (field to C2)         | MVP             | conops §4.7, OS-10.1, OS-12.1                                                                          |
| NFR-103     | Priority message latency (C2 to field)       | MVP             | conops §4.7, OS-09.6, OS-15.2                                                                          |
| NFR-104     | Propagation time                             | MVP             | OS-06.5, FR-108, FR-113                                                                                |
| NFR-105     | Coverage update latency                      | MVP             | OS-06.2, G-1                                                                                           |
| NFR-106     | C2 rendering fluency                         | MVP             | G-5, C-1, vision §8.1                                                                                  |
| NFR-107     | Critical alert precedence                    | MVP             | vision §8.1, conops §4.10                                                                              |
| NFR-201     | MVP capacity                                 | MVP             | vision §5, OS-16.3                                                                                     |
| NFR-202     | Growth capacity                              | Later           | vision §5, research finding 6                                                                          |
| NFR-203     | Incident duration                            | MVP             | vision §5, conops §3.1                                                                                 |
| NFR-301     | Device buffer capacity                       | MVP             | DM-01, C-6, conops §3.3                                                                                |
| NFR-302     | No silent data loss                          | MVP             | DM-01, R-2, C-6                                                                                        |
| NFR-303     | Durable priority events                      | MVP             | conops §4.7, OS-10.1                                                                                   |
| NFR-304     | Backend outage tolerance                     | MVP             | DM-14, conops OQ-08                                                                                    |
| NFR-305     | Weak links                                   | MVP             | conops §3.3, research finding 2                                                                        |
| NFR-401     | Honest accuracy                              | MVP             | C-2, R-1, vision §7                                                                                    |
| NFR-402     | Configurable quality thresholds              | MVP             | conops OQ-03, DM-01, DM-02, DM-03, DM-04, DM-11                                                        |
| NFR-403     | High-precision sources                       | Future-hardware | vision §9.3, C-3, vision §8.2                                                                          |
| NFR-501     | Battery consumption                          | MVP             | conops §3.4, R-2                                                                                       |
| NFR-502     | Background continuity                        | MVP             | R-2, vision A-5, DM-05                                                                                 |
| NFR-601     | Encryption in transit                        | MVP             | G-4, vision §8.1                                                                                       |
| NFR-602     | Credential protection                        | MVP             | G-4                                                                                                    |
| NFR-603     | Session lifetime                             | MVP             | G-4, OS-05, conops §4.9                                                                                |
| NFR-604     | Login abuse protection                       | MVP             | G-4                                                                                                    |
| NFR-605     | Security event log                           | MVP             | G-4, FR-105                                                                                            |
| NFR-606     | Device data protection                       | MVP             | OS-15.2, vision §8.1                                                                                   |
| NFR-701     | Data classification                          | MVP             | vision §8.1, R-7, research finding 7                                                                   |
| NFR-702     | Minimal field exposure                       | MVP             | vision §8.1, conops §2.5                                                                               |
| NFR-801     | Component restart                            | MVP             | DM-14, vision §8.3                                                                                     |
| NFR-802     | Acknowledge after persist                    | MVP             | C-6, DM-14                                                                                             |
| NFR-803     | Fault isolation                              | MVP             | vision §8.2, vision §8.3                                                                               |
| NFR-804     | Backup and restore                           | Later           | conops §3.7                                                                                            |
| NFR-901     | Fast incident opening                        | MVP             | OS-01, research finding 5                                                                              |
| NFR-902     | Fast join                                    | MVP             | OS-02, G-3, research finding 6                                                                         |
| NFR-903     | Critical actions reachable                   | MVP             | OS-10.1                                                                                                |
| NFR-904     | Legibility                                   | MVP             | G-5, vision §8.1                                                                                       |
| NFR-905     | Field usability                              | MVP             | G-3, conops §3.4                                                                                       |
| NFR-1001    | Hebrew and English                           | MVP             | conops §3.6, research finding 9                                                                        |
| NFR-1002    | Language-neutral backend                     | MVP             | conops §3.6, conops §10                                                                                |
| NFR-1003    | Units and time                               | MVP             | conops §3.6, DM-13                                                                                     |
| NFR-1101    | New location sources without core change     | MVP             | C-3, vision §8.2, vision §7                                                                            |
| NFR-1102    | Contract-first interfaces                    | MVP             | vision §8.2                                                                                            |
| NFR-1103    | Open catalogs                                | MVP             | vision §8.1, conops §2.3, conops §4.3, conops §4.5                                                     |
| NFR-1104    | Module independence                          | MVP             | vision §8.2, vision §8.3                                                                               |
| NFR-1105    | Deterministic simulation                     | MVP             | C-4, OS-16, vision §8.3                                                                                |

---

## Appendix A: Capability Matrix

Legend: ✔ granted · **E** granted only in Exercise-mode incidents · **T** granted only for the Team Leader's own team (incident-scoped appointment, FR-112). The **Trained** column also applies to TL-qualified users. A user's effective capabilities are the union of all their roles (FR-107).

| Capability                      | Admin | IC  | C2 Op | Ex Ctrl | TL  | Trained | Casual | Used by                                                |
| ------------------------------- | ----- | --- | ----- | ------- | --- | ------- | ------ | ------------------------------------------------------ |
| `accountability.view`           |       | ✔  | ✔    | ✔      | T   |         |        | FR-212                                                 |
| `alerts.acknowledge`            |       | ✔  | ✔    | ✔      |     |         |        | FR-802, FR-803                                         |
| `alerts.subjectfound.receive`   |       | ✔  | ✔    | ✔      | ✔  |         |        | FR-809                                                 |
| `audit.view`                    | ✔    |     |       |         |     |         |        | FR-115                                                 |
| `broadcast.critical.send`       |       | ✔  | ✔    | E       |     |         |        | FR-811                                                 |
| `c2.view`                       |       | ✔  | ✔    | ✔      |     |         |        | FR-701                                                 |
| `findings.manage`               |       | ✔  | ✔    | E       |     |         |        | FR-813, FR-814                                         |
| `incidents.close`               |       | ✔  |       | E       |     |         |        | FR-213                                                 |
| `incidents.close.override`      |       | ✔  |       | E       |     |         |        | FR-213                                                 |
| `incidents.create`              |       | ✔  | ✔    | E       |     |         |        | FR-201                                                 |
| `incidents.edit`                |       | ✔  | ✔    | E       |     |         |        | FR-204                                                 |
| `incidents.endsearch`           |       | ✔  |       | E       |     |         |        | FR-211                                                 |
| `incidents.export`              |       | ✔  | ✔    | E       |     |         |        | FR-907, FR-908, FR-909                                 |
| `incidents.join`                |       |     |       |         |     | ✔      | ✔     | FR-301, FR-303, FR-320                                 |
| `incidents.killswitch`          |       | ✔  |       | E       |     |         |        | FR-1008                                                |
| `incidents.refpoints.manage`    |       | ✔  | ✔    | E       |     |         |        | FR-206, FR-707, FR-814                                 |
| `incidents.searcharea.edit`     |       | ✔  | ✔    | E       |     |         |        | FR-207, FR-707                                         |
| `incidents.settings.edit`       |       | ✔  | ✔    | E       |     |         |        | FR-504, FR-612                                         |
| `incidents.view`                |       | ✔  | ✔    | ✔      |     |         |        | FR-216                                                 |
| `log.view`                      |       | ✔  | ✔    | ✔      |     |         |        | FR-901, FR-905                                         |
| `log.write`                     |       | ✔  | ✔    | ✔      |     |         |        | FR-903                                                 |
| `messages.broadcast`            |       | ✔  | ✔    | E       |     |         |        | FR-816                                                 |
| `messages.send`                 |       | ✔  | ✔    | ✔      | ✔  | ✔      | ✔     | FR-817, FR-818                                         |
| `participants.approve`          |       | ✔  | ✔    | E       | T   |         |        | FR-305                                                 |
| `participants.release`          |       | ✔  | ✔    | E       |     |         |        | FR-318                                                 |
| `participants.remove`           |       | ✔  | ✔    | E       |     |         |        | FR-319                                                 |
| `participants.view`             |       | ✔  | ✔    | ✔      |     |         |        | FR-308, FR-315                                         |
| `qualifications.catalog.manage` | ✔    |     |       |         |     |         |        | FR-109                                                 |
| `reports.critical.send`         |       |     |       |         |     | ✔      | ✔     | FR-806                                                 |
| `reports.send`                  |       |     |       |         |     | ✔      | ✔     | FR-812                                                 |
| `reports.verify`                |       | ✔  | ✔    | E       |     |         |        | FR-809                                                 |
| `scan.operate`                  |       |     |       |         |     | ✔      | ✔     | FR-503                                                 |
| `simulation.manage`             |       |     |       | E       |     |         |        | FR-513, FR-514                                         |
| `sos.resolve`                   |       | ✔  | ✔    | E       |     |         |        | FR-808                                                 |
| `subjects.manage`               |       | ✔  | ✔    | E       |     |         |        | FR-208, FR-209                                         |
| `subjects.resolve`              |       | ✔  |       | E       |     |         |        | FR-210                                                 |
| `subjects.sensitive.audit`      | ✔    | ✔  |       |         |     |         |        | FR-1007                                                |
| `subjects.sensitive.view`       |       | ✔  | ✔    | E       |     |         |        | FR-1001, FR-1006                                       |
| `subjects.view.basic`           |       | ✔  | ✔    | ✔      | ✔  | ✔      | ✔     | FR-1001                                                |
| `subjects.view.extended`        |       | ✔  | ✔    | ✔      | ✔  | ✔      |        | FR-1001                                                |
| `tasks.distribute`              |       |     |       |         | T   |         |        | FR-405                                                 |
| `tasks.manage`                  |       | ✔  | ✔    | E       |     |         |        | FR-401, FR-403, FR-409, FR-410, FR-412, FR-612, FR-707 |
| `tasks.respond`                 |       |     |       |         | T   | ✔      |        | FR-404, FR-408                                         |
| `teams.invite`                  |       | ✔  | ✔    | E       | T   |         |        | FR-310                                                 |
| `teams.manage`                  |       | ✔  | ✔    | E       |     |         |        | FR-309, FR-313, FR-314                                 |
| `users.block`                   | ✔    |     |       |         |     |         |        | FR-113                                                 |
| `users.credentials.reset`       | ✔    |     |       |         |     |         |        | FR-117                                                 |
| `users.qualifications.manage`   | ✔    |     |       |         |     |         |        | FR-110                                                 |
| `users.roles.manage`            | ✔    |     |       |         |     |         |        | FR-108                                                 |
| `users.view`                    | ✔    |     |       |         |     |         |        | FR-114                                                 |

## Appendix B: Summary

| Category | MVP | Early | Later | Future-hardware | Total |
| -------- | --- | ----- | ----- | --------------- | ----- |
| FR       | 134 | 16    | 0     | 1               | 151   |
| NFR      | 42  | 0     | 2     | 1               | 45    |
