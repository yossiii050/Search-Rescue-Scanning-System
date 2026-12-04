# realtime-gateway

Live feed from the backend to the C2 web app (architecture §6.4, ADR-0005, ICD-002). **Sprint 3 adds the `coverage` stream (S3-08); Sprint 2 scope (S2-15):** the SignalR hub `/hubs/c2` with `subscribeIncident` and `unsubscribeIncident`, and the fan-out of `telemetry` and `operations` events as `onMessage(LiveMessage)` to every C2 connection of the incident. Positions are batched per incident (S2-16). The service is **stateless**: no database, no durable per-client state; the clients recover through the snapshot endpoints.

## Structure

| Project                    | Role                                                                                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sar.RealtimeGateway.Core` | Mapping of producer events to live messages (`LiveMessageMapper`) and the sequencing pipeline (`LiveFeedPipeline`); no ASP.NET Core, no bus client |
| `Sar.RealtimeGateway.Api`  | Composition root: `Program.cs`, the hub (`C2Hub`), the SignalR sink, the two bus consumers                                                         |

## Hub (ICD-002 section 2)

| Method                                 | Capability | Notes                                                                                                                             |
| -------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `subscribeIncident(incidentId)`        | `c2.view`  | Joins group `incident:{id}:c2`; returns `{ streams: { telemetry, coverage, operations }, serverTime }`. Denied with a reason code |
| `unsubscribeIncident(incidentId)`      | `c2.view`  |                                                                                                                                   |
| `onMessage(LiveMessage)` (server push) |            | Identical bytes for every connection of the group (FR-708)                                                                        |

A connection must be authenticated; every hub method needs a capability (deny by default, `libs/authorization`). In Development, the dev token travels as `access_token` in the query string of the hub URL (browsers cannot set WebSocket headers).

## Authentication, visibility, and revocation (S4-10, ICD-002 section 2.2)

- **Token:** the hub needs a valid Keycloak access token (`access_token` query parameter, validated like every service, `libs/authorization`); without one, with an invalid, expired, or foreign token, or for a blocked user, the negotiation is refused (`401`/`403`). The token is checked when connecting; an open connection outlives its token, and every reconnect presents a fresh one.
- **Visibility (FR-119):** `subscribeIncident` needs `c2.view` (`auth.capability-missing` otherwise) and an incident the gateway knows (`incident.not-found`): it reads every `incident-updated` event of the `OPERATIONS` stream from the beginning with a consumer of its own per instance (in memory, rebuilt at start). A subscription to an unknown incident waits up to `Sar:RealtimeGateway:IncidentLookupWaitMs` (3 s) for its event before `incident.not-found`, which covers an incident opened a moment ago and a gateway that is still replaying; an incident whose events aged out of the 30-day stream stays unknown (OQ-035). A C2 role subscribes to every existing incident without assignment. The checks run on every (re)subscription.
- **Revocation:** a consumer of the `IDENTITY` stream per instance (from the beginning, `InactiveThreshold` 10 min) keeps an in-memory copy of the identity read model and, on `user-blocked` or a change after which a user who held `c2.view` no longer holds it (a Casual user who never held it keeps the connection through unrelated changes), closes every connection of that user (the lifetime manager writes a close message with the code `session.revoked` and aborts it); other users are not affected. The delay is the bus delivery time (well under the 1 s of ICD-002 and the 10 s of NFR-104).

## Mapping (ICD-002 section 5)

| Bus event (stream)                                  | Live message                                                                           |
| --------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `sar.telemetry.reports-accepted.v1` (`TELEMETRY`)   | `participant.positions.v1`, batched (section below)                                    |
| `sar.telemetry.comm-status-changed.v1`              | `participant.comm-status.v1` with the participation's active source flags              |
| `sar.telemetry.source-flagged.v1`                   | `participant.comm-status.v1` when the status is known, otherwise absorbed (see OQ-020) |
| `sar.operations.incident-updated.v1` (`OPERATIONS`) | `incident.updated.v1` (the `IncidentSummary`)                                          |
| `sar.operations.participation-upserted.v1`          | `participant.upserted.v1` (list fields only, NFR-702)                                  |
| `sar.coverage.updated.v1` (`COVERAGE`)              | `coverage.updated.v1` (the `CoverageUpdatedData` as it is; not batched, S3-08)         |
| `sar.coverage.gaps-updated.v1`                      | `coverage.gaps.v1` (the `CoverageGaps` as it is; not batched, S3-08)                   |
| any other event                                     | not forwarded                                                                          |

`seq` is the producer's `streamseq`. An event whose sequence is not above the last one seen is a duplicate and is dropped. A skipped sequence sends `stream.resync-required.v1` (`reasonCode` `stream.gap-detected`) before the message. An event without a live message advances the stream, and the next message carries `fromSeq` so that the client sees no false gap.

## Position batching (ICD-002 section 5.1, S2-16)

Per incident, a `reports-accepted` event does not leave at once: the gateway keeps the latest position per participation (by `deviceTime`, the later event wins a tie) and sends **one** `participant.positions.v1` message when the window ends. The window (500 ms, `Sar:RealtimeGateway:PositionBatchWindowMs`, range 10-5000; the measurement of S2-21 may tune it) starts with the first event after the previous message (a forced flush ends it too). The message carries `seq` = the highest merged producer sequence and `fromSeq` = the lowest (absent when one event); events that produce no message (a source flag without a known status) inside or just before the window are covered by `fromSeq`. Before any other message of the `telemetry` stream (for example a comm-status) is sent, and before a `stream.resync-required.v1` caused by a gap, the pending batch is flushed, so messages leave in ascending sequence order. A batch that cannot be sent is kept and retried in the next window; a consumer restart drops it (the clients reload the stream).

## Bus consumers (ADR-0005 rules 7 and 8)

Each gateway instance has its own consumer per stream (`realtime-gateway-<stream>-<instance>`), starting at **new** events (`DeliverNewOnly`) and removed by the server after 10 minutes without a client. Every (re)start of a consumer, including the first and a reconnect after NATS was away, makes the gateway send `stream.resync-required.v1` for that stream to the incidents that have subscribers: events published while the consumer was away are lost to this instance. The consumer heals by itself, so the service starts and serves while NATS is down (NFR-803). Per incident and stream the gateway holds a few numbers in memory (last sequence seen, last comm status and flags per participation); a restart loses them harmlessly. Three consumers run (`TELEMETRY`, `OPERATIONS`, `COVERAGE`). A restart of the gateway, or of its coverage consumer, sends `stream.resync-required.v1` (`stream.gap-detected`) for `coverage` to the subscribed incidents. An unreadable coverage event is not forwarded: it is redelivered by the bus (`MaxDeliver` 10, a 2 s delay) and then dropped, which leaves a sequence gap, so the next message makes the clients resync. Coverage messages are forwarded at once: `coverage` itself sends at most one per second per incident (ADR-0018 rule 13). `subscribeIncident` reports the highest sequence the gateway has received, which can be ahead of the last delivered message by one open batch (informational, OQ-020). The memory is bounded by incidents and participants since the start.

## Configuration

| Key (environment variable `Sar__...`) | Required                           | Default | Description                            |
| ------------------------------------- | ---------------------------------- | ------- | -------------------------------------- |
| `Sar:Messaging:Url`                   | Yes                                |         | NATS URL (`libs/messaging`)            |
| `Sar:Authorization:...`               | See `libs/authorization/README.md` |         | Bundles and the development principals |

## Tests

The tests need no containers: the bus is replaced by an in-memory fake that delivers events to the consumer handlers and simulates a consumer restart.

```bash
dotnet test services/realtime-gateway/Sar.RealtimeGateway.sln
```

## Sprint 7 additions

- `/hubs/field` (ICD-001 §4.4): `SubscribeParticipation` / `UnsubscribeParticipation`; downlink messages are pushed as `onDownlink(participationId, message)`. Authorization uses the in-memory `KnownParticipations` and `KnownIncidents` catalogs, both rebuilt from the OPERATIONS stream at start (not durable by design).
- C2 hub: `alerts.upserted` / `broadcasts.upserted` messages, subject-found alerts only for `alerts.subjectfound.receive`, and the `alerts.summary-changed` hint to every `c2.view` connection (group `c2:all`). See OQ-059 for the interim choices.
