# Sar.Messaging

Event bus of the backend (ADR-0003): `IEventBus` over NATS JetStream, CloudEvents-style envelope (ICD-003 §1), durable consumers, idempotent-consumer helper. The transactional outbox (S2-06) publishes through `IEventBus`.

```csharp
builder.Services.AddEventBus();                        // requires Sar:Messaging:Url (Sar__Messaging__Url)

await bus.EnsureStreamsAsync(StreamDefinition.Known);  // TELEMETRY, COVERAGE, OPERATIONS, IDENTITY
await bus.PublishAsync(envelope);                      // Nats-Msg-Id = envelope.Id, subject sar.<domain>.<event>.<incidentId>

await bus.ConsumeAsync(
    new EventConsumerOptions("TELEMETRY", "coverage-reports", ["sar.telemetry.reports-accepted.*"]),
    IdempotentHandler.Wrap(store, handler),            // ack after the handler returns; redelivery on failure
    cancellationToken);
```

| Behavior                | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deduplication           | JetStream drops a second publish with the same `Nats-Msg-Id` within the stream's duplicate window (2 minutes). A duplicate publish counts as success (a retry after a crash between publish and "mark sent").                                                                                                                                                                                                                                                                                                                                                     |
| Idempotent consumers    | `IdempotentHandler.Wrap(IProcessedEventStore, handler)` skips ids it processed. `InMemoryProcessedEventStore` is for tests; a service that needs durable idempotency implements the store on its own database.                                                                                                                                                                                                                                                                                                                                                    |
| Identity events (S4-05) | The `sar.identity.*` events have no incident (ICD-005 §2.1): `EventEnvelope.IncidentId` is `Guid.Empty` and omitted on the wire for them, and a consumed event of any other domain without it is terminated as malformed. Their subject is `sar.identity.user.<userId>` for every user event (the `userId` in `data`) and `sar.identity.catalog` for the catalog event, so the `IDENTITY` stream (`StreamDefinition.Identity`: no max age, `MaxMessagesPerSubject` 1) keeps the latest state of each user and a consumer rebuilds its read model by replaying it. |
| Durable consumers       | A consumer is identified by stream and durable name; after a restart it resumes after its last acknowledged event.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Stateless consumers     | `DeliverNewOnly` starts a new consumer at new events instead of the start of the stream, and `OnStarted(restart, token)` is called each time the consumer is (re)established (`restart` is true after the first time): for a consumer that keeps no state and resyncs its clients, such as the `realtime-gateway` (S2-15).                                                                                                                                                                                                                                        |
| Failure                 | A throwing handler causes redelivery after `RetryDelay` (up to `MaxDeliver`). A malformed event is terminated, not retried.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| NATS down               | The connection reconnects by itself; `PublishAsync` throws while the server is unreachable (the outbox retries, NFR-803); the service starts regardless.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Boundary                | Only this library references NATS. `ArchitectureTests` fails when another project does.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## Tests

Integration tests need a NATS server with JetStream. By default they start `nats:2.11-alpine` with Testcontainers (Docker required, as in CI). To use a server that is already running, for example where Docker is not available:

```bash
nats-server -js -p 4223 -sd /tmp/nats &
SAR_TEST_NATS_URL=nats://127.0.0.1:4223 dotnet test libs/messaging/Sar.Messaging.sln
```

## Transactional outbox (`Sar.Messaging.Outbox`, S2-06)

A service writes its state change and the event in **one database transaction**; a background relay publishes the event afterwards (ADR-0003 rule 2, NFR-803).

```csharp
// OnModelCreating of the service DbContext:
modelBuilder.AddOutbox();                         // table "outbox"

// In the handler, with the state change:
db.Widgets.Add(widget);
db.AddToOutbox(envelope);                         // same SaveChanges, same transaction
await db.SaveChangesAsync();                      // commit succeeds even when NATS is down

// Program.cs:
builder.Services.AddEventBus().AddOutboxRelay<ServiceDbContext>();
```

| Behavior    | Detail                                                                                                                                                                                                                                                                                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rollback    | A rolled-back transaction leaves no outbox row, so nothing is published.                                                                                                                                                                                                                                                                        |
| NATS down   | Commits succeed; the relay retries with exponential backoff (1 s doubling to 30 s, +-20% jitter) and publishes after NATS returns. Each failed attempt is counted in `attempts` / `last_error`.                                                                                                                                                 |
| Order       | Events leave in ascending `seq`; the first failure stops the batch, so events of one aggregate are never reordered. The relay locks its batch (`FOR UPDATE`), so replicas never publish the same rows at once.                                                                                                                                  |
| Crash       | A process killed after the commit loses nothing (the row is still unsent; the restarted relay publishes it). A crash after publish and before "mark sent" publishes again; JetStream drops the duplicate by event id only within the stream's duplicate window (2 minutes), so delivery is at-least-once and consumers use `IdempotentHandler`. |
| Database    | PostgreSQL only (ADR-0006): the relay uses `SELECT ... FOR UPDATE`. A service keeps the outbox table in its own database, created by its EF Core migrations.                                                                                                                                                                                    |
| Maintenance | Sent rows are kept; a cleanup job is not part of Sprint 2.                                                                                                                                                                                                                                                                                      |

Tests (`Sar.Messaging.Outbox.Tests`) need PostgreSQL and NATS. They use Testcontainers by default (as in CI); set `SAR_TEST_POSTGRES` (admin connection string) and `SAR_TEST_NATS_URL` to use running servers. `Sar.Messaging.CrashProbe` is a helper process that commits events and kills itself (AC 3).
