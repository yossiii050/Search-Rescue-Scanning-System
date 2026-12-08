# Field web app demo runbook (Sprint 8, iPhone over Tailscale)

The interim web field client (`apps/field-web`, ADR-0026) on the Product Owner's iPhone, served from the development PC through **Tailscale Serve (tailnet only; never `tailscale funnel`)**. The demo steps are [sprint-08 §5](../backlog/sprint-08.md#5-demo-script): steps 1 to 13 on the loopback (milestone M1), 14 to 18 live (M2).

## Once per PC

1. Tailscale runs on the PC and the iPhone, signed in to the same tailnet. `tailscale status` lists both.
2. `deploy/compose/.env`, from `.env.example` (`<host>` = this PC's tailnet name, for example `yossi.tail037128.ts.net`):
   `FIELD_PUBLIC_ORIGIN=https://<host>:8446`, `EDGE_PUBLIC_ORIGIN=https://<host>:8443`, `C2_PUBLIC_ORIGIN=https://<host>`, `EDGE_TRUST_FORWARDED_HEADERS=true`. Set your own `KEYCLOAK_ADMIN_PASSWORD`.
3. Serve the ports (they stay until `tailscale serve reset`): `tailscale serve --bg --https=8446 http://127.0.0.1:5174`, `tailscale serve --bg --https=8443 http://127.0.0.1:5000`, `tailscale serve --bg --https=443 http://127.0.0.1:5173` (C2). `tailscale serve status` must say "(tailnet only)" for each.

## Each demo

1. Stack: `docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait` (Keycloak, `identity`, and for M2 `operations`, the edge and realtime gateways). The first time after changing the origins (an existing `keycloak-db` volume does not re-import the realm), with the stack running: `deploy/keycloak/scripts/add-field-web-client.sh` and `deploy/keycloak/scripts/add-c2-origin.sh`. Check the issuer: `curl -s https://<host>:8443/auth/realms/sar/.well-known/openid-configuration` prints `"issuer":"https://<host>:8443/auth/realms/sar"`.
2. Field app (Git Bash, repository root): `scripts/field-serve.sh` for M1, `scripts/field-serve.sh --live` for M2. The script prints the `tailscale serve` commands and the iPhone URL `https://<host>:8446/`. It runs the dev server with the developer panel at `/__dev`: the loopback runs inside the phone's page, so open `/__dev` on the iPhone itself (Safari, same tab) to fire the manual fixture events of ?5 steps 11 and 13 and to see the incident store of step 12. `--preview` serves the production bundle instead (service worker, offline start after the first load; no developer panel). `--replay` uses the fixture track instead of GNSS for a desk demo.
3. iPhone: open the URL in Safari, Share, **Add to Home Screen**, open the app from the icon (the lifebuoy, "קו חיים"). Register or sign in on the Keycloak page; the app greets you by name from `/v1/me`.
4. Run the steps of §5. Differences from the §5 text: there is no EXERCISE strip (OQ-095); for M2 the user needs the Trained qualification (C2 administration) and the C2 at `https://<host>/` in a desktop browser.

## M2 live demo (steps 14 to 18)

Needs "Once per PC" (the three `tailscale serve` ports) and the sprint checkout.

1. Stack: `deploy/compose/.env` has `FIELD_PUBLIC_ORIGIN=https://<host>:8446` and the edge and C2 origins of "Once per PC". In `deploy/compose`: `docker compose -p sar --profile full up -d --build --wait`; every container is healthy (`docker compose -p sar ps`).
2. Keycloak on an existing `keycloak-db` volume (the realm is not imported again): Git Bash, repository root, `MSYS_NO_PATHCONV=1 deploy/keycloak/scripts/add-field-web-client.sh`, and `MSYS_NO_PATHCONV=1 deploy/keycloak/scripts/add-c2-origin.sh` when the C2 origin changed. `MSYS_NO_PATHCONV=1` keeps Git Bash from rewriting the `/opt/keycloak/...` path that the script passes to `docker compose exec`. Check the issuer as in "Each demo" step 1.
3. Demo data: `npm run field-demo-setup -w @sar/demo` (repository root; set `SAR_COMPOSE_ENV_FILE` to the Compose `.env` when it is not in this checkout). Safe to repeat: it creates or updates the Keycloak user `field-demo` ("Sprint 8 field demo", the Trained qualification only), the open Exercise incident "Sprint 8 live field demo" (800 m circle search area, one area-scan task in the queue, unassigned: OQ-151), and the Incident Commander account `field-demo-commander` that the script itself uses (its password is replaced on every run and never stored). It prints the incident, its C2 URL, the username, and where the password is: generated once into `%LOCALAPPDATA%\SAR\field-demo-password.txt` (outside the repository; `SAR_FIELD_DEMO_PASSWORD` or `SAR_FIELD_DEMO_PASSWORD_FILE` override it). The password itself is never printed. Sign in to the C2 with your own administrator or Incident Commander account. The script signs in as the seeded administrator (`SAR_ADMIN_USERNAME`, `SAR_ADMIN_PASSWORD`); it sets that password only while the first login is still pending, so after you chose your own password set `SAR_ADMIN_PASSWORD` for the script.
4. Field app: `scripts/field-serve.sh --live` (Git Bash, repository root): the backend through the edge gateway, Keycloak sign-in, the phone's GNSS. If port 8446 is not served yet: `tailscale serve --bg --https=8446 http://127.0.0.1:5174` (tailnet only; never `tailscale funnel`). `tailscale serve status` lists 443, 8443 and 8446, each "(tailnet only)".
5. iPhone: open `https://<host>:8446/` (or the Home Screen icon) and sign in as `field-demo`. C2: in a desktop browser on the tailnet, open the incident URL that step 3 printed.
6. The steps of §5:
   - 14: the incident list comes from the backend; join "Sprint 8 live field demo". The C2 participant list shows "Sprint 8 field demo", not marked simulated.
   - 15: Start scan and walk outdoors: the C2 map shows the marker, the track, and the coverage.
   - 16: hold SOS: within 5 s the C2 shows the red takeover with sound (NFR-102 below). Acknowledge it, then resolve it in the C2: the phone's SOS strip clears.
   - 17: in the C2, send a critical broadcast to all, "test message": the phone shows it full screen; after Acknowledge the C2 recipient list shows it acknowledged.
   - 18: check out on the phone: the C2 shows the participant checked out; the phone shows the confirmed summary.
7. Next demo: step 3 reuses the incident while it is open. Close it in the C2 first to start from an empty one.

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

- Keycloak "Invalid parameter: redirect_uri": `FIELD_PUBLIC_ORIGIN` is not in the `field-web` client; run `add-field-web-client.sh`.
- Signed in, then `401` or "session expired" at once: the token issuer does not match; check step 1 of "Each demo" and `EDGE_TRUST_FORWARDED_HEADERS=true`.
- Blank page or "Blocked request" from Vite: the host is not `*.ts.net`; set `FIELD_ALLOWED_HOSTS`.
- A container `unhealthy` with "database unreachable": `postgres`, `nats` or `keycloak` stopped; `docker compose ... up -d --wait` again.
- A new build is not shown on the iPhone: close the app from the app switcher and open it again (the service worker updates on the next start).
