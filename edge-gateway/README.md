# edge-gateway

YARP-based single external entry point for browser clients and external callers (ADR-0012 §6, architecture §6.7).

Scope: HTTP routing, WebSocket proxying for `/hubs/c2`, and CORS for configured C2 origins (S2-17, S3-09); the identity API, Keycloak under `/auth`, and a rate limit on the login endpoints (S4-11). The `Authorization` header is forwarded unchanged (services validate the token, ADR-0007). TLS termination (NFR-601) is deferred until before any non-local deployment.

## Routes

| Path                                                                                                    | Destination            | Notes                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/v1/c2/incidents/{incidentId}/telemetry-snapshot`                                                      | `telemetry`            | ICD-002 §4                                                                                                                                                                                                                      |
| `/v1/c2/incidents/{incidentId}/operations-snapshot`                                                     | `operations`           | ICD-002 §4                                                                                                                                                                                                                      |
| `/v1/c2/incidents/{incidentId}/coverage-snapshot`                                                       | `coverage`             | ICD-002 §4 (S3-09)                                                                                                                                                                                                              |
| `/v1/c2/incidents/{incidentId}/tracks`                                                                  | `coverage`             | Raw tracks, ICD-002 §4.2 (S3-09)                                                                                                                                                                                                |
| `/v1/telemetry/{**catch-all}`                                                                           | `telemetry`            | ICD-001                                                                                                                                                                                                                         |
| `/v1/incidents/{**catch-all}`                                                                           | `operations`           | ICD-004 (including `PUT /v1/incidents/{incidentId}/coverage-settings`)                                                                                                                                                          |
| `/v1/participations/{**catch-all}`                                                                      | `operations`           | ICD-004                                                                                                                                                                                                                         |
| `/v1/simulator/{**catch-all}`                                                                           | `simulator`            | Simulator control API (S2-14)                                                                                                                                                                                                   |
| `/v1/me`, `/v1/users/{**}`, `/v1/qualifications/{**}`, `/v1/audit/{**}`, `/v1/security-events`          | `identity`             | ICD-005 (S4-11)                                                                                                                                                                                                                 |
| `/auth/{**catch-all}`                                                                                   | Keycloak               | Path forwarded unchanged: Keycloak runs with `KC_HTTP_RELATIVE_PATH=/auth` and `KC_PROXY_HEADERS=xforwarded`, so its public URLs and the token issuer follow the gateway origin. Its own CORS headers pass through (one value). |
| `/auth/realms/{realm}/login-actions/authenticate`, `/auth/realms/{realm}/protocol/openid-connect/token` | Keycloak               | Rate limited per source address (below)                                                                                                                                                                                         |
| `/hubs/c2/{**catch-all}`                                                                                | `realtime-gateway`     | SignalR negotiate and WebSocket transport (ICD-002 §2)                                                                                                                                                                          |
| `/health/live`, `/health/ready`                                                                         | Local health endpoints | `Sar.Hosting` defaults                                                                                                                                                                                                          |

## Configuration

All keys live under `Sar:EdgeGateway` (environment variables use `Sar__EdgeGateway__<Key>`). Startup fails with the missing/invalid key name if any required key is absent or malformed (`docs/conventions/dotnet.md` §4).

| Key                                       | Required                    | Development default         | Description                                                                                                                                                    |
| ----------------------------------------- | --------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sar:EdgeGateway:TelemetryBaseUrl`        | Yes                         | `http://localhost:5101`     | Base HTTP(S) URL of `telemetry`                                                                                                                                |
| `Sar:EdgeGateway:OperationsBaseUrl`       | Yes                         | `http://localhost:5102`     | Base HTTP(S) URL of `operations`                                                                                                                               |
| `Sar:EdgeGateway:RealtimeGatewayBaseUrl`  | Yes                         | `http://localhost:5103`     | Base HTTP(S) URL of `realtime-gateway`                                                                                                                         |
| `Sar:EdgeGateway:SimulatorBaseUrl`        | Yes                         | `http://localhost:5104`     | Base HTTP(S) URL of `simulator`                                                                                                                                |
| `Sar:EdgeGateway:CoverageBaseUrl`         | No (`http://coverage:8080`) | `http://localhost:5105`     | Base HTTP(S) URL of `coverage` (defaults to the Compose service address when omitted)                                                                          |
| `Sar:EdgeGateway:IdentityBaseUrl`         | No (`http://identity:8080`) | `http://localhost:5106`     | Base HTTP(S) URL of `identity` (S4-11)                                                                                                                         |
| `Sar:EdgeGateway:KeycloakBaseUrl`         | No (`http://keycloak:8080`) | `http://localhost:8081`     | Base HTTP(S) URL of Keycloak, proxied under `/auth` (S4-11)                                                                                                    |
| `Sar:EdgeGateway:LoginRateLimitPerMinute` | No (30)                     | 30                          | Login form submits and token requests per minute from one source address, then `429` with Problem `reasonCode` `auth.rate-limited` and `Retry-After` (NFR-604) |
| `Sar:EdgeGateway:AllowedOrigins`          | Yes (≥ 1 origin)            | `["http://localhost:5173"]` | Explicit browser origins allowed by CORS and WebSocket `Origin` checks (no wildcards)                                                                          |

## Build and test

```bash
dotnet build edge-gateway/Sar.EdgeGateway.sln
dotnet test edge-gateway/Sar.EdgeGateway.sln
docker build -f edge-gateway/Dockerfile -t sar-edge-gateway .
```

## Sprint 5 routes (S5-13)

`/v1/catalogs`, `/v1/reference-points/**`, `/v1/subjects/**` (photo, resolve, edit) go to `operations`; `/v1/subjects/{id}/sensitive` and `/sensitive-access` go to `subject-vault` (`Sar:EdgeGateway:SubjectVaultBaseUrl`, default `http://subject-vault:8080`). `PUT /v1/subjects/{id}/photo` is limited to `Sar:EdgeGateway:PhotoUploadMaxBytes` (default 6 MB): a larger body is answered `413` with the reason code `request.too-large` at the gateway. Other routes keep the default limit.
