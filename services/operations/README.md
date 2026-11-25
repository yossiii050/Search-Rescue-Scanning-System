# operations

Incident and participation operations (architecture §6.2). **Sprint 2 scope (S2-08, S2-09):** (participations: only simulated ones; participations of real users arrive with the mobile sprint) open an Exercise incident, serve the operations snapshot, create simulated participations and change their state, and publish `sar.operations.incident-updated.v1` and `sar.operations.participation-upserted.v1` (ICD-004, ICD-002 §4).

## Structure (ADR-0002 rule 3)

| Project                             | Role                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `Sar.Operations.Api`                | Composition root: `Program.cs`, endpoints, snapshot composition, migration run mode                  |
| `Sar.Operations.Kernel`             | The shared per-incident stream sequence (schema `stream`), migration runner, database options        |
| `Sar.Operations.Incident.Contracts` | **Public interface** of the Incident module (`IIncidentDirectory`, `IIncidentService`, reason codes) |
| `Sar.Operations.Incident`           | Incident module: own DbContext, schema `incident`, own outbox and migrations (internal)              |
| `Sar.Operations.Participation`      | Participation module (S2-09): own DbContext and schema `participation`                               |

A module references another module's `Contracts` project only. The architecture tests (`Sar.Operations.Architecture.Tests`) fail if Participation references the Incident implementation, names its types or tables, or maps a table of its schema. Each module has its own outbox table and relay, so the bus does not guarantee the publish order between modules; consumers order by the stream sequence (`streamseq`, taken in the same transaction as the change, ICD-004 §3), detect gaps and resync (ICD-002 §1), and are idempotent by event id. A request is answered `401`, then `403` (capability held in no scope), then `400` (body), then the scoped capability check; a non-JSON content type is answered `400 request.schema-invalid`.

## API

| Method and path                                    | Capability                                                   | Notes                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /v1/incidents`                               | `incidents.create` (scope `E` for the requested mode)        | `400 request.schema-invalid`, `422 incident.mode-not-allowed`; `201` with the `IncidentSummary` and `Location`                                                                                                                                                                                                                                                                             |
| `POST /v1/incidents/{id}/simulated-participations` | `simulation.manage` (scope `E`: the incident's mode)         | `201` (a repeated `requestId` returns the original with `200`); `404 incident.not-found`, `422 incident.not-exercise`, `422 incident.not-open`                                                                                                                                                                                                                                             |
| `POST /v1/participations/{id}/state`               | `simulation.manage` (scope `E`) for simulated participations | Transitions: `joined`<->`scanning`, `scanning`<->`paused`, any non-terminal -> `checked-out` (FR-307); `404 participation.not-found`, `409 concurrency.version-conflict` (with `currentVersion`, `changedAt`, `changedBy`), `422 participation.transition-not-allowed`. Entering `scanning` opens a collection window and leaving it closes it (FR-515); check-out sets `endedAt` (FR-516) |
| `GET /v1/c2/incidents/{id}/operations-snapshot`    | `c2.view`                                                    | `asOfSeq` is read before the state: the state can only be newer, and live messages are applied idempotently by version                                                                                                                                                                                                                                                                     |

## Configuration

| Key (environment variable `Sar__...`)                                                                                                                                              | Required                           | Default                  | Description                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `Sar:Operations:Database:ConnectionString`                                                                                                                                         | Yes                                |                          | PostgreSQL connection string of the `operations` database                                                    |
| `Sar:Operations:Database:MigrateOnStartup`                                                                                                                                         | No                                 | `false`                  | Apply migrations at startup (development, tests). Deployments run `--migrate`                                |
| `Sar:Messaging:Url`                                                                                                                                                                | Yes                                |                          | NATS URL (`libs/messaging`)                                                                                  |
| `Sar:Operations:Incident:AllowedModes`                                                                                                                                             | No                                 | `["exercise"]`           | Modes the deployment allows (FR-202: v1 allows only `exercise`)                                              |
| `Sar:Operations:Incident:DefaultMode`                                                                                                                                              | No                                 | `exercise`               | Mode of an incident whose request names none                                                                 |
| `Sar:Operations:Incident:DefaultSearchRadiusM`                                                                                                                                     | No                                 | `500`                    | Default search-area radius (FR-207 AC 1; ICD4-OP-2)                                                          |
| `Sar:Operations:Incident:SamplingIntervalSec`, `UploadIntervalSec`, `NoCommsUploadMultiple`, `LostContactAfterSec`, `LowAccuracyThresholdM`, `LowBatteryPct`, `CriticalBatteryPct` | No                                 | 2, 5, 3, 600, 20, 20, 10 | NFR-402 defaults of the per-incident telemetry settings (T1 = `NoCommsUploadMultiple` x `UploadIntervalSec`) |
| `Sar:Authorization:...`                                                                                                                                                            | See `libs/authorization/README.md` |                          | Bundles and the development principals                                                                       |

Readiness (`/health/ready`) checks the database only: the service starts, serves, and accepts incidents while NATS is down (NFR-803); events wait in the outbox.

## Migrations

```bash
dotnet ef migrations add <Name> --project src/Sar.Operations.Incident --context IncidentDbContext --output-dir Migrations
dotnet run --project src/Sar.Operations.Api -- --migrate     # apply, then exit
```

## Tests

Integration tests need PostgreSQL and NATS: Testcontainers by default (as in CI), or `SAR_TEST_POSTGRES` (admin connection string) and `SAR_TEST_NATS_URL` for running servers.

```bash
dotnet test services/operations/Sar.Operations.sln
```
