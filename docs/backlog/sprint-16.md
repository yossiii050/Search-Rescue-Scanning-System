# Sprint 16: Reaching the People

| Field   | Value                                                                                                                |
| ------- | -------------------------------------------------------------------------------------------------------------------- |
| Date    | 2026-12-29                                                                                                           |
| Planner | Claude Code, at the Product Owner's request                                                                          |
| Status  | **Approved** by the Product Owner on 2027-01-02, with the recommendations of §3                                      |
| Base    | `main` after Sprint 15                                                                                               |
| Related | FR-113, FR-212, FR-511, FR-806, FR-1004, FR-1009, NFR-301, NFR-302, NFR-702; ADR-0002, ADR-0003, ADR-0004, ADR-0019 |

## 1. Goal

Close the MVP gaps that matter when a searcher needs help or must be found. Today the commander has no phone number of any searcher on the incident screens, a text typed after SOS never leaves the phone, and a blocked searcher is not marked on the accountability list.

By the end of the sprint:

1. The commander sees a searcher's phone number on the accountability list and can tell from a Lost contact alert that there is one. A Team Leader sees their team's numbers, and a team member sees the Team Leader's (FR-212 AC 3, FR-511 AC 2, FR-1004).
2. A text added after SOS, Subject found or Critical finding reaches the commander (FR-806 AC 3).
3. A blocked searcher appears on the accountability list as "Blocked: not checked out", and their phone loses the incident data (FR-113 AC 4, FR-1009).
4. An automated test shows that a 30-minute outage loses no location sample (NFR-302 AC 1).

## 2. What was checked

- `UserAuthState` carries no phone, and `operations` never fills `AccountabilityItem.phone`. No other contract of `operations` has a phone. The Lost contact alert is raised with `hasPhone = false` (`TelemetryAlertsConsumer`); its position, the other half of #385, is already there.
- ICD-001 §3.2 says a text added later is not transmitted in v1 (OQ-091); the field app keeps it on the phone and says so.
- `AccountabilityItem` has no blocked mark; #453 records what stays on a blocked phone.

## 3. Decisions for the Product Owner

| #   | Question                                                                                  | Recommendation                                                                                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | How does a phone number reach `operations`? It is personal data (NFR-702).                | A separate contact event from `identity`, consumed by `operations` only, instead of adding the phone to `UserAuthState`, which every service stores. Existing users are published once at upgrade.                                                              |
| D2  | A phone whose clock is ahead by more than 60 s loses its reports (OQ-166, FR-507 AC 2).   | Not in this sprint: accepting the reports is not enough, because coverage compares their time with the server's collection windows. It needs an ADR on time correction. It contradicts an MVP requirement and NFR-302, so I recommend it as the next design item. |

## 4. Tasks

In this order. Each task starts from its contract and ICD revision (ADR-0004, additive only).

| Task   | Content                                                                                                                                                                                   | Acceptance criteria                                                                                                                                                             | Module                           |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| S16-01 | **Phone numbers reach command** (D1). Contact event, `operations` keeps the number for user participations, accountability and `hasPhone` use it, C2 shows it.                            | The number shows on the accountability list and the alert says there is one; a simulated participation has none; no number in the event log or in application logs; `c2.view` only. Closes #385. | identity, operations, c2-web     |
| S16-02 | **Team phones in the field** (FR-1004).                                                                                                                                                   | A Team Leader's roster has their members' numbers; a member gets the Team Leader's number and no other (FR-1004 AC 1); numbers leave the device with the incident data.         | operations, field-web            |
| S16-03 | **Blocked searchers on the accountability list** (FR-113 AC 4).                                                                                                                           | A blocked participant not checked out is shown as "Blocked: not checked out" until marked accounted for; unblocking removes the mark.                                            | operations, c2-web               |
| S16-04 | **A blocked phone loses the incident data** (FR-1009, #453).                                                                                                                              | After `403 auth.user-blocked` there is no task area, search area, coverage, team or subject data on the screen or in storage. The case of an expired session stays recorded on #453. | field-web                        |
| S16-05 | **Text added after a critical action** (FR-806 AC 3, OQ-091). A new priority-event variant that names the original event.                                                                | The text reaches the existing alert without raising a second one; it is queued offline and sent later; its classification follows the original (`subject-found` stays Sens).      | telemetry, operations, clients   |
| S16-06 | **No silent data loss** (NFR-302, NFR-301).                                                                                                                                               | A test drives 30 minutes offline and then reconnection: every sequence number arrives once. The buffer capacity is stated and tested.                                            | field-web                        |
| S16-07 | End-to-end scenario, runbook, sprint result.                                                                                                                                              | The scenario covers S16-01, 03 and 05 on the running stack.                                                                                                                      | tests, docs                      |

**Cut line.** Only if the above is done: S16-08, the C2 retry never waits more than 30 s including jitter (OQ-216, NFR-801); S16-09, the remaining motion of #442.

## 5. Out of scope

OQ-166 (D2), the warm-up rule (OQ-063, OQ-179: needs an SRS change), and everything that needs the Product Owner's devices (#355, #356, S1-13, the NFR measurements on real phones, a native app).

## 6. Result (2027-01-02)

All seven tasks are implemented. The cut line (S16-08, S16-09) was not started.

| Task | Result |
|---|---|
| S16-01 | `identity` publishes contact events; `operations` shows phone numbers on the accountability list and the Lost contact warning (ICD-005 v0.3, ICD-004 v0.16). |
| S16-02 | A Team Leader's roster carries the members' numbers; a member gets the leader's name and number only. |
| S16-03 | A block ends the participation (FR-113 AC 4-5, architecture §8.4); it stays on the accountability list as blocked until marked. |
| S16-04 | A `403` removes the incident data from the phone; a block also shows the blocked screen. A session that only expired stays open on #453. |
| S16-05 | `priority-event-details` (ICD-001 v0.7): added text joins the sender's alert; OQ-091 resolved. |
| S16-06 | 30 minutes offline with an app restart, and 8 hours of reports, arrive once each (unit level; not yet measured on a phone). |
| S16-07 | `e2e:sprint16` and [the runbook](../runbooks/sprint-16-demo.md). |
| S16-10 | A `sos`, `critical-finding` or `subject-found` that arrives after the sender's participation ended raises its alert, marked as late (OQ-221, Product Owner 2027-01-02, #461). |

Left for later: OQ-166 (clock skew, D2), the expired-session case of #453, and the measurements on real devices.
