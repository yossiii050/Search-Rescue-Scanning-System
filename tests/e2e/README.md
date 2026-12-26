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

## Incident, privacy, and log tests (S5-20)

```bash
docker compose -f deploy/compose/compose.yaml --profile services up -d --build --wait
npm run e2e:incidents -w @sar/e2e
```

Nightly and on demand in [`.github/workflows/e2e-incidents.yml`](../../.github/workflows/e2e-incidents.yml). Users are registered through the Keycloak admin API (development only), like the Sprint 5 demo.

| Part             | What it asserts                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) FR-902 AC 1  | The action of each of the 20 log entry types of D7 (the list is read from `GET /v1/catalogs`) produces an entry in the incident log.                                                                                                                                                                                                                |
| (b) FR-1006 AC 1 | No schema of `c2`, `operations`, `events`, or `downlink` has a sensitive property (every live message type included); every operation of every OpenAPI spec (parsed from the files, count cross-checked) answers without the sensitive value; the vault refuses a token without `subjects.sensitive.view`; the hub feed carries no sensitive value. |
| (c) FR-215       | Subjects, reference points, log, version, and live feed of one incident do not appear in another; closing one leaves the other open and editable.                                                                                                                                                                                                   |
| (d) FR-214       | A closure with an override ends the participations (log), refuses edits, subjects, joins, and vault writes (`incident.not-open`), rejects a later report, and leaves telemetry, coverage, and vault history readable.                                                                                                                               |

Decisions of S5-20 (recorded here, no requirement changed):

1. The default bundles have no role that holds every capability except `subjects.sensitive.view` (the Incident Commander, C2 Operator, and Exercise Controller all hold it). Part (b) therefore scans every operational endpoint with the Incident Commander's token, who may view sensitive data, so a value that leaked into any operational response would show; the stricter claim is carried by the vault being the only place that holds the fields (checked in the schemas), and by a token without the capability (the System Administrator role with the Trained trust level; the Team Leader bundle is incident-scoped and cannot be assigned globally, S9-01) being refused by the vault. If a role without the capability and with full operational access is wanted, it is a bundle change for the Product Owner.
2. The two vault operations that carry the fields and the `DELETE` operations are covered by explicit checks, not by the generic empty-body scan.
3. The security test (S4-17) now includes the `subject-vault` spec and the Sprint 5 tables; a Casual user may read non-sensitive subjects and photos (`subjects.view.basic`).

## Sprint 6 (S6-11)

`npm run e2e:sprint6 -w @sar/e2e` runs the Sprint 6 demo flow (`tools/demo/src/sprint6-lib.mjs`, demo steps 2 to 11) on the stack of `docker compose --profile full up`: participation approval, teams, the task lifecycle with the simulated field, queue reasons, removal and accountability, and the end of the search, with the log entry types checked.

## Sprint 7 (S7-11)

`npm run e2e:sprint7 -w @sar/e2e` runs the backend side of demo steps 3 to 16 (`docs/backlog/sprint-07.md` section 5) on the stack of the `services` or `full` profile: priority events and their alerts on two C2 connections, acknowledgement and resolution, the Team Leader copy, the subject-found restriction, critical findings, false alarms, the communication and battery warnings, Info alerts, a team broadcast, the cross-incident summary, and the end of the search with the event log. The searchers are the personas of `tools/demo/scenarios/sprint-07.json`, run by the simulator; the test sends the priority events itself. Steps 10 to 12 wait for T2 (600 s, FR-511), so the suite takes about 12 minutes; it runs nightly in `e2e-incidents.yml`. The C2 side of the same steps is `npm run e2e:sprint7-c2`. The latency measurement of NFR-102 and NFR-103 is `npm run measure:alert-latency -w @sar/demo` ([alerts-latency.md](../../docs/performance/alerts-latency.md)).

## Team Leader from the field (S11-06)

`npm run e2e:sprint11 -w @sar/e2e` runs on the stack of `docker compose --profile services up` (nightly in `e2e-incidents.yml`), at the API level with users registered through the Keycloak admin API. It opens its own Exercise incident and closes it at the end. It asserts: the team's assignment is answered only by its leader, an individual's only by the individual, and a rejection returns the task to the queue (FR-404; the leader may report a member's outcome, FR-408); the roster shows only the own members, with state, communication status, distress, position, accuracy, and device time, and is refused to a member and to another leader (FR-316, NFR-401); Casual requests are approved into the team or rejected by the leader, and a decided request is not decided again (FR-305 AC 4); the leader's commands end with the appointment (FR-112). `lost-contact` is not covered.

## Sprint 8 live field and C2 (S8-13)

`npm run e2e:sprint8-field -w @sar/e2e` runs M2 demo steps 14 to 18 (`docs/backlog/sprint-08.md` ?5) in two browsers against the running stack (`--profile full`, the Tailscale origins of `deploy/compose/.env`; set `SAR_COMPOSE_ENV_FILE` when the `.env` is in another checkout): the field app in WebKit with the iPhone profile (393x852) and the C2 web in Chromium. The spec (`src/sprint8-field-live.spec.mjs`) starts the field dev server in live mode on `http://127.0.0.1:5174` (an origin of the Keycloak client `field-web`; the port must be free) with `src/field-live.vite.config.mjs`, which proxies `/v1` and `/hubs` to the edge, and the fixture replay track as the location source. It opens its own Exercise incident (300 m circle) and uses its own Trained user `e2e-s8-field` and Incident Commander `e2e-s8-commander` (Keycloak admin API, development only, passwords replaced on every run), so the M2 demo incident is never touched. `after` resolves an open SOS, checks the participant out, and closes the incident, also when a step fails, and stops the dev server.

| Step | Field (WebKit, iPhone)                                                                                    | C2 (Chromium) and API                                                                                                                                                         |
| ---- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 14   | Keycloak sign-in, the incident from the backend list, join notice, readiness (location, sound, keep open) | The participant in the Searchers list and details, not simulated                                                                                                              |
| 15   | Start scan, then walk (the fixture replay track)                                                          | The participant scanning; then the position, the raw track (3+ points), and a coverage estimate (OQ-155, fixed: needs the `telemetry` build that sends the downlink `config`) |
| 16   | SOS held 1.7 s; delivered; the strip clears after the resolution                                          | The takeover with its alarm tone (release-to-takeover time logged, goal 5 s), Acknowledge, Resolve SOS with a note (API: resolved)                                            |
| 17   | The critical broadcast "test message" full screen; Acknowledge                                            | Broadcast to all from the composer; the history shows "1 / 1 acknowledged" and the recipient acknowledged                                                                     |
| 18   | Check out, confirmed summary                                                                              | The participant checked out (API and list)                                                                                                                                    |

A C2 result is waited for from the live feed first (which includes the snapshot the C2 reloads itself after a resync, OQ-152). If it is missing, the spec reloads the C2 page and waits again so the later steps still run, and the last test fails listing what needed the reload. OQ-156 (the C2 web dropped the live `alert.upserted.v1` and `broadcast.upserted.v1`) is fixed; the `c2-web` image must be built from a branch that has the fix.

| Variable                                    | Default                       | Meaning                                                               |
| ------------------------------------------- | ----------------------------- | --------------------------------------------------------------------- |
| `E2E_C2_LIVE_MS`                            | 10000                         | Wait for a C2 result from the live feed before the page reload        |
| `E2E_C2_RELOAD_MS`                          | 30000                         | Wait for it after the reload                                          |
| `E2E_C2_STRICT_LIVE`                        | unset                         | `1`: no reload; a result missing from the live feed fails the step    |
| `E2E_CHROMIUM_PATH`, `E2E_CHROMIUM_CHANNEL` | bundled Chromium, else Chrome | The C2 browser                                                        |
| `E2E_HEADED`                                | unset                         | `1`: show both browsers                                               |
| `E2E_SHOTS_DIR`                             | unset                         | Saves the last screen of both browsers there (`field.png`, `c2.png`)  |
| `E2E_DEBUG`                                 | unset                         | `1`: logs the API requests, downlinks, and hub messages of both pages |

## Coverage resilience (S3-17)

`npm run e2e:coverage-resilience -w @sar/e2e` runs three scenarios on the same environment: a 3-minute uplink outage of one searcher (the outage period must be covered, and the items must equal a recomputation from the stored tracks), a restart of `coverage` mid-run, and NATS stopped for 60 s (every accepted report reaches coverage, and a client of the coverage stream ends equal to the snapshot). It runs nightly in `e2e-faults.yml` and takes about 12 minutes on a fresh environment (longer after many runs, because the replay grows).

Each scenario ends by **dropping and recreating the `coverage` database**, which replays the retained events, and compares the result with what the service had computed. Run it only on a disposable environment. `E2E_UPLINK_OUTAGE_MS` and `E2E_NATS_OUTAGE_MS` shorten the outages for a local run.
