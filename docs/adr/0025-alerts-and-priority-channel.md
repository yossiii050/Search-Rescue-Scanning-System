# ADR-0025: Alerts, Priority Channel, and Field Delivery

| Field   | Value |
| ------- | ----- |
| Status  | **Proposed** (decided by the architect on the Product Owner's delegation, 2026-12-03; the Product Owner may reopen it at the Sprint 7 review) |
| Date    | 2026-12-03 |
| Decider | Yossi (Product Owner) |
| Related | FR-211 AC 2, FR-304 AC 4, FR-310 AC 1 and AC 3, FR-313 AC 1, FR-314, FR-318 AC 1, FR-404, FR-408 AC 3, FR-412 AC 2, FR-509, FR-510, FR-511, FR-710, FR-801–811, FR-902; NFR-102, NFR-103, NFR-104, NFR-107, NFR-702, NFR-802, NFR-803; ADR-0002, ADR-0003, ADR-0005, ADR-0013, ADR-0014, ADR-0015, ADR-0017, ADR-0021, ADR-0024 rule 18; ICD-001 v0.3, ICD-002 v0.8, ICD-004 v0.6; architecture DD-4b (closed by this ADR); OQ-042 |

## Context

Sprint 7 adds alerts, the priority channel in both directions, and critical broadcasts. The SRS defines the catalog and the user-visible behavior (FR-801–811), and ADR-0005 and ADR-0014 fix the transport: priority events go up by HTTPS POST to `telemetry`, and critical messages come down through durable per-recipient queues owned by `operations`, with SignalR as a speed channel only. Several points are still open:

- The alert model: its fields, its lifecycle, who may acknowledge or resolve it, whether acknowledgement is per user or shared, and how "In distress" is derived.
- Which component raises each catalog entry, and from which events.
- How Team Leaders get their alerts and the field notifications deferred from Sprint 6 (ADR-0024 rule 18) while the mobile app does not exist yet.
- The field hub `/hubs/field` (DD-4b).
- How a C2 user learns about Critical alerts in incidents they are not viewing (FR-710).
- Who counts as the Incident Commander participant (OQ-042).

The only field clients this sprint are simulated, so every field-side path must work for the simulator now and for the mobile app later without a contract change.

## Options

| Option | Pros | Cons |
| ------ | ---- | ---- |
| A. One `Alert` aggregate in the Alerts & Messaging module of `operations`. A configurable catalog maps type to level and Team Leader delivery. Triggers are in-process hooks in the same transaction as the change that causes them, or bus consumers for `telemetry` events. One shared acknowledgement per alert. Info alerts are stored already resolved. Team Leader copies and field notifications go through the existing downlink queues. The field hub pushes downlink messages only. | One model and one contract for all three levels. Triggers are atomic with their cause. The downlink stays the single reliable path to the field (ADR-0005). The same code serves the simulator and, later, the phone. | The Alerts module is called by the other modules through a public interface. Architecture tests must allow that dependency direction. |
| B. Separate models per level: Critical alerts, Warning items, and Info as live messages only. | Each model is simpler on its own. | Three contracts. FR-801 AC 2 needs every alert in the log, and FR-804 AC 1 needs Info to stay findable, so Info still needs storage. The cross-incident count and Team Leader delivery would be built three times. |
| C. Alerts computed in `realtime-gateway` from bus events. | No new storage. | The gateway is stateless (ADR-0005). Acknowledgement and resolution need durable state and optimistic concurrency (ADR-0015). Breaks NFR-802. |

## Decision

**Option A.**

### Model and catalog

1. **Aggregate.** `Alert` belongs to the Alerts & Messaging module of `operations` and holds:
   - `alertId`, `incidentId`, `type`, `level`;
   - `state`: `open` or `resolved`;
   - `raisedAt`, and `sourceEventId` when a priority event raised it;
   - `participationId` and `teamId`, as they were when it was raised;
   - `position`;
   - `data`, which depends on the type;
   - `acknowledgement`, as `{ by, at }`;
   - `resolution`, as `{ cause, by?, at, note? }`;
   - `version`.

   The other modules raise and clear alerts only through the module's public interface `IAlerts`, inside their own transaction (ADR-0002).
2. **Catalog.** The catalog is a configuration table in `operations` with one entry per type: `type`, `level`, `teamLeaderDelivery` (`none`, `own-team-member`, `sender-team`), and `autoClear` (true or false). The MVP entries are listed in ICD-004 §1.18.
   - Every type has exactly one level (FR-801 AC 1).
   - Adding a type needs a catalog entry and its trigger code. The alert contract stays the same, because `type` is an open catalog string (FR-805 AC 3).
   - The C2 shows an unknown type with the generic text of its level.
3. **Levels and lifecycle.**
   - **Critical** (`sos`, `subject-found`, `critical-finding`): the alert is raised `open`. It needs one acknowledgement and a separate resolution (FR-802 AC 3). Rules 5–7 define the resolutions.
   - **Warning:** the alert is raised `open`. It is resolved either when a user marks it handled (cause `handled`) or automatically when its cause clears (cause `auto-cleared`) (FR-803).
   - **Info:** the alert is stored already `resolved`, with cause `info`. It is published live and logged, but it never appears in the list of open alerts (FR-804).
   - **Incident closed:** closing the incident resolves every open alert of that incident, with cause `incident-closed`.
4. **Shared acknowledgement.** A Critical alert has one acknowledgement, recorded with the user and time and visible to every C2 user (FR-802 AC 1).
   - The first holder of `alerts.acknowledge` to acknowledge it closes the takeover for every C2 user. Every other user sees who acknowledged it and when.
   - A second acknowledgement gets `409 alert.already-acknowledged`.
   - The C2 shows Critical alerts strictly in `raisedAt` order (FR-802 AC 2). The queue is the list of open, unacknowledged Critical alerts.

### Resolution rules

5. **SOS (FR-808).**
   - Raising an SOS marks the sender **In distress**. In distress is derived: a participation is In distress while it has an open `sos` alert. It is not a stored participation state, so it cannot drift from the alert.
   - An SOS is resolved only by a holder of `sos.resolve`, with a note of 1 to 1000 characters (cause `resolved`), or by false-alarm cancellation.
   - Acknowledging an SOS does not clear In distress (FR-808 AC 1).
6. **Subject found (FR-809).** A holder of `reports.verify` marks the alert:
   - **Verified** (cause `verified`): the C2 then prompts the user to resolve the subject (FR-210). The backend does not resolve the subject by itself.
   - **Rejected** (cause `rejected`): a reason of 1 to 500 characters is required.
   - Only holders of `alerts.subjectfound.receive` receive this alert, on every path: snapshot, live message, alert list, cross-incident count, and Team Leader copy. The report text is Sensitive, so it is not part of `Alert`. Holders read it on demand from a separate endpoint, and each read is recorded (ICD-004 §1.18, ICD README rule 6).
7. **Critical finding (FR-810)** is resolved by "mark handled" (`alerts.acknowledge`, cause `handled`). The finding lifecycle (FR-813) is a later epic.
8. **False alarm (FR-807).** A `false-alarm-cancel` priority event resolves the alert that its `cancelsEventId` raised, with cause `false-alarm`. This clears In distress. It works for the sender's own event only. If the alert is already resolved, the cancellation is only logged.
9. **One open alert per cause.** Warnings are keyed by `(type, participationId)` or `(type, teamId)`. A repeated trigger while that alert is open changes nothing. Critical alerts are idempotent by `sourceEventId`: a repeated priority event does not create a second alert.

### Triggers

10. **Triggers** (full list in ICD-004 §1.18):
    - Priority events from `sar.telemetry.priority-event-received.v1`: `sos`, `subject-found`, `critical-finding`, `battery-critical`, `false-alarm-cancel`, and `check-out` (Info).
    - Communication status from `sar.telemetry.comm-status-changed.v1`: `lost-contact` and `probably-battery-depleted`. These clear automatically when the status returns to `ok` or `no-comms` (FR-803 AC 2, FR-511 AC 4).
    - Hooks in the operations modules:
      - Team without a leader (FR-314): raised when `leaderMissingSince` is set, or when the leader's communication status becomes `lost-contact` or `probably-battery-depleted`. Resolved by appointing a leader, by switching to `supervisionMode = c2`, or when the leader's communication returns (FR-314 AC 4).
      - Low battery at join (FR-304 AC 4).
      - TL qualification revoked from an active Team Leader (FR-110).
      - The Info catalog: participant joined, join request pending, task accepted or rejected, task outcome reported, team invitation declined (FR-310 AC 3), participant checked out.
11. **Team Leader qualification revoked.** This trigger needs the owner of a participation, which exists only for user participations. Those arrive with the mobile app, and so does the identity read model in `operations`. Sprint 7 adds the catalog entry, the hook, and tests at module level. Wiring the hook to identity events is part of the mobile sprint.

### Field delivery

12. **One reliable path to the field.** Every message to the field is a `DownlinkMessage` in the recipient participation's queue (ADR-0005 rule 5). The queue is written in the same transaction as its cause and replicated to `telemetry` through `sar.operations.downlink-enqueued.v1`. Sprint 7 adds three types (ICD-001 v0.3):
    - `alert`: Team Leader copies, with the same alert state as at the C2.
    - `field-notification`: an open catalog of codes for the notifications of ADR-0024 rule 18.
    - `priority-event-resolved`: tells the sender what C2 decided about their SOS, finding, or report.
13. **Team Leader delivery (FR-805 AC 2, FR-808, FR-810).**
    - `own-team-member` types (`sos`, `lost-contact`, `battery-critical`) go to the leader of the team the alert concerns.
    - `sender-team` types (`subject-found`, `critical-finding`) go to the leader of the sender's team, but `subject-found` goes only if that leader holds `alerts.subjectfound.receive` (rule 6).
    - The sender never receives a copy of their own alert.
    - A team without a leader gets no copy; its Warning (rule 10) covers that case.
    - The Team Leader gets a new `alert` message when the alert is acknowledged or resolved.
14. **Delivery status (FR-509 AC 3).** Each queued message has its own status per recipient: `pending`, then `delivered` (from the `throughSeq` of `sar.telemetry.downlink-acknowledged.v1`), then `acknowledged` (from `userAcknowledgedMessageIds`). The status is never set from a SignalR send.
15. **Field hub (closes DD-4b).**
    - `realtime-gateway` serves `/hubs/field`. The connection is authenticated with the user's token, or, for the simulator, with the `simulator-client` token and `simulation.manage` in Exercise incidents.
    - The hub pushes `DownlinkMessage`s from `sar.operations.downlink-enqueued.v1` to the group `incident:{id}:participant:{participationId}`.
    - It is push only. Pull and acknowledgement stay on `telemetry` (ICD-001 §4.3), so the downlink rules do not depend on the socket (ADR-0005).
    - Team-wide groups are not needed, because Team Leader copies are already addressed to one participation (rule 13).

### Critical broadcast

16. **Critical broadcast (FR-811, FR-211 AC 2).**
    - A `Broadcast` aggregate holds a scope (`all` or one team), an optional `templateCode`, the text, and the recipients.
    - The recipients are the non-terminal, approved participations in scope at the moment it is sent.
    - The message is sent with `requiresAck = true`. The C2 sees the status of each recipient.
    - The text is user content in the sender's language. A template fills it in the C2, from `packages/i18n`, and the `templateCode` travels with it so that the field app can show the template in the reader's own language (ADR-0017).
    - Ending the search (FR-211) sends the `search-ended-return` template to every recipient in the same transaction. It carries no incident details (FR-211 AC 2).

### C2 delivery and cross-incident view

17. **C2 delivery.**
    - `alert.upserted.v1` and `broadcast.upserted.v1` travel on the `operations` stream. The snapshot carries the open alerts, the Info alerts of the last 10 minutes, and the broadcasts.
    - `subject-found` alerts require the recipient capability `alerts.subjectfound.receive` (ICD-002 §2.2 rule 6).
    - **Cross-incident (FR-710):** `GET /v1/c2/alerts/summary` returns the number of unacknowledged Critical alerts per open incident, filtered by the caller's capabilities. The gateway sends every `c2.view` connection a control hint `alerts.summary-changed.v1`, carrying only `incidentId`, whenever that number may have changed, and the client fetches the summary again.
18. **C2 display (NFR-107).** The Critical overlay is a DOM layer outside every animated container. It is mounted before the map and shown within 1 s of receiving the message, whatever the render load.

### Incident Commander participant (OQ-042)

19. **Incident Commander participant.** A participation may carry the incident appointment `incident-commander`, and at most one participation per incident holds it.
    - **User participations** (mobile sprint): the user who opened the incident gets it automatically when they join.
    - **Simulated participations:** it is set at creation, only in Exercise incidents.
    - `ParticipantSummary.appointments` carries it, and the C2 shows the double-star badge (`docs/design/ui-direction.md` §4.3).
    - Transferring command is part of the future "incident lifecycle" epic.

## Consequences

- **`operations`:** new tables for alerts, broadcasts with their recipients, and downlink queues with delivery status. Two new consumers: `priority-event-received` and `comm-status-changed`. The other modules call `IAlerts` and `IDownlink` from inside their transactions.
- **`telemetry`:**
  - implements the priority-event endpoint and the downlink paths of ICD-001;
  - keeps the replicated queues from `downlink-enqueued`;
  - publishes `downlink-acknowledged`;
  - classifies Probably battery depleted after a Battery critical event (FR-511 AC 3).
- **`realtime-gateway`:**
  - forwards `alert.upserted.v1` and `broadcast.upserted.v1`;
  - applies the recipient capability for `subject-found`;
  - sends the summary hint;
  - serves `/hubs/field`.
- **Simulator:** gains field actions (SOS, subject found, critical finding, false alarm, battery drain, silence), consumes the downlink, and acknowledges messages as a user would. A persona can be the Team Leader who receives copies.
- **C2:** gains the `alerts` feature described in architecture §7.
- **New contracts:** ICD-004 v0.6, ICD-002 v0.8, ICD-001 v0.3. All changes are additive.
- **Revisit triggers:**
  - The 10-minute Info window in the snapshot, if the field test shows that operators miss Info.
  - Per-user acknowledgement, if a multi-workstation exercise shows that one shared acknowledgement hides alerts from a second operator.
  - The field hub groups, when the Team Leader app needs live team data.
