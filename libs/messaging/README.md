# Sar.Messaging

Event bus of the backend (ADR-0003): `IEventBus` over NATS JetStream, CloudEvents-style envelope (ICD-003 §1), durable consumers, idempotent-consumer helper. The transactional outbox (S2-06) publishes through `IEventBus`.

```csharp
builder.Services.AddEventBus();                        // requires Sar:Messaging:Url (Sar__Messaging__Url)

await bus.EnsureStreamsAsync(StreamDefinition.Known);  // TELEMETRY, COVERAGE, OPERATIONS
await bus.PublishAsync(envelope);                      // Nats-Msg-Id = envelope.Id, subject sar.<domain>.<event>.<incidentId>

await bus.ConsumeAsync(
    new EventConsumerOptions("TELEMETRY", "coverage-reports", ["sar.telemetry.reports-accepted.*"]),
    IdempotentHandler.Wrap(store, handler),            // ack after the handler returns; redelivery on failure
    cancellationToken);
```

| Behavior             | Detail                                                                                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deduplication        | JetStream drops a second publish with the same `Nats-Msg-Id` within the stream's duplicate window (2 minutes). A duplicate publish counts as success (a retry after a crash between publish and "mark sent").  |
| Idempotent consumers | `IdempotentHandler.Wrap(IProcessedEventStore, handler)` skips ids it processed. `InMemoryProcessedEventStore` is for tests; a service that needs durable idempotency implements the store on its own database. |
| Durable consumers    | A consumer is identified by stream and durable name; after a restart it resumes after its last acknowledged event.                                                                                             |
| Failure              | A throwing handler causes redelivery after `RetryDelay` (up to `MaxDeliver`). A malformed event is terminated, not retried.                                                                                    |
| NATS down            | The connection reconnects by itself; `PublishAsync` throws while the server is unreachable (the outbox retries, NFR-803); the service starts regardless.                                                       |
| Boundary             | Only this library references NATS. `ArchitectureTests` fails when another project does.                                                                                                                        |

## Tests

Integration tests need a NATS server with JetStream. By default they start `nats:2.11-alpine` with Testcontainers (Docker required, as in CI). To use a server that is already running, for example where Docker is not available:

```bash
nats-server -js -p 4223 -sd /tmp/nats &
SAR_TEST_NATS_URL=nats://127.0.0.1:4223 dotnet test libs/messaging/Sar.Messaging.sln
```
