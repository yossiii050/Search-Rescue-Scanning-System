# telemetry

Field ingress of location reports and the C2 telemetry snapshot (architecture §6.1). **Sprint 2:** S2-10 (this skeleton and the participation read model), S2-11 (batch ingestion), S2-12 (communication status and the telemetry stream).

## S2-10: participation read model

`telemetry` never calls `operations` (ADR-0002 rule 2). It keeps a local read model built from the events of the `OPERATIONS` stream:

| Event                                                     | Read model                                                                                                            | Used for                                                                                   |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `sar.operations.incident-updated.v1` (ICD-004 §2.2)       | `incidents`: mode, state, `IncidentTelemetrySettings` (T1, T2, upload interval, low-accuracy threshold, ...), closure | Per-incident settings (NFR-402); an incident without an event yet gets the defaults        |
| `sar.operations.participation-upserted.v1` (ICD-004 §2.3) | `participations`: incident, owner, simulated flag, state, collection windows, end time, version                       | The collection-window rule of ICD-001 §2.3 rule 3, FR-515, FR-516 (`CollectionWindowRule`) |

- **Idempotent and order-proof:** the events are self-contained, so the event with the highest `version` per aggregate wins; older or equal versions are ignored. The event id is recorded in `processed_events` in the same transaction, so a redelivery changes nothing. An event whose data cannot be read is logged and acknowledged (it can never succeed).
- **Rebuildable:** the consumer is durable and its name contains the identity of this database (`instance` table). After a restart it resumes after its last acknowledged event; a new, empty database gets a new consumer that replays the whole stream (retention 30 days, ICD-004 §2.1). A consumer unused for 7 days is deleted by the server (`InactiveThreshold`); a database that returns later gets a new consumer and replays the stream. After restoring a database from a backup the consumer position must be reset: see OQ-018.
- **Concurrency:** the version is a concurrency token, so two projections of one aggregate at the same time cannot let the older event overwrite the newer one; the loser fails and is redelivered (tested with and without the token). A failure while applying an event is retried by redelivery (up to 200 attempts, 5 s apart); only an unreadable payload is skipped.
- **NATS down (NFR-803):** the service starts and serves; the consumer and the stream bootstrap retry with backoff. Readiness (`/health/ready`) checks the database only.

## S2-11: routine batch ingestion

`POST /v1/telemetry/batches` (ICD-001 section 2, `contracts/openapi/telemetry.v1.yaml`):

| Step                      | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authorization             | `401` without a principal; `403 capability.missing` when the caller can upload for nobody. A **simulated** participation is uploaded for by the simulator (`simulation.manage`, scope `E`: only Exercise incidents, otherwise `403 capability.scope-not-satisfied`); any other participation by its owner (`scan.operate`, the principal is the owner; otherwise `403 participation.not-owned`). Unknown participation: `404 participation.not-found` (the read model is eventually consistent, retry shortly, OQ-019) |
| Validation                | The body is validated against `LocationBatch` of `contracts/schemas` (embedded in the service): any violation rejects the whole batch `400 batch.schema-invalid`; more than 500 reports or a body over 2 MB is `413 batch.too-large`; gzip bodies are accepted                                                                                                                                                                                                                                                         |
| Screening per report      | `report.invalid-coordinates`, `report.future-time` (device time later than receive time + `ClockSkewThresholdSec`), `report.after-participation-end` (FR-516), `report.after-incident-close`, `report.outside-collection-window` (FR-515); a rejected report does not fail the batch                                                                                                                                                                                                                                   |
| Deduplication             | `(sourceId, seq)` is unique: a report delivered twice is stored once (`duplicateCount`); a repeated `batchId` returns the stored original result and stores and publishes nothing                                                                                                                                                                                                                                                                                                                                      |
| Storage                   | Both `deviceTime` and the server `receivedAt` (FR-502 AC 3), all optional fields unchanged (NFR-403), `lowAccuracy` against the incident threshold (FR-512)                                                                                                                                                                                                                                                                                                                                                            |
| Acknowledge after persist | The reports, the batch result, and the `reports-accepted` outbox event are committed in one transaction; the `200` is sent after the commit (NFR-802). Without NATS the event waits in the outbox (NFR-803)                                                                                                                                                                                                                                                                                                            |
| Downlink in the result    | `messages` is empty (the queues of `operations` arrive with the alerts sprint), `collection.mode` is `scanning` while the participation scans and `stop` otherwise, `configVersion` is the incident version; `config` is not sent yet                                                                                                                                                                                                                                                                                  |

Limits: the reports table is a plain table (time partitioning, ADR-0006 §4, is a later optimization); the telemetry stream sequence and communication status are S2-12.

## Structure

| Project                        | Role                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `Sar.Telemetry.Api`            | Composition root (`Program.cs`), endpoints (S2-11 and later), `--migrate` run mode                               |
| `Sar.Telemetry.Core`           | Domain and application logic without EF Core or NATS: read model types, `CollectionWindowRule`, NFR-402 defaults |
| `Sar.Telemetry.Infrastructure` | EF Core `TelemetryDbContext`, migrations, projector, consumer, readiness check                                   |

## Configuration

| Key (environment variable `Sar__...`)     | Required | Default | Description                                                                                                                                                                                                                                         |
| ----------------------------------------- | -------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sar:Telemetry:Database:ConnectionString` | Yes      |         | PostgreSQL connection string of the `telemetry` database                                                                                                                                                                                            |
| `Sar:Telemetry:Database:MigrateOnStartup` | No       | `false` | Apply migrations at startup (development, tests). Deployments run `--migrate`                                                                                                                                                                       |
| `Sar:Messaging:Url`                       | Yes      |         | NATS URL                                                                                                                                                                                                                                            |
| `Sar:Telemetry:Defaults:*`                | No       | NFR-402 | Settings of an incident whose event has not arrived: `SamplingIntervalSec` 2, `UploadIntervalSec` 5, `NoCommsUploadMultiple` 3 (T1 = 15 s), `LostContactAfterSec` 600 (T2), `LowAccuracyThresholdM` 20, `LowBatteryPct` 20, `CriticalBatteryPct` 10 |

## Migrations and tests

```bash
dotnet ef migrations add <Name> --project src/Sar.Telemetry.Infrastructure --context TelemetryDbContext --output-dir Migrations
dotnet run --project src/Sar.Telemetry.Api -- --migrate     # apply, then exit
dotnet test services/telemetry/Sar.Telemetry.sln
```

Integration tests need PostgreSQL and NATS: Testcontainers by default (as in CI), or `SAR_TEST_POSTGRES` (admin connection string) and `SAR_TEST_NATS_URL` for running servers.
