# Field web app demo runbook (Sprint 8, iPhone over Tailscale)

The interim web field client (`apps/field-web`, ADR-0026) on the Product Owner's iPhone, served from the development PC through **Tailscale Serve (tailnet only; never `tailscale funnel`)**. The demo steps are [sprint-08 §5](../backlog/sprint-08.md#5-demo-script): steps 1 to 13 on the loopback (milestone M1), 14 to 18 live (M2).

## Before anything else: sync the PC clock

Do this first, before every demo (M1 and M2), and again after the PC slept.

**Why** (OQ-157, OQ-158, sprint-09 D4): the iPhone takes its time from the network, the stack takes it from this PC (the Docker VM). Telemetry rejects every position report more than 60 s ahead of the server (`report.future-time`, ICD-001 §5) without telling the phone, so a PC clock that is 94 s behind real time (the Sprint 8 live test) shows the alerts in the C2 but no searcher, no position, no track. The field app warns above 30 s (S9-07), and `npm run field-demo-setup` stops above 30 s, but neither can fix the clock.

| System | Sync | Check |
| --- | --- | --- |
| Windows (PowerShell **as administrator**) | `w32tm /resync /force`; if it answers "The service has not been started": `net start w32time`, then again | `w32tm /stripchart /computer:time.windows.com /samples:3 /dataonly`: each offset within ±1 s (`+00.0xxxs`); or open https://time.is ("Your clock is exact") |
| macOS | `sudo sntp -sS time.apple.com` | `sntp time.apple.com` (offset within ±1 s), or https://time.is |
| Linux | `sudo timedatectl set-ntp true`, then `sudo chronyc makestep` (with chrony) | `timedatectl` says "System clock synchronized: yes"; `chronyc tracking` |
| Docker Desktop (Windows, after sleep) | `wsl --shutdown`, start Docker Desktop again, then the stack | `npm run field-demo-setup` prints "The stack is … real time" |

`npm run field-demo-setup` checks it for you: it compares this PC and the stack (the edge gateway's `Date` header) with a true-time reference (OQ-173) and prints, for example, `Clock: This PC is 0.3 s ahead of real time.` and `Clock: The stack is 0.4 s ahead of real time.`

The setup contacts the true-time reference on the internet, `https://www.google.com/generate_204` by default (one request, it reads only the `Date` header of a 2xx answer; `SAR_TIME_REFERENCE_URL` changes it). To turn the internet check off, set `SAR_TIME_REFERENCE_URL=none` (only the stack is then compared with this PC); `SAR_SKIP_CLOCK_CHECK=1` (or `true`) skips the whole clock check.

## Once per PC

1. Tailscale runs on the PC and the iPhone, signed in to the same tailnet. `tailscale status` lists both.
2. `deploy/compose/.env`, from `.env.example` (`<host>` = this PC's tailnet name, for example `yossi.tail037128.ts.net`):
   `FIELD_PUBLIC_ORIGIN=https://<host>:8446`, `EDGE_PUBLIC_ORIGIN=https://<host>:8443`, `C2_PUBLIC_ORIGIN=https://<host>`, `EDGE_TRUST_FORWARDED_HEADERS=true`. Set your own `KEYCLOAK_ADMIN_PASSWORD`, and `SAR_ADMIN_PASSWORD` (the password the demo tools give the seeded administrator `sar-admin` at its first login on a new stack, and then sign in with; default `Admin-Final-Pass-1`). If you already chose another password for `sar-admin` in the browser, put that one here.
   One `.env` per PC: the tools read the `deploy/compose/.env` of the checkout you run them from; for a `.env` in another checkout set `SAR_COMPOSE_ENV_FILE` to its path.
3. Serve the ports (they stay until `tailscale serve reset`): `tailscale serve --bg --https=8446 http://127.0.0.1:5174`, `tailscale serve --bg --https=8443 http://127.0.0.1:5000`, `tailscale serve --bg --https=443 http://127.0.0.1:5173` (C2). `tailscale serve status` must say "(tailnet only)" for each.

## Each demo

1. Stack: `docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait` (Keycloak, `identity`, and for M2 `operations`, the edge and realtime gateways). The first time after changing the origins (an existing `keycloak-db` volume does not re-import the realm), with the stack running: `npm run field-demo-setup` (M2 step 3; it adds the origins through the Keycloak admin API), or the kcadm scripts `deploy/keycloak/scripts/add-field-web-client.sh` and `add-c2-origin.sh` (Git Bash: `MSYS_NO_PATHCONV=1`). Check the issuer: `curl -s https://<host>:8443/auth/realms/sar/.well-known/openid-configuration` prints `"issuer":"https://<host>:8443/auth/realms/sar"`.
2. Field app (Git Bash, repository root): `scripts/field-serve.sh` for M1, `scripts/field-serve.sh --live` for M2. The script prints the `tailscale serve` commands and the iPhone URL `https://<host>:8446/`. It runs the dev server with the developer panel at `/__dev`: the loopback runs inside the phone's page, so open `/__dev` on the iPhone itself (Safari, same tab) to fire the manual fixture events of ?5 steps 11 and 13 and to see the incident store of step 12. `--preview` serves the production bundle instead (service worker, offline start after the first load; no developer panel). `--replay` uses the fixture track instead of GNSS for a desk demo.
3. iPhone: open the URL in Safari, Share, **Add to Home Screen**, open the app from the icon (the lifebuoy, "קו חיים"). Register or sign in on the Keycloak page; the app greets you by name from `/v1/me`.
4. Run the steps of §5. Differences from the §5 text: there is no EXERCISE strip (OQ-095); for M2 the user needs the Trained qualification (C2 administration) and the C2 at `https://<host>/` in a desktop browser.

## M2 live demo (steps 14 to 18)

Needs "Before anything else", "Once per PC" (the three `tailscale serve` ports) and the sprint checkout. All commands from the repository root; PowerShell or Git Bash unless a step says otherwise. Every command here is safe to run twice (S9-08: the second run changes nothing).

1. Clock: "Before anything else" above.
2. Stack: `docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait` (first build about 10 to 20 minutes). The project name is `sar` (from `compose.yaml`; `COMPOSE_PROJECT_NAME` in `deploy/compose/.env` overrides it, as for any `docker compose -f deploy/compose/compose.yaml` command). Every container healthy: `docker compose -f deploy/compose/compose.yaml --profile full ps`. Check the issuer: `curl -s https://<host>:8443/auth/realms/sar/.well-known/openid-configuration` prints `"issuer":"https://<host>:8443/auth/realms/sar"`.
3. Setup: `npm run field-demo-setup` (or `npm run field-demo-setup -w @sar/demo`). In this order, each step reused when already done:
   - the clock check (above; stops with the sync commands when a clock is more than 30 s off);
   - the Keycloak clients (OQ-154): adds `FIELD_PUBLIC_ORIGIN` to the `field-web` client (creates it when an old `keycloak-db` volume predates it) and `C2_PUBLIC_ORIGIN`, `EDGE_PUBLIC_ORIGIN` to `c2-web`, through the Keycloak admin API. The kcadm scripts of `deploy/keycloak/scripts` are no longer needed (they still work: Git Bash with `MSYS_NO_PATHCONV=1`);
   - the accounts (OQ-153): the phone user `field-demo` ("Sprint 8 field demo", Trained only), the C2 user `field-demo-c2` (Incident Commander, OQ-172), and the script's own Incident Commander `field-demo-commander` (random password on every run, never stored). The passwords of `field-demo` and `field-demo-c2` are generated once into `%LOCALAPPDATA%\SAR\field-demo-password.txt` and `field-demo-c2-password.txt` (`~/.config/SAR/` on macOS and Linux; outside the repository) and never printed: `Get-Content $env:LOCALAPPDATA\SAR\field-demo-password.txt` shows one;
   - the open Exercise incident "Sprint 8 live field demo" (800 m circle search area, one unassigned area-scan task in the queue: OQ-151).

   It ends with `Ready for the Sprint 8 live field demo.`, the incident id, its C2 URL, both usernames and where their passwords are. It signs in as `sar-admin` with `SAR_ADMIN_PASSWORD` and sets that password only while the first login is still pending: if it stops with "Seeded SAR administrator login answered 401", put the current `sar-admin` password in `SAR_ADMIN_PASSWORD`. If it stops with "The stack clock could not be read", the stack is not running or not healthy (step 2).
4. Field app: `scripts/field-serve.sh --live` (Git Bash): the backend through the edge gateway, Keycloak sign-in, the phone's GNSS. If port 8446 is not served yet: `tailscale serve --bg --https=8446 http://127.0.0.1:5174` (tailnet only; never `tailscale funnel`). `tailscale serve status` lists 443, 8443 and 8446, each "(tailnet only)".
5. iPhone: open `https://<host>:8446/` (or the Home Screen icon) and sign in as `field-demo`. C2: in a desktop browser on the tailnet, open the incident URL that step 3 printed and sign in as `field-demo-c2` (or your own Incident Commander account).
6. The steps of §5:
   - 14: the incident list comes from the backend; join "Sprint 8 live field demo". The C2 participant list shows "Sprint 8 field demo", not marked simulated.
   - 15: Start scan and walk outdoors: the C2 map shows the marker, the track, and the coverage.
   - 16: hold SOS: within 5 s the C2 shows the red takeover with sound (NFR-102 below). Acknowledge it, then resolve it in the C2: the phone's SOS strip clears.
   - 17: in the C2, send a critical broadcast to all, "test message": the phone shows it full screen; after Acknowledge the C2 recipient list shows it acknowledged.
   - 18: check out on the phone: the C2 shows the participant checked out; the phone shows the confirmed summary.
7. Next demo: `npm run field-demo-reset` resolves any open SOS and closes the demo incident (with an override when someone is still checked in, FR-213); then `npm run field-demo-setup` opens a new, empty one. Without the reset, step 3 reuses the open incident with its history. The reset keeps the accounts, their passwords, and the Keycloak origins; with nothing to close it prints "Nothing to reset" and exits 0.

### NFR-102 (SOS to C2)

`npm run measure:sos-latency -w @sar/demo` (same environment as step 3; `SOS_LATENCY_SAMPLES`, default 20; `SOS_LATENCY_DEBUG=1` logs every hub message). It does not touch the demo incident or the demo user: each run opens its own Exercise incident "S8-13 NFR-102 measurement <time>" and uses its own Trained probe user `field-demo-nfr102` (password replaced on every run, never stored); it resolves every SOS, checks the probe out, and closes the incident.

- Path: the probe's bearer token → the edge gateway at `https://<host>:8443` (Tailscale Serve, as the phone) → `POST /v1/telemetry/priority-events` (`type: sos`) → `telemetry` → `operations` (alert) → `realtime-gateway` → `/hubs/c2` over WebSockets, subscribed with `subscribeIncident` like the C2 web app, with an Incident Commander token.
- Start: just before the HTTP request. End: the subscriber holds the alert (matched by `sourceEventId`), from the live `alert.upserted.v1`, or, as the C2 does after a sequence gap or `stream.resync-required.v1`, from the operations snapshot it reloads. Each SOS is resolved before the next (an open SOS would absorb the next one).
- Not measured: the press-and-hold on the phone, the phone's radio and tailnet hop, and the C2 rendering. Step 16 checks those by eye (OQ-150).

| Measured (UTC) | Environment | Runs | p50 | p95 | max | Delivered |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-08 00:29 | Product Owner's Windows PC, Compose project `sar` (`full` profile, built from the sprint-08 code); the script on the same PC, through Tailscale Serve | 20 | 245 ms | 507 ms | 538 ms | 3 live, 17 snapshot after resync |

p50 and p95 are nearest rank (sorted samples 10 and 19 of 20): far inside the 5 s of §5 step 16.

Finding (OQ-152): most alerts reached the subscriber through a resync, not as the live message. Operations publishes each module's outbox with its own relay (`alerts`, `event-log`, ...), but the per-incident `operations` sequence is shared, so the log entry of an SOS (sequence n+1) can reach NATS before its alert (n). The realtime-gateway then logs "Gap on stream operations", sends `stream.resync-required.v1`, and drops the late alert as a redelivery. The C2 still shows the alert once it has reloaded the snapshot (the takeover reads the incident state), so step 16 works, but a critical alert usually costs every C2 a snapshot reload.

### Live E2E (steps 14 to 18)

`npm run e2e:sprint8-field -w @sar/e2e` (repository root, PowerShell; `$env:SAR_COMPOSE_ENV_FILE` set as in step 3; about one minute). It runs `tests/e2e/src/sprint8-field-live.spec.mjs` against the running stack with two browsers: the field app in WebKit with the iPhone profile (393x852) and the C2 web in Chromium. It starts its own field dev server in live mode on `http://127.0.0.1:5174` (port 5174 must be free; stop `field-serve.sh` first) with the fixture replay track instead of GNSS, and stops it at the end. Like the NFR-102 script it leaves the demo incident alone: it opens its own Exercise incident "S8-13 live E2E <time>" with its own Trained user `e2e-s8-field` and Incident Commander `e2e-s8-commander` (passwords replaced on every run, never stored), and in `after` it resolves the SOS, checks the participant out, and closes the incident, also when a step fails. Options and details: `tests/e2e/README.md`.

Gaps found by the spec, both also seen in the manual demo and both fixed:

- Step 15 (OQ-155, fixed 2026-12-08): the live downlink used to carry no collection `config`, so the phone stayed "Not tracking" and sent no positions, and the C2 showed no marker, track, or coverage. Telemetry now sends the full `config` with every downlink; rebuild the `telemetry` image from this branch (`docker compose -p sar --profile full up -d --build --no-deps telemetry`).
- Steps 16 and 17 (OQ-156, fixed 2026-12-08): the C2 web used to drop the live `alert.upserted.v1` and `broadcast.upserted.v1`, so an acknowledged takeover could stay open and a broadcast recipient stay "Pending" until a page reload. Rebuild the `c2-web` image from this branch (`docker compose -p sar --profile full up -d --build --no-deps c2-web`). The spec still reloads the C2 page after 10 s if a result is missing, so the later steps run, and its last test then fails (`E2E_C2_STRICT_LIVE=1` fails at once).

## When something fails

- Keycloak "Invalid parameter: redirect_uri": `FIELD_PUBLIC_ORIGIN` (or `C2_PUBLIC_ORIGIN`) is not in the client; run `npm run field-demo-setup` again after fixing `deploy/compose/.env`.
- The C2 shows the alerts but no searcher, no position, no track: a clock is off (`report.future-time`); "Before anything else", then reload both apps.
- `field-demo-setup` stops with "Clock check failed": sync as the message says and run it again. Behind a firewall that blocks the reference: `SAR_TIME_REFERENCE_URL=none` (only the stack against this PC is checked; check https://time.is by eye).
- Signed in, then `401` or "session expired" at once: the token issuer does not match; check step 1 of "Each demo" and `EDGE_TRUST_FORWARDED_HEADERS=true`.
- Blank page or "Blocked request" from Vite: the host is not `*.ts.net`; set `FIELD_ALLOWED_HOSTS`.
- A container `unhealthy` with "database unreachable": `postgres`, `nats` or `keycloak` stopped; `docker compose ... up -d --wait` again.
- A new build is not shown on the iPhone: close the app from the app switcher and open it again (the service worker updates on the next start).
- `field-demo-setup` or `field-demo-reset` prints "The edge sign-in limit (30 per minute) was reached": it waits up to 75 s by itself; if it then stops, wait a minute and run it again.
- `docker compose ... up --wait` on a new machine stops with `service "db-init" didn't complete successfully: exit 2` and `connection refused` in `docker logs <project>-db-init-1`: an older `compose.yaml` checked PostgreSQL over the Unix socket, which is ready before the first-start restart. Fixed in S9-08 (the health checks use TCP); with an older checkout, run the same `up` command again.

## Appendix: S9-08 verification (2026-12-09, clean stack)

What was run, on the Product Owner's Windows PC, from the S9-08 branch, on a **new** Compose project with new volumes (a clean machine as far as Docker, Keycloak, and the demo accounts go). To leave the running `sar` stack and its images alone, the test used `COMPOSE_PROJECT_NAME=sar-s908b`, other host ports (edge 25000, C2 25173, Keycloak 28081, ...) in `deploy/compose/.env`, a Compose override that only renamed the built images, and password files in a temporary folder (`SAR_FIELD_DEMO_PASSWORD_FILE`, `SAR_FIELD_DEMO_C2_PASSWORD_FILE`). A demo uses the defaults of this runbook instead.

1. `docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait`: the first try on new volumes failed at `db-init` (`connection refused`, see "When something fails"); after the health check fix every container was healthy on the first `up` of another new project (`compose=0`, 5 min with cached images).
2. Setup twice, reset twice, setup again (`npm run field-demo-<setup|reset>`, repository root). Every run exited 0. Trimmed output:

   ```text
   ===== npm run field-demo-setup (22:19:07Z)
   Clock: This PC is 7.6 s behind real time.
   Clock: The stack is 8.0 s behind real time.
   Keycloak clients: field-web: unchanged, c2-web: unchanged
   Ready for the Sprint 8 live field demo.
     Incident:  Sprint 8 live field demo (c4bf7fa3-2c80-47db-99d8-e703c76e31b2)
     Phone user: field-demo (Trained)
     Password:  generated once and saved to <temp>/field-demo-password.txt (value is not printed)
     C2 user:   field-demo-c2 (Incident Commander), password: generated once and saved to <temp>/field-demo-c2-password.txt
     Join:      the Exercise incident is accepting field joins
     Task:      Sprint 8 field demo search area is available in the task queue
   ===== npm run field-demo-setup (22:19:22Z)
   Keycloak clients: field-web: unchanged, c2-web: unchanged
     Incident:  Sprint 8 live field demo (c4bf7fa3-2c80-47db-99d8-e703c76e31b2)   <- same incident
     Password:  local password file <temp>/field-demo-password.txt (value is not printed)
   ===== npm run field-demo-reset (22:19:26Z)
   Field demo reset:
     Sprint 8 live field demo (c4bf7fa3-2c80-47db-99d8-e703c76e31b2): closed
   ===== npm run field-demo-reset (22:19:32Z)
   Nothing to reset: no open "Sprint 8 live field demo" incident.
   ===== npm run field-demo-setup (22:19:33Z)
     Incident:  Sprint 8 live field demo (61c793f5-8e5f-4c79-9591-30c616daec27)   <- a new incident
   ```

3. An origin change on the existing realm (what an older `keycloak-db` volume needs), run twice: `FIELD_PUBLIC_ORIGIN=https://demo-pc.example.ts.net:8446 C2_PUBLIC_ORIGIN=https://demo-pc.example.ts.net npm run field-demo-setup` printed `field-web: updated, c2-web: updated`, then `field-web: unchanged, c2-web: unchanged`.
4. Steps 14 to 18 without a phone: after `field-demo-reset` and `field-demo-setup`, a script signed in as `field-demo` and made the phone's calls (field incident list, join, start scan, pull downlink, a location batch, SOS, downlink acknowledgement of the broadcast, check-out priority event) while the C2's calls were made as an Incident Commander (operations and telemetry snapshots, acknowledge and resolve the SOS, send the broadcast, read its recipients). All 19 checks passed:

   ```text
   PASS 14 field incident list has the demo incident, accepting joins
   PASS 14 join answered 201
   PASS 14 C2 participant list shows Sprint 8 field demo — simulated=false
   PASS 15 start scan answered 200
   PASS 15 downlink says scanning and carries the collection config (OQ-155) — {"collection":{"mode":"scanning"},"config":{"samplingIntervalSec":2,"uploadIntervalSec":5,...}}
   PASS 15 batch accepted, nothing rejected — 200 []
   PASS 15 C2 telemetry snapshot has the position
   PASS 16 SOS answered 202
   PASS 16 C2 holds the SOS alert within 5 s
   PASS 16 C2 acknowledge answered 200
   PASS 16 C2 resolve answered 200
   PASS 16 phone downlink has priority-event-resolved (SOS strip clears)
   PASS 17 broadcast answered 201
   PASS 17 phone downlink has the critical broadcast
   PASS 17 phone ack answered 2xx — 204
   PASS 17 C2 recipient list shows acknowledged
   PASS 18 check-out answered 202
   PASS 18 C2 shows the participant checked out
   PASS 18 phone downlink has check-out-confirmed (summary)
   ```

5. The C2 sign-in of step 5 in a browser (WebKit, headless): `field-demo-c2` with its stored password reached the incident URL that setup printed, with the live feed connected and the Exercise strip.

Verified: M2 steps 1 to 3 and 7 of this section as written; steps 14 to 18 at the API level; the C2 sign-in of step 5. **Needs the phone** (not verified here): Tailscale Serve and the `*.ts.net` origins (steps 4 and 5, "Once per PC"), the sign-in on the iPhone, GNSS while walking and the marker, track and coverage drawn on the C2 map (15), the press-and-hold SOS and the red takeover with sound (16), the full-screen broadcast on the phone (17), and the summary screen (18). The browser E2E of "Live E2E" was not run: its port 5174 was taken by another field-web server on the PC. One timing note from step 4: location reports stamped before the scan started were rejected (`report.outside-collection-window`), as expected; reports taken after the downlink said `scanning` were all accepted.
