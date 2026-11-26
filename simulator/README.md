# simulator

.NET 10 simulated location source implementing the canonical ICD-001 scanner interface solely through the generated `Sar.Contracts.TelemetryClient` (ADR-0011, NFR-1101, NFR-1105).

| Item     | Value                                                                                                                                                                               |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Projects | `src/Sar.Simulator.Core` (movement models, search areas, deterministic PRNG, simulated location source); `tests/Sar.Simulator.Core.Tests`; `tests/Sar.Simulator.Architecture.Tests` |
| Contract | ICD-001 (`contracts/openapi/telemetry.v1.yaml`, `contracts/schemas/location.schema.json`) via generated `Sar.Contracts.TelemetryClient`                                             |
| Scope    | Simulation core (S2-13); control API, run orchestration, and Docker image (S2-14).                                                                                                  |

## Design

- **Scanner abstraction (ADR-0011, NFR-1101):** `SimulatedLocationSource` submits batches exclusively via `Sar.Contracts.TelemetryClient` using generated `LocationBatch` / `LocationReport` models. It has no reference to any service project, database, NATS, or raw `HttpClient`.
- **Pluggable movement (`IMovementModel`):** `RandomWalkMovementModel` models an on-foot searcher (default 0.8–1.6 m/s) inside an `ISearchArea` (`CircularSearchArea`, `BoundingBoxSearchArea`, or `PolygonSearchArea`), steering inward at boundaries so positions always stay inside the configured area.
- **Determinism (NFR-1105):** Time comes from an injected `TimeProvider`; randomness (movement, accuracy, deterministic RFC 4122 v4 `batchId`) comes from an injected `IRandomSource` (`SeededRandomSource`, cross-platform `xoshiro256**` seeded via `SplitMix64`). Identical seeds and configurations produce identical report sequences and batches.
- **Sequencing and batching (ICD-001 §2):** Per-source `seq` starts at `0` (configurable) and increments monotonically without reuse. Batches chunk up to 500 reports in ascending `seq` order, retain buffered reports on failed uploads with idempotent `batchId` reuse, and apply `downlink` config and collection mode on `200 OK`.

## Contract validation in tests

Tests use an in-process fake `HttpMessageHandler` (`ContractValidatingTelemetryHandler`) that validates every uploaded wire-format JSON batch directly against `contracts/schemas/location.schema.json#/$defs/LocationBatch` using `JsonSchema.Net` 7.4.0 (MIT, JSON Schema Draft 2020-12 with format validation enabled). A pure .NET validator was chosen over shelling out to Node so `dotnet test` and `_dotnet-service.yml` run self-contained without a Node runtime.

## Control API (S2-14, FR-513)

`src/Sar.Simulator.Api` is a .NET service that runs searchers for the demo and load tests. It is internal to the demo tooling (docs/icd/README.md), so the contract is documented here. It talks to `operations` (`OperationsClient`) and `telemetry` (`TelemetryClient`) only through their public APIs (ADR-0011), and has no database and no bus. It authenticates callers like every service (`libs/authorization`): all endpoints need `simulation.manage` (the Exercise Controller bundle). The Exercise-only rule is enforced by `operations`, which grants `simulation.manage` for Exercise incidents only when it creates the simulated participations (FR-513 AC 1): a run on a Real incident is answered `422 incident.not-exercise` and creates nothing.

| Method and path                                                                   | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/simulator/runs`                                                         | Body `{ incidentId, count, seed, area: { lat, lon, radiusM }, samplingIntervalSec = 2, uploadIntervalSec = 5 }`. Creates `count` simulated participations, sets each to `scanning`, starts the searchers. `201` with the run status. `400 request.schema-invalid`, `422 simulation.too-many-searchers`, `429 simulation.too-many-runs`, or the status and reason code of `operations` (`404 incident.not-found`, `422 incident.not-exercise`, `503 dependency.unavailable`). A failure part way checks out the participations already created |
| `GET /v1/simulator/runs`, `GET /v1/simulator/runs/{runId}`                        | Run status: state (`running`, `stopping`, `stopped`), seed, and per searcher the participation, source id, state (`running`, `paused`, `stopped`, `failed`), buffered reports, next `seq`, uploaded count, last reason code, consecutive failures                                                                                                                                                                                                                                                                                             |
| `POST /v1/simulator/runs/{runId}/searchers/{participationId}/pause` and `/resume` | Pause holds back the uploads of that searcher only: it keeps sampling, the reports stay buffered in order, and a resume uploads them at once. `404 simulation.run-not-found`, `404 simulation.searcher-not-found`                                                                                                                                                                                                                                                                                                                             |
| `POST /v1/simulator/runs/{runId}/stop`                                            | Stops the uploads of every searcher, then checks out the participations (retrying once at the current version after `409`). Repeating it changes nothing. Reports still buffered at that moment are discarded                                                                                                                                                                                                                                                                                                                                 |

Upload errors follow ICD-001 section 2.6: `5xx`, network errors, `401`, `429` and `404` (the participation event may not have reached `telemetry` yet, OQ-019) keep the batch buffered and retry with exponential backoff from 1 s, capped at 30 s, with plus or minus 20 % jitter; `403` (`participation.ended` and the like) and a downlink `stop` stop that searcher; `400` and `413` mark it `failed` (never retried unchanged). Each searcher uses its own seeded random stream (`seed` + index), so the same seed and area give the same tracks (NFR-1105). Runs are held in memory: a restart of the service ends them, and their participations stay as they are.

| Key (environment variable `Sar__...`) | Required                           | Default | Description                                                                            |
| ------------------------------------- | ---------------------------------- | ------- | -------------------------------------------------------------------------------------- |
| `Sar:Simulator:OperationsBaseUrl`     | Yes                                |         | Base URL of the `operations` API                                                       |
| `Sar:Simulator:TelemetryBaseUrl`      | Yes                                |         | Base URL of the `telemetry` API                                                        |
| `Sar:Simulator:ServicePrincipal`      | No                                 |         | Development principal sent as `X-Dev-Principal` to both (D5; client credentials later) |
| `Sar:Simulator:MaxSearchersPerRun`    | No                                 | 200     | Upper bound of `count`                                                                 |
| `Sar:Simulator:MaxRuns`               | No                                 | 10      | Runs that may run at the same time                                                     |
| `Sar:Authorization:...`               | See `libs/authorization/README.md` |         | Bundles and the development principals                                                 |

## Build and test

```bash
dotnet build simulator/Sar.Simulator.sln
dotnet test simulator/Sar.Simulator.sln
```
