# ADR-0011: Location Source Abstraction and Simulator Design

| Field   | Value                                                                                                                                                                                              |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted**                                                                                                                                                                                       |
| Date    | 2026-11-25                                                                                                                                                                                         |
| Decider | Yossi (Product Owner)                                                                                                                                                                              |
| Related | Project principle "location source abstraction"; ADR-0002, ADR-0004, ADR-0010; vision C-3, C-4, §8.2, §9.3; FR-501, FR-502, FR-507, FR-513, FR-514; NFR-403, NFR-803, NFR-1101, NFR-1104, NFR-1105 |

## Context

- Mandatory principle: one generic scanner interface; the phone, the simulator, and future hardware are implementations of it, so changing hardware does not affect the rest of the system.
- FR-501: one common location report contract, identical processing regardless of source type.
- NFR-1101: the simulator uses only the public contract; new source types need no change to coverage, map, incident, or tasking.
- NFR-403: the contract carries sub-meter accuracy, altitude, vertical accuracy, and a precision class.
- NFR-1105: deterministic simulation. FR-513/514: simulated searchers with movement patterns and lane sweeps.
- Future devices may not speak HTTPS/JSON: NMEA over Bluetooth, APRS, Meshtastic, and others (vision §9.3).

## Options

| Option                                                                                                                                                                                     | Pros                                                                                                                                                                      | Cons                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| A. The public contract is the only abstraction                                                                                                                                             | Simple; satisfies NFR-1101                                                                                                                                                | Hardware that cannot speak HTTPS/JSON is not supported              |
| B. Adapter plugins inside `telemetry`                                                                                                                                                      | New hardware enters in one place                                                                                                                                          | Every new format changes a core service; hurts NFR-803 and NFR-1104 |
| C. Two layers: the canonical contract is the abstraction; a separate `source-gateway` with adapters for devices that cannot speak it; a `LocationProvider` interface inside the mobile app | `telemetry` never changes for new hardware; "dumb" hardware supported without breaking the principle; the phone can switch between internal GNSS and an external receiver | An extra layer, built only when such hardware arrives               |

## Decision

**Option C.**

### 1. Canonical contract (the scanner interface)

- `LocationReport` (routine channel) and `PriorityEvent` (priority channel), specified in `docs/icd/` and `contracts/` (ADR-0004), are the scanner interface.
- Every report identifies `sourceType` (open catalog: `phone`, `simulator`, future types) and `precisionClass`.
- Every source, whatever its type, submits through the same `telemetry` endpoints and is processed identically (FR-501).

### 2. Source gateway (future)

- Devices that cannot speak the canonical contract connect to a separate `source-gateway` service. Per-protocol adapters translate their data into canonical reports and submit them through the public `telemetry` API.
- The gateway is **not built in MVP**. It is introduced by its own ADR when the first such device is promoted from the backlog.

### 3. Mobile app

- `LocationProvider` (internal interface): emits position samples with accuracy and timestamps. Initial implementation: device GNSS (ADR-0010). Future: external Bluetooth GNSS receiver.
- `TelemetryPipeline`: receives samples from the active provider, buffers, batches, uploads, and handles the downlink. It does not know where samples come from.

### 4. Simulator

- **Process:** one .NET 10 service runs N simulated sources, each with its own `sourceId`.
- **Control:** a control API, protected by the `simulation.manage` capability, to launch, configure, and stop simulated searchers (FR-513). Only Exercise-mode incidents are accepted.
- **Participation:** the simulator creates simulated participations through the public `operations` API, as Trained participants marked simulated (FR-513 AC 3, AC 5).
- **Uplink:** it submits batches and priority events through the public `telemetry` API with client credentials, exactly like a phone (NFR-1101). It has no access to any service's database or internal events.
- **Movement models** (`IMovementModel`, pluggable): drawn path and random walk within an area (MVP); lane sweep of an assigned task area by sweep width (FR-514, Early).
- **Determinism:** each run has a seed; time comes from an injected clock (.NET `TimeProvider`). The same seed and configuration produce identical report sequences (NFR-1105).
- **Fault injection (P3 extension point):** comms loss, battery drain, and GNSS degradation will be decorators on a simulated source. Not built in MVP.
- **Time:** simulated device time equals real time. Accelerated time is excluded, because it conflicts with clock-skew detection (FR-507).

## Consequences

- The ICD for `LocationReport` and `PriorityEvent` is the first contract written (Sprint 0).
- A contract test suite verifies that a phone-shaped and a simulator-shaped report sequence produce identical server-side results (FR-501 AC 2).
- The simulator is the first real client of `telemetry` and the load-test harness for NFR-201 and NFR-202.
- New hardware families require either nothing new on the server (if they speak the contract) or a new adapter in `source-gateway` only.
