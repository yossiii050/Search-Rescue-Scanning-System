# simulator

.NET 10 simulated location source implementing the canonical ICD-001 scanner interface solely through the generated `Sar.Contracts.TelemetryClient` (ADR-0011, NFR-1101, NFR-1105).

| Item     | Value                                                                                                                                                                               |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Projects | `src/Sar.Simulator.Core` (movement models, search areas, deterministic PRNG, simulated location source); `tests/Sar.Simulator.Core.Tests`; `tests/Sar.Simulator.Architecture.Tests` |
| Contract | ICD-001 (`contracts/openapi/telemetry.v1.yaml`, `contracts/schemas/location.schema.json`) via generated `Sar.Contracts.TelemetryClient`                                             |
| Scope    | Simulation core (S2-13). Control API, participation creation via `OperationsClient`, run orchestration, and Docker image are added in S2-14.                                        |

## Design

- **Scanner abstraction (ADR-0011, NFR-1101):** `SimulatedLocationSource` submits batches exclusively via `Sar.Contracts.TelemetryClient` using generated `LocationBatch` / `LocationReport` models. It has no reference to any service project, database, NATS, or raw `HttpClient`.
- **Pluggable movement (`IMovementModel`):** `RandomWalkMovementModel` models an on-foot searcher (default 0.8–1.6 m/s) inside an `ISearchArea` (`CircularSearchArea`, `BoundingBoxSearchArea`, or `PolygonSearchArea`), steering inward at boundaries so positions always stay inside the configured area.
- **Determinism (NFR-1105):** Time comes from an injected `TimeProvider`; randomness (movement, accuracy, deterministic RFC 4122 v4 `batchId`) comes from an injected `IRandomSource` (`SeededRandomSource`, cross-platform `xoshiro256**` seeded via `SplitMix64`). Identical seeds and configurations produce identical report sequences and batches.
- **Sequencing and batching (ICD-001 §2):** Per-source `seq` starts at `0` (configurable) and increments monotonically without reuse. Batches chunk up to 500 reports in ascending `seq` order, retain buffered reports on failed uploads with idempotent `batchId` reuse, and apply `downlink` config and collection mode on `200 OK`.

## Contract validation in tests

Tests use an in-process fake `HttpMessageHandler` (`ContractValidatingTelemetryHandler`) that validates every uploaded wire-format JSON batch directly against `contracts/schemas/location.schema.json#/$defs/LocationBatch` using `JsonSchema.Net` 7.4.0 (MIT, JSON Schema Draft 2020-12 with format validation enabled). A pure .NET validator was chosen over shelling out to Node so `dotnet test` and `_dotnet-service.yml` run self-contained without a Node runtime.

## Build and test

```bash
dotnet build simulator/Sar.Simulator.sln
dotnet test simulator/Sar.Simulator.sln
```
