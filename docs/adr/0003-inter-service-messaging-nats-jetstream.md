# ADR-0003: Inter-Service Messaging: NATS JetStream

| Field   | Value                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted**                                                                                                                                            |
| Date    | 2026-11-25                                                                                                                                              |
| Decider | Yossi (Product Owner)                                                                                                                                   |
| Related | ADR-0002; vision CON-2, §9.3 (full offline support); research conclusions (no public-cloud lock-in); FR-506, FR-607; NFR-202, NFR-801, NFR-802, NFR-803 |

## Context

ADR-0002 makes asynchronous events the default communication between services. The messaging layer must:

- Not lose events across restarts (NFR-801, NFR-802).
- Let producers keep working while a consumer is down (NFR-803).
- Support replay, so that derived data (coverage) can be rebuilt or back-filled (FR-607).
- Fan out per incident and scale toward NFR-202.
- Be free and open source (CON-2), self-hostable, and not tied to a public cloud.
- Leave a path to P3 offline operation (local C2 server, edge deployments).

## Options

| Option                                            | Pros                                                                                                                                                                                                           | Cons                                                                                                                                                                           |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A. RabbitMQ                                       | Mature and widely used in .NET; durable queues; management UI; flexible routing                                                                                                                                | The most popular .NET abstraction (MassTransit) moved to a commercial license from v9, so the raw client or another library would be used; edge/offline topologies are heavier |
| B. NATS JetStream                                 | Apache 2.0; single lightweight binary, easy in Docker Compose; hierarchical subjects fit per-incident routing; durable streams with replay; leaf nodes support edge and disconnected deployments (P3 local C2) | Less common in .NET; fewer high-level .NET frameworks; learning curve; outbox implemented in-house                                                                             |
| C. No broker (database outbox + direct HTTP/gRPC) | One less infrastructure component                                                                                                                                                                              | Tight coupling; producers must retry when consumers are down (NFR-803); weak fan-out; effectively building a broker                                                            |

## Decision

**Option B: NATS with JetStream** is the inter-service event bus.

Implementation rules:

1. **Abstraction.** Services publish and consume through an internal `IEventBus` abstraction in a shared library. NATS-specific code lives in one adapter, so a broker change affects only that adapter.
2. **Transactional outbox.** A service writes its state change and the outgoing event in the same database transaction. A relay publishes from the outbox to JetStream and marks the entry sent.
3. **Delivery semantics.** At-least-once delivery. Every consumer is idempotent, using the event ID (and domain keys such as `(sourceId, seq)` for telemetry).
4. **Event envelope.** Every event carries a unique ID, type, source service, time, incident ID (when applicable), and schema version. The exact envelope is defined in the ICD (API/contract ADR).
5. **Subject naming (initial convention):** `sar.<domain>.<event>.<incidentId>`, for example `sar.telemetry.reports-accepted.<incidentId>`. Final naming is fixed in the ICD.
6. **Streams** are defined per domain, with retention configured per stream. Telemetry streams retain enough history to rebuild coverage for an active incident.
7. Events are part of the public contracts between services and are specified in `docs/icd/` before implementation (NFR-1102).

## Consequences

- A NATS server with JetStream enabled is part of the Docker Compose environment from Sprint 1.
- A shared messaging library (envelope, `IEventBus`, outbox, idempotent-consumer helper) is an early Sprint 1 task.
- `realtime-gateway` instances subscribe to NATS directly, so no separate real-time backplane is required for scale-out (detailed in the real-time ADR).
- Knowledge prerequisite added: NATS/JetStream fundamentals (streams, consumers, acknowledgements, retention).
- P3 offline work can evaluate NATS leaf nodes for a local C2 server.
