# edge-gateway

YARP-based single external entry point for browser clients and external callers (ADR-0012 §6, architecture §6.7).

Sprint 2–3 scope (S2-17, S3-09): HTTP routing, WebSocket proxying for `/hubs/c2`, and CORS for configured C2 origins. TLS termination (NFR-601) and edge rate limiting (NFR-604) are deferred until before any non-local deployment.

## Routes

| Path                                                | Destination            | Notes                                                                  |
| --------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------- |
| `/v1/c2/incidents/{incidentId}/telemetry-snapshot`  | `telemetry`            | ICD-002 §4                                                             |
| `/v1/c2/incidents/{incidentId}/operations-snapshot` | `operations`           | ICD-002 §4                                                             |
| `/v1/c2/incidents/{incidentId}/coverage-snapshot`   | `coverage`             | ICD-002 §4 (S3-09)                                                     |
| `/v1/c2/incidents/{incidentId}/tracks`              | `coverage`             | Raw tracks, ICD-002 §4.2 (S3-09)                                       |
| `/v1/telemetry/{**catch-all}`                       | `telemetry`            | ICD-001                                                                |
| `/v1/incidents/{**catch-all}`                       | `operations`           | ICD-004 (including `PUT /v1/incidents/{incidentId}/coverage-settings`) |
| `/v1/participations/{**catch-all}`                  | `operations`           | ICD-004                                                                |
| `/v1/simulator/{**catch-all}`                       | `simulator`            | Simulator control API (S2-14)                                          |
| `/hubs/c2/{**catch-all}`                            | `realtime-gateway`     | SignalR negotiate and WebSocket transport (ICD-002 §2)                 |
| `/health/live`, `/health/ready`                     | Local health endpoints | `Sar.Hosting` defaults                                                 |

## Configuration

All keys live under `Sar:EdgeGateway` (environment variables use `Sar__EdgeGateway__<Key>`). Startup fails with the missing/invalid key name if any required key is absent or malformed (`docs/conventions/dotnet.md` §4).

| Key                                      | Required                    | Development default         | Description                                                                           |
| ---------------------------------------- | --------------------------- | --------------------------- | ------------------------------------------------------------------------------------- |
| `Sar:EdgeGateway:TelemetryBaseUrl`       | Yes                         | `http://localhost:5101`     | Base HTTP(S) URL of `telemetry`                                                       |
| `Sar:EdgeGateway:OperationsBaseUrl`      | Yes                         | `http://localhost:5102`     | Base HTTP(S) URL of `operations`                                                      |
| `Sar:EdgeGateway:RealtimeGatewayBaseUrl` | Yes                         | `http://localhost:5103`     | Base HTTP(S) URL of `realtime-gateway`                                                |
| `Sar:EdgeGateway:SimulatorBaseUrl`       | Yes                         | `http://localhost:5104`     | Base HTTP(S) URL of `simulator`                                                       |
| `Sar:EdgeGateway:CoverageBaseUrl`        | No (`http://coverage:8080`) | `http://localhost:5105`     | Base HTTP(S) URL of `coverage` (defaults to the Compose service address when omitted) |
| `Sar:EdgeGateway:AllowedOrigins`         | Yes (≥ 1 origin)            | `["http://localhost:5173"]` | Explicit browser origins allowed by CORS and WebSocket `Origin` checks (no wildcards) |

## Build and test

```bash
dotnet build edge-gateway/Sar.EdgeGateway.sln
dotnet test edge-gateway/Sar.EdgeGateway.sln
docker build -f edge-gateway/Dockerfile -t sar-edge-gateway .
```
