# @sar/demo

Demo script and end-to-end smoke test of the Sprint 2 and Sprint 3 stack (S2-20, S3-16). The Sprint 3 coverage demo steps are in [docs/runbooks/sprint-03-demo.md](../../docs/runbooks/sprint-03-demo.md). Plain Node 22 (`fetch`), one dependency (`@microsoft/signalr`, for the hub in the smoke test). Everything goes through the edge gateway, with the development principal (`X-Dev-Principal`, D5). Full step-by-step instructions for both the Sprint 1 (recorded feed) and Sprint 2 (live feed) demos are in [docs/runbooks/sprint-02-demo.md](../../docs/runbooks/sprint-02-demo.md).

Start the stack first: `docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait` (on Windows: Docker Desktop with WSL2 must be running, `DOCKER_HOST` must be empty, Compose v2.30+).

```bash
node tools/demo/src/demo.mjs up --count 40 --seed 1     # open an Exercise incident (D7) and start a seeded run
node tools/demo/src/demo.mjs pause 1                    # pause searcher 1's uplink (demo step 4)
node tools/demo/src/demo.mjs resume 1
node tools/demo/src/demo.mjs status
node tools/demo/src/demo.mjs stop                       # stops the run and checks out its participations
```

Sprint 3 (coverage, S3-16): `up --sweep-width 20` opens the incident with a sweep width and starts the searchers in the `lane-sweep` model (each sweeps its own strip in lanes spaced by the sweep width, D9). The commands for the coverage demo steps:

```bash
node tools/demo/src/demo.mjs coverage                  # step 2: coverage %, low-accuracy share, items by sweep width (an estimate, FR-610)
node tools/demo/src/demo.mjs degrade 1 30 15           # step 4: searcher 1 reports 30 m accuracy for 15 s (low-accuracy coverage); 80 m: excluded
node tools/demo/src/demo.mjs burst 2 40 10             # step 5: searcher 2 moves at 40 km/h for 10 s (segments flagged over-foot-speed)
node tools/demo/src/demo.mjs jump 3 500                # step 5: searcher 3 jumps 500 m (the point is excluded and flagged)
node tools/demo/src/demo.mjs tracks 2                  # step 5: the raw track of one searcher with the exclusion statuses (FR-611)
node tools/demo/src/demo.mjs sweep-width 40            # step 6: later coverage is 40 m wide, earlier coverage is unchanged
node tools/demo/src/demo.mjs pause 4                   # step 7: pause one searcher's uplink; `resume 4` uploads the buffered reports
```

(The step numbers are those of the C2 demo in docs/backlog/sprint-03.md section 4; the C2 itself shows the layers in S3-13 to S3-15.)

`open` and `start` do the two steps of `up` separately. The last incident and run are remembered in `tools/demo/.last-run.json` (git-ignored).

| Variable                  | Default                                                                  | Meaning                                                                          |
| ------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `SAR_EDGE_URL`            | `http://localhost:5000`                                                  | Edge gateway                                                                     |
| `SAR_C2_URL`              | `http://localhost:5173`                                                  | Only used to print the link to the C2                                            |
| `SAR_SIMULATOR_CLIENT_ID` | `simulator`                                                              | Confidential OAuth2 client ID for simulator and exercise mutations (S4-12)       |
| `SIMULATOR_CLIENT_SECRET` | `simulator_dev_secret` (dev default; also `SAR_SIMULATOR_CLIENT_SECRET`) | OAuth2 client secret for the `simulator` client                                  |
| `SAR_SIMULATOR_TOKEN_URL` | `${SAR_EDGE_URL}/auth/realms/sar/protocol/openid-connect/token`          | OAuth2 token endpoint                                                            |
| `SAR_C2_TOKEN`            | _(unset)_                                                                | Optional bearer token for C2 read views (`c2.view`); falls back to dev principal |
| `SAR_DEV_PRINCIPAL`       | `controller`                                                             | Development principal for C2 read views when `SAR_C2_TOKEN` is unset             |

## Login and roles demo (S4-16)

`node tools/demo/src/login-demo.mjs` runs demo steps 1 and 3 to 9 of Sprint 4 at the API level against the stack (`docker compose --profile services up`, tokens through the edge gateway origin): the seeded administrator (its first password change is done through the Keycloak admin API, as a person does it on the login page), a newly registered user who is Casual and has no C2 access, a PKCE login, C2 Operator assigned and effective within 10 s on the same token, a sensitive tag in the catalog assigned with Trained, a Casual token refused with a reason code (the curl commands are printed), block (the hub connection closes with `session.revoked`, refresh and login are refused, the old token is rejected) and unblock, credential reset, lockout after five wrong passwords, and the audit trail and security log. Step 10 is the unchanged coverage demo above (`demo.mjs up`, `coverage`). `SAR_KEYCLOAK_URL` (default `http://localhost:8081`), `KEYCLOAK_ADMIN`, `KEYCLOAK_ADMIN_PASSWORD`, `SAR_ADMIN_USERNAME`, and `SAR_ADMIN_PASSWORD` change the development defaults.

## Incident management demo (S5-19)

`node tools/demo/src/incident-demo.mjs` (or `npm run incident-demo -w @sar/demo`) runs demo steps 1 to 11 of Sprint 5 (docs/backlog/sprint-05.md section 5) at the API level against the stack of `docker compose --profile services up`: it creates an Incident Commander, a C2 Operator, and a Trained user (the seeded administrator assigns the roles), opens two incidents, edits type, sensitivity, and radius, adds subjects with a photo and sensitive fields in the vault, checks that `operations` serves no sensitive field and the vault refuses a token without `subjects.sensitive.view`, adds and moves reference points, runs the simulation, writes a manual log entry and a correction, resolves the subjects, ends the search, and closes the incident (first refused with the unaccounted list, then with an override and a reason). It prints the `curl` commands of the steps that show a rejection (6, 9, 11). The C2 does the same in the browser (docs/runbooks/sprint-05-demo.md).

## Participation, teams, and tasking demo (S6-11)

`node tools/demo/src/sprint6-demo.mjs` (or `npm run sprint6-demo -w @sar/demo`) runs demo steps 2 to 11 of Sprint 6 (docs/backlog/sprint-06.md section 5) at the API level against the stack of `docker compose --profile full up`: it starts the scenario `scenarios/sprint-06.json` (8 simulated searchers: 2 TL-qualified with one `medical`, 3 trained, 3 casual; the simulated field accepts invitations and assignments and reports a partial outcome after 40 s; searcher 5 is checked out while it works on a task), approves two Casual searchers and rejects one, creates the teams Alpha and Bravo with leaders and invitations, draws an area task partly outside the search area, assigns it to Alpha and waits for in progress and a coverage %, has an independent searcher reject a task (a second run with rejection probability 1), checks the partial outcome and closes the task, removes a searcher and marks it accounted for, releases another, sees "assignee left", checks out Alpha's leader and sets Alpha to supervised by C2, and ends the search. Each step asserts its result; the same flow is the end-to-end test `npm run e2e:sprint6 -w @sar/e2e`, which also checks the event log types (FR-902). Both need a Keycloak (users are provisioned through the admin API, as in the Sprint 4 and 5 demos).

## Smoke test (S2-20 AC 2)

```bash
npm ci
node tools/demo/src/smoke.mjs        # SMOKE_COUNT=5, SMOKE_TIMEOUT_MS=10000 by default
```

Since S5-19 it also opens an incident, adds a subject with sensitive fields in the vault, and reads the log (the entries of the opening, the subject, and the sensitive change, with no value in them). Since S4-16 it first registers a user, logs in with PKCE through the hosted page of the realm (`field-test`), calls `/v1/me` (Casual), and checks that a call without a token, with a malformed token, and with a Casual token (on `POST /v1/incidents`) is rejected. Then it opens an incident, subscribes to the hub, starts a run of N searchers, and asserts within the timeout that all N appear **with a position in the telemetry snapshot** and that **position messages for all N arrive on the hub**; then that the operations snapshot lists N simulated participants scanning, that stopping the run checks every participation out, and that no `stream.resync-required.v1` was needed. CI runs it against the compose stack (`.github/workflows/e2e-smoke.yml`).

## Related verification and measurements

- **NFR-101 latency measurement (S2-21):** with `--count 50` and the default 500 ms position batching window, server-receive to C2-display latency is **p50 = 656 ms, p95 = 946 ms ≤ 2,000 ms** ([docs/performance/c2-latency.md](../../docs/performance/c2-latency.md), measured with `apps/c2-web/scripts/measure-latency.ts`).
- **Restart and fault-isolation scenarios (S2-22):** automated mid-run restarts of `telemetry`, `realtime-gateway`, and `operations` plus a 60 s NATS outage live in [`tests/e2e`](../../tests/e2e/README.md) (`npm run e2e -w @sar/e2e`, nightly workflow `.github/workflows/e2e-faults.yml`).

## Coverage smoke and check (S3-16)

The smoke test also asserts the coverage path (simulator -> `telemetry` -> `coverage` -> bus -> `realtime-gateway` -> hub): a **non-empty coverage snapshot** (coverage % above 0, an estimate) and a **`coverage.updated.v1` on the hub** within the same 10 s of the first reports, and that coverage messages arrive in ascending sequence.

`verify-coverage.mjs` runs demo steps 1 and 4 to 7 at the service level (S3-16 AC 1; the C2 view is S3-19). 4 to 5 minutes; not part of CI (S3-17 and S3-19 can run it nightly); `npm run verify:coverage -w @sar/demo`:

| Step                  | What the check asserts                                                                                                                                                        |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 and 2               | an incident opened with sweep width 20 m, a lane-sweep run; the coverage % grows, the gaps and `coverage.updated.v1` arrive on the hub                                        |
| 4 (degraded accuracy) | 30 m: low-accuracy coverage and a low-accuracy share above 0; 80 m: the reports are `excluded-accuracy` in the raw track, with no segment                                     |
| 5 (burst and jump)    | a 40 km/h burst gives `over-foot-speed` segments, a 500 m jump an `excluded-jump` point in the raw track                                                                      |
| 6 (sweep width 40 m)  | later items are 40 m wide; earlier items keep their id, width and geometry                                                                                                    |
| 7 (uplink outage)     | the hub reports a communication status other than `ok` for the paused searcher, its coverage stops growing, and after the resume the buffered reports cover the outage period |
| whole run             | no `stream.resync-required.v1`, coverage sequences ascending and unique                                                                                                       |

`VERIFY_SEARCHERS` (default 6) and `VERIFY_OUTAGE_SEC` (default 45) change the size and the outage. The compose `coverage` service uses one-minute buckets (`Sar__Coverage__BucketSeconds`), so that the coverage of a short run is split into items that become final.

## Live field demo and SOS latency (S8-13)

Milestone M2 of `docs/runbooks/field-web-demo.md`. With the `full` Compose stack running (Keycloak with the `field-web` client):

```bash
npm run field-demo-setup                   # repository root (same as -w @sar/demo): clocks, Keycloak clients, accounts, incident
npm run field-demo-reset                   # closes the demo incident; the next setup opens a new one
npm run measure:sos-latency -w @sar/demo   # NFR-102, SOS to C2, 20 runs
```

Both read `deploy/compose/.env` (the nearest one above the working directory, or the file in `SAR_COMPOSE_ENV_FILE`) without evaluating it as shell; variables already set win, and empty values are ignored. This also applies to every script that imports `client.mjs` or `auth.mjs`. With `EDGE_PUBLIC_ORIGIN` set (Tailscale Serve), the edge URL defaults to it, so the token issuer and the API origin match; `SAR_EDGE_URL` overrides it.

`field-demo-setup` is safe to repeat (S9-08: a second run reports "unchanged" and reuses everything). In order: (1) the clock check (`src/clock-check.mjs`, OQ-158): it reads the `Date` header of the edge gateway (the stack) and of `SAR_TIME_REFERENCE_URL` (default `https://www.google.com/generate_204`; `none` turns it off; unreachable only gives a note) and stops with the sync commands when this PC or the stack is more than 30 s off real time (sprint-09 D4); only a 2xx answer counts (a captive portal or proxy answer is not a clock); `SAR_SKIP_CLOCK_CHECK=1` or `true` skips it. (2) The Keycloak clients (`src/keycloak-clients.mjs`, OQ-154): through the Keycloak admin API (`SAR_KEYCLOAK_URL`, default `http://localhost:8081`) it adds `FIELD_PUBLIC_ORIGIN` to the `field-web` client (and creates the client when the realm predates it) and `C2_PUBLIC_ORIGIN` and `EDGE_PUBLIC_ORIGIN` to `c2-web`; it only adds, never removes, so it replaces the kcadm scripts of `deploy/keycloak/scripts` on Windows without `MSYS_NO_PATHCONV`. (3) Accounts and data (OQ-151, OQ-153): it creates or updates the Keycloak user `field-demo` with the Trained qualification only, the Incident Commander `field-demo-commander` the script works as (password replaced on every run, never stored), the Incident Commander `field-demo-c2` for the person at the C2 (OQ-172; `SAR_FIELD_DEMO_C2_USERNAME` changes the username; password generated once into `field-demo-c2-password.txt` next to the field password; `SAR_FIELD_DEMO_C2_PASSWORD` or `SAR_FIELD_DEMO_C2_PASSWORD_FILE` override it), and an open Exercise incident "Sprint 8 live field demo" with an 800 m circle search area and one area-scan task in the queue; it reuses that incident while it is open. It prints the incident, its C2 URL, the username, and where the password is, never the password: generated once into `%LOCALAPPDATA%\SAR\field-demo-password.txt` (`~/.config/SAR/field-demo-password.txt` elsewhere); `SAR_FIELD_DEMO_PASSWORD` or `SAR_FIELD_DEMO_PASSWORD_FILE` override it.

`field-demo-reset` resolves any open SOS and closes every open Exercise incident named "Sprint 8 live field demo" (end of search, then close; with an override when someone is still checked in, FR-213). It keeps the accounts, their passwords, and the Keycloak client origins. With nothing open it prints "Nothing to reset" and exits 0, so it is safe to repeat too.

`measure:sos-latency` leaves the demo incident and the demo user alone. It opens its own Exercise incident, joins it with a Trained probe user (`field-demo-nfr102`, `SAR_SOS_PROBE_USERNAME`; password replaced on every run), and subscribes to `/hubs/c2` over WebSockets with `subscribeIncident`, as the C2 web app does, with the commander's token. Each sample posts an SOS (`POST /v1/telemetry/priority-events`) with the probe's token through the edge and stops when the subscriber holds the alert with that `sourceEventId`: from the live `alert.upserted.v1`, or, after a sequence gap or `stream.resync-required.v1`, from the operations snapshot that it reloads like the C2 does. It then resolves the SOS (an open SOS absorbs the next one). At the end, also after a failure, it resolves any open SOS, checks the probe out, and ends and closes the incident. It prints a JSON summary on stdout (UTC time, edge, method, p50, p95, max, the delivery path of every sample) and progress on stderr. Settings: `SOS_LATENCY_SAMPLES` (20), `SOS_LATENCY_TIMEOUT_MS` (15000 per sample), `SOS_LATENCY_DEBUG=1` (every hub message). The edge allows 30 sign-ins per minute; each run signs in a few times; wait a minute between a failed run and the next. Not measured: the press-and-hold on the phone and the C2 rendering (OQ-150).
