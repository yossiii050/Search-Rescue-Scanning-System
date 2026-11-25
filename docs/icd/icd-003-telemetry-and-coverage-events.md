# ICD-003: Bus Events: Telemetry and Coverage
 
| Field | Value |
|---|---|
| Version | Draft v0.1 |
| Date | 2026-11-25 |
| Transport | NATS JetStream (ADR-0003) |
| Producers | `telemetry`, `coverage` |
| Consumers | `coverage`, `realtime-gateway`, `operations` |
| Spec | `contracts/asyncapi/bus-telemetry.v1.yaml` |
| Related | ADR-0003, ADR-0004, ADR-0005, ADR-0014; ICD-001, ICD-002; FR-506, FR-507, FR-508, FR-511, FR-601–609; NFR-801, NFR-802, NFR-803 |
 
## 1. Envelope and Delivery
 
Every event is a JSON message whose body follows the CloudEvents attribute model (ADR-0004):
 
| Attribute | Description |
|---|---|
| `id` | uuid; also sent as the `Nats-Msg-Id` header for JetStream de-duplication. |
| `type` | For example `sar.telemetry.reports-accepted.v1`. |
| `source` | Producing service, for example `telemetry`. |
| `time` | Production time (UTC). |
| `specversion` | `1.0`. |
| `incidentid` | Incident identifier (all events in this ICD are incident-scoped). |
| `streamseq` | Per (incident, live stream) sequence used by ICD-002, where applicable. |
| `data` | Payload. |
 
Rules: events are written to a transactional outbox and published by a relay (ADR-0003); delivery is at-least-once; every consumer is idempotent by `id`.
 
## 2. Subjects and Streams
 
| JetStream stream | Subjects | Retention (initial) |
|---|---|---|
| `TELEMETRY` | `sar.telemetry.>` | Limits-based; max age configurable, default 7 days (enough to rebuild coverage of an active incident, NFR-203). |
| `COVERAGE` | `sar.coverage.>` | Limits-based; default 24 hours (coverage state lives in `coverage-db`). |
 
Subject pattern: `sar.<domain>.<event-name>.<incidentId>`.
 
## 3. Events
 
### 3.1 `sar.telemetry.reports-accepted.v1`
Published after a batch is persisted (NFR-802). Consumers: `coverage`, `realtime-gateway`.
 
| Field | Description |
|---|---|
| `participationId`, `sourceId`, `sourceType`, `precisionClass` | From the batch header. |
| `reports[]` | Accepted reports only (duplicates excluded): all `LocationReport` fields (ICD-001 §2.2) plus `receivedAt` and `lowAccuracy`. |
 
Note: outlier and speed filtering for coverage (FR-603, FR-604) is done by `coverage`, not by `telemetry`; `telemetry` stores every accepted report.
 
### 3.2 `sar.telemetry.comm-status-changed.v1`
Consumers: `realtime-gateway`, `operations` (alerts, FR-805).
 
| Field | Description |
|---|---|
| `participationId` | |
| `commStatus`, `previousCommStatus` | `ok`, `no-comms`, `lost-contact`, `probably-battery-depleted` (FR-511). |
| `lastDataReceivedAt` | |
 
### 3.3 `sar.telemetry.source-flagged.v1`
Consumers: `realtime-gateway`, `operations`.
 
| Field | Description |
|---|---|
| `participationId`, `sourceId` | |
| `flag` | `clock-skew` (FR-507), `mock-location`. |
| `active` | `true` when raised, `false` when cleared. |
| `details` | For `clock-skew`: `skewSeconds`. |
 
### 3.4 `sar.telemetry.priority-event-received.v1`
Consumer: `operations` (alerts, check-out, cancellation; FR-508, FR-806–810, FR-317).
 
`data`: the full `PriorityEvent` (ICD-001 §3.1) plus `receivedAt`.
 
### 3.5 `sar.telemetry.downlink-acknowledged.v1`
Consumer: `operations` (delivery status, FR-509 AC 3).
 
| Field | Description |
|---|---|
| `participationId` | |
| `throughSeq` | Delivery acknowledgement. |
| `userAcknowledgedMessageIds[]` | Explicit user acknowledgements (FR-811). |
 
### 3.6 `sar.coverage.updated.v1`
Producer: `coverage`. Consumer: `realtime-gateway` (forwarded as ICD-002 `coverage.updated.v1`).
 
`data`: `upserted[]`, `removedItemIds[]`, `stats` (same shapes as ICD-002 §5.3).
 
## 4. Dependencies on Planned Events
`telemetry` needs, from `operations`, the participation-to-incident mapping and the collection windows (state changes, safety tracking, end of participation, incident closure) to apply ICD-001 §2.3 rules 3 without synchronous calls (NFR-803). These `sar.operations.*` events are specified in a later ICD before Sprint 2 implementation.
 
