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

## Live field demo preparation (S8-13)

`node tools/demo/src/field-demo.mjs` (or `npm run field-demo -w @sar/demo`) prepares the live part of the Sprint 8 demo (docs/backlog/sprint-08.md section 5, steps 14 to 18: the field web app on the phone against the real backend) on the running stack (`docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait`). It only prepares; the steps themselves are done by hand on the phone and in the C2 ([docs/runbooks/field-web-demo.md](../../docs/runbooks/field-web-demo.md), S8-07). It does not use the join endpoint (`POST /v1/incidents/{id}/participations`, ICD-004 section 1.21): the phone joins.

```bash
node --env-file=deploy/compose/.env tools/demo/src/field-demo.mjs --lat 31.935 --lon 34.945 --radius 800   # where you will walk
node tools/demo/src/field-demo.mjs --dry-run           # print the HTTP calls of a first run; nothing is sent
node tools/demo/src/field-demo.mjs --reset             # undo (see below); --reset --dry-run prints its calls
```

What it creates, only through public APIs and the development Keycloak admin API (as the Sprint 4 to 6 demos do in `auth.mjs`; no database access):

| Item                    | How                                                                                                                                                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `field-demo-controller` | Keycloak account (display name, phone), provisioned by its first `/v1/me`, role Exercise Controller given by the seeded administrator (`PUT /v1/users/{id}/roles`, ICD-005). The Product Owner signs in with it in the C2 for SOS and the broadcast (steps 16, 17) |
| `field-demo`            | Keycloak account for the phone, provisioned the same way, qualification `trained` (`PUT /v1/users/{id}/qualifications`, ADR-0013), the same call as the C2 administration screen of step 14                                                                        |
| The incident            | `POST /v1/incidents` in mode `exercise` by the controller (name "Exercise – Ben Shemen forest" by default), then a circular search area (`PUT /v1/incidents/{id}/search-area`). An open incident that is not demobilizing accepts joins (ICD-004 section 1.21)     |

At the end it prints what to type and open next: the incident name, the C2 link, and both logins. Both accounts share one password: `SAR_FIELD_DEMO_PASSWORD` if set (at least 8 characters), otherwise a generated one that is easy to type on a phone (`sar-xxxx-xxxx`), kept for later runs.

- **Re-runs reuse.** The ids and the password are saved in `tools/demo/.field-demo.json` (git-ignored). A second run creates nothing: it sets the same password on the existing accounts, skips a role or qualification that is already there (a user that is already Trained or TL-qualified is not changed), and reuses the incident while it accepts joins (a different `--radius` updates its search area; a different center is only reported, the center cannot change: run `--reset` first). A closed or demobilizing incident is replaced by a new one. A state saved for another `SAR_EDGE_URL` is not reused.
- **`--reset`** closes the incident this command opened (outcome `exercise`; with an override and a reason when participants are still active, FR-213) and removes the role and the qualification that this command granted, nothing else. The two accounts stay, because identity has no user deletion (OQ-134); the next run reuses them.
- **Why not the simulator client of the Sprint 7 demo.** The Sprint 7 demo (`demo.mjs scenario scenarios/sprint-07.json`) opens its incident with the `simulator` client (client credentials). That client cannot read an incident, set the search area, or close it, and it is not a person who can sign in to the C2, so this command uses an Exercise Controller user instead (OQ-134). The two commands are independent: `demo.mjs` keeps its incident in `.last-run.json`, this one in `.field-demo.json`. Before the demo, check the phone user out of any other incident; a join is refused while it has an active participation (the command warns).

`SAR_EDGE_URL`, `SAR_C2_URL`, `SAR_KEYCLOAK_URL`, `KEYCLOAK_ADMIN`, `KEYCLOAK_ADMIN_PASSWORD`, `SAR_ADMIN_USERNAME`, and `SAR_ADMIN_PASSWORD` are those of the earlier demos (development defaults, the same names as `deploy/compose/.env.example`). `SAR_FIELD_URL`, if set, is printed as the address of the field app. The unit tests (`npm test -w @sar/demo`) run the flow against an in-memory fake of the APIs (`src/field-demo-fake.mjs`, also used by `--dry-run`); a live run against Compose is manual.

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
