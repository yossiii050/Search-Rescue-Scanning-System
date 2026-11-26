# Docker Compose

Local environment (ADR-0012 §5). Needs **Docker Compose v2.30 or later** (`--wait` with the one-shot `db-init` service; v5 was used). Three profiles:

| Profile    | Starts                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------ |
| `infra`    | PostgreSQL (PostGIS), NATS (JetStream), Aspire Dashboard                                                           |
| `services` | `infra` plus `operations`, `telemetry`, `coverage`, `realtime-gateway`, `simulator`, `edge-gateway` (S2-20, S3-16) |
| `full`     | `services` plus the C2 web app (`c2-web`, nginx serving the production build)                                      |

```bash
docker compose -f deploy/compose/compose.yaml --profile infra up -d             # infrastructure only
docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait   # everything (first build takes minutes)
```

### Windows notes

- **Docker Desktop with WSL2:** Make sure Docker Desktop is running ("Engine running") with the WSL 2 backend enabled.
- **`DOCKER_HOST` must be empty:** A set `DOCKER_HOST` environment variable prevents `docker compose` from reaching the Docker Desktop engine (`echo $env:DOCKER_HOST` in PowerShell / `echo "$DOCKER_HOST"` in Git Bash must be empty).
- **Compose v2.30+:** Check `docker compose version` (`v2.30` or later, or `v5.x` in current Docker Desktop releases).

| Service                  | Host port (all bind to 127.0.0.1) | Purpose                                                                                       |
| ------------------------ | --------------------------------- | --------------------------------------------------------------------------------------------- |
| postgres (PostGIS)       | 5432                              | Databases: `sar` (default), `operations`, `telemetry`, `coverage` (one per service, ADR-0006) |
| nats (JetStream enabled) | 4222, 8222 (monitoring)           | Event bus (ADR-0003)                                                                          |
| aspire-dashboard         | 18888 (UI), 4317 (OTLP gRPC)      | Logs, traces, metrics (ADR-0012 §7); the services export to it                                |
| edge-gateway             | 5000                              | The one origin of the C2: REST, snapshots, simulator control API, `/hubs/c2`                  |
| c2-web (`full` only)     | 5173                              | The C2 (live feed, development token baked in)                                                |

`operations`, `telemetry`, `coverage`, `realtime-gateway` and `simulator` publish no host port: reach them through the edge gateway. Startup order follows health: `db-init` (creates the databases, idempotent) and NATS, then `operations`, `telemetry` and `coverage` (they migrate their database at startup), then `realtime-gateway` and `simulator`, then `edge-gateway`, then `c2-web`. The health checks call `/health/ready` with a bash TCP request, because the runtime images have no `curl`.

**Development only.** The services run with `ASPNETCORE_ENVIRONMENT=Development` and the development authentication handler (D5, `libs/authorization`): anyone who can reach a service can act as the configured principals (`controller`, `simulator`). Published ports therefore bind to `127.0.0.1`. Never expose this environment to a network. The `c2-web` image has the token `dev:controller` baked in (`VITE_DEV_ACCESS_TOKEN`).

Stop with `docker compose -f deploy/compose/compose.yaml --profile full down`; add `--volumes` to also drop the stored data. Default credentials are for local development only; override them through `.env` (see `.env.example`).

- Demo script and smoke test: [`tools/demo`](../../tools/demo/README.md)
- Sprint 1 (recorded feed) and Sprint 2 (live feed) demo runbook: [docs/runbooks/sprint-02-demo.md](../../docs/runbooks/sprint-02-demo.md)
- Restart and fault-isolation scenarios (S2-22, nightly workflow `.github/workflows/e2e-faults.yml`): [`tests/e2e`](../../tests/e2e/README.md)
- NFR-101 location display latency report (S2-21, p50 = 656 ms, p95 = 946 ms ≤ 2 s at 50 searchers): [docs/performance/c2-latency.md](../../docs/performance/c2-latency.md)

## Verification record: S0-04 (re-verified in S2-20)

Run on 2026-11-26 against `docker compose --profile services up -d --wait` (Docker Engine 29.9.3, Compose v5):

| AC                                      | Result                                                                                                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. The profile starts all three healthy | `postgres` and `nats` report `(healthy)`. The Aspire Dashboard image has no health check: it is `Up` and its UI answers (HTTP 302 to its login-free start page) |
| 2. PostGIS extension available          | `pg_available_extensions`: `postgis 3.5.2`; `SELECT postgis_version()` returns `3.5 USE_GEOS=1 USE_PROJ=1 USE_STATS=1`                                          |
| 3. JetStream enabled                    | `GET :8222/jsz` answers with the JetStream state (2 streams, 5 consumers during the check; store `/data/jetstream`)                                             |
| 4. Dashboard reachable locally          | `http://localhost:18888/` answers                                                                                                                               |
