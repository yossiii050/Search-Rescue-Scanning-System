# @sar/e2e

End-to-end restart and fault-isolation scenarios on the Compose environment (S2-22, `docs/conventions/dotnet.md` §11 rule 7). They are not unit tests: they need the stack and take several minutes, so the script is called `e2e`, not `test`, and the PR Node CI does not run it. In GitHub Actions they run nightly (`03:17 UTC`) and on demand via `workflow_dispatch` in [`.github/workflows/e2e-faults.yml`](../../.github/workflows/e2e-faults.yml). For interactive manual execution of the same fault steps in the browser, see the [Sprint 1 and Sprint 2 demo runbook](../../docs/runbooks/sprint-02-demo.md) (§3.5 and §3.6).

```bash
docker compose -f deploy/compose/compose.yaml --profile services up -d --build --wait
npm ci
npm run e2e -w @sar/e2e
```

On Windows, make sure Docker Desktop with the WSL 2 backend is running, `DOCKER_HOST` is empty (`echo $env:DOCKER_HOST` in PowerShell), and Docker Compose is v2.30 or later.

Each scenario opens an incident, starts a seeded simulator run (8 searchers, one upload per second), connects a C2 client, and then disturbs the stack:

| Scenario                   | Disturbance                               | Asserted                                                                                                                                                                                                               |
| -------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `telemetry` restart        | `docker compose restart telemetry`        | The C2 shows fresh positions of every searcher within 30 s of the recovery; uploads are acknowledged again.                                                                                                            |
| `realtime-gateway` restart | `docker compose restart realtime-gateway` | The C2 reconnects and resyncs within 30 s; it shows exactly the searchers of the snapshot, none twice.                                                                                                                 |
| `operations` restart       | stop, 8 s, start                          | While it is down, telemetry keeps acknowledging uploads and the live feed flows (NFR-803); afterwards its snapshot is complete, it opens a new incident, and its outbox drains.                                        |
| NATS stopped for 60 s      | `docker compose stop nats`                | Uploads are still acknowledged without a single searcher error, the events wait in the telemetry outbox (persist before publish, NFR-802), and after the recovery the outbox drains and the C2 catches up within 30 s. |

After every scenario the services are started again if a scenario left one stopped, the run is stopped and the evidence check runs: **no acknowledged report is lost** (NFR-801 AC 1, NFR-802 AC 1): for every searcher, the number of reports stored in the `telemetry` database is at least the number the simulator got a `200` for, and the stored sequence has no hole.

The C2 client (`src/c2client.mjs`) follows ICD-002 §1 and the recovery rules of §1.1 without a browser: per-stream buffering, snapshots, sequence and `fromSeq` gap rules, one resync per stream at a time, `stream.resync-required.v1`, a `failed` stream after 3 consecutive resyncs, and exponential backoff with jitter for the hub connection and the snapshots (the health indication of rule 6 is a UI matter and not part of it). "Recovered" means live position messages of every searcher arrived after the component's recovery (a snapshot alone does not count), and every scenario has one 30 s deadline from that moment. It proves the server side of the contract; the `HubFeed` of `apps/c2-web` has its own unit tests. `src/compose.mjs` controls Compose and reads the `telemetry` and `operations` databases (read-only checks; the scenarios never write to them).

| Variable              | Default                 | Meaning                              |
| --------------------- | ----------------------- | ------------------------------------ |
| `E2E_SEARCHERS`       | 8                       | Searchers per run                    |
| `E2E_NATS_OUTAGE_MS`  | 60000                   | Length of the NATS outage            |
| `SAR_COMPOSE_PROFILE` | `services`              | Compose profile of the running stack |
| `SAR_EDGE_URL`        | `http://localhost:5000` | Edge gateway                         |

## Security tests (S4-17)

```bash
docker compose -f deploy/compose/compose.yaml --profile services up -d --build --wait
npm run e2e:security -w @sar/e2e        # E2E_SECURITY_REPETITIONS=50 by default; E2E_WRITE_RESULTS=1 rewrites docs/performance/permission-propagation.json
```

| Part                              | What it asserts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) every endpoint of every spec  | The operations are read from `contracts/openapi/*.v1.yaml` (never listed by hand). Each is called through the edge gateway without a token and with a malformed token (`401`) and with the token of a Casual user (`403 auth.capability-missing`); `GET /v1/me` and the upload `POST /v1/telemetry/batches` are the two a Casual user may reach (empty body). The three operations of later sprints that nothing serves yet (priority events, downlink) must never answer `2xx`. The row counts of the audit, user, catalog, incident, participation, batch, and report tables are equal before and after |
| (b) permission propagation        | `E2E_SECURITY_REPETITIONS` (50) times: assign a role, block, and revoke the role of a user whose session (REST token and hub connection) is already open; the time from the administrative call to the effect on REST (`403` appears or goes) and on the hub (`subscribeIncident` works, or the connection closes with `session.revoked`) must have p95 <= 10 s (NFR-104). Method and results: [permission-propagation.md](../../docs/performance/permission-propagation.md)                                                                                                                              |
| (c) no credential or token stored | Every password and token the tests used (whole, and payload and signature parts) is searched in the logs of the services (`docker compose logs`, or the files of `E2E_LOG_FILES`) and in a data dump of the `identity`, `operations`, `telemetry`, and `coverage` databases: none may be found (NFR-602 AC 1)                                                                                                                                                                                                                                                                                             |
