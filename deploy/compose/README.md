# Docker Compose

Local environment (ADR-0012 §5). Needs **Docker Compose v2.30 or later** (`--wait` with the one-shot `db-init` service; v5 was used). Three profiles:

| Profile    | Starts                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `infra`    | PostgreSQL (PostGIS), NATS (JetStream), Aspire Dashboard, Keycloak (realm `sar`) and its database                                     |
| `services` | `infra` plus `operations`, `telemetry`, `coverage`, `identity`, `realtime-gateway`, `simulator`, `edge-gateway` (S2-20, S3-16, S4-16) |
| `full`     | `services` plus the C2 web app (`c2-web`, nginx serving the production build)                                                         |

```bash
docker compose -f deploy/compose/compose.yaml --profile infra up -d             # infrastructure only
docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait   # everything (first build takes minutes)
```

### Windows notes

- **Docker Desktop with WSL2:** Make sure Docker Desktop is running ("Engine running") with the WSL 2 backend enabled.
- **`DOCKER_HOST` must be empty:** A set `DOCKER_HOST` environment variable prevents `docker compose` from reaching the Docker Desktop engine (`echo $env:DOCKER_HOST` in PowerShell / `echo "$DOCKER_HOST"` in Git Bash must be empty).
- **Compose v2.30+:** Check `docker compose version` (`v2.30` or later, or `v5.x` in current Docker Desktop releases).

| Service                  | Host port (all bind to 127.0.0.1) | Purpose                                                                                                                                                                                                                                              |
| ------------------------ | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| postgres (PostGIS)       | 5432                              | Databases: `sar` (default), `operations`, `telemetry`, `coverage`, `identity`, `subject_vault` (one per service, ADR-0006). `operations`, `identity`, and `subject_vault` have an owner role (migrations) and a runtime role (the service), ADR-0023 |
| nats (JetStream enabled) | 4222, 8222 (monitoring)           | Event bus (ADR-0003)                                                                                                                                                                                                                                 |
| aspire-dashboard         | 18888 (UI), 4317 (OTLP gRPC)      | Logs, traces, metrics (ADR-0012 §7); the services export to it                                                                                                                                                                                       |
| edge-gateway             | 5000                              | The one origin of the C2: REST, snapshots, simulator control API, `/hubs/c2`                                                                                                                                                                         |
| keycloak                 | 8081 (served under `/auth`)       | Login (ADR-0007); the admin API for the demo script. Reach it through the edge gateway at `/auth`                                                                                                                                                    |
| c2-web (`full` only)     | 5173                              | The C2 (live feed, OIDC login with the Keycloak realm)                                                                                                                                                                                               |

`operations`, `telemetry`, `coverage`, `realtime-gateway` and `simulator` publish no host port: reach them through the edge gateway. Startup order follows health: `db-init` (creates the databases, idempotent) and NATS, then the one-shot `operations-migrate`, `identity-migrate`, and `subject-vault-migrate` steps (they migrate as the owner role and grant the runtime role), then `operations`, `subject-vault`, `telemetry` and `coverage` (`telemetry` and `coverage` still migrate at startup), then `realtime-gateway` and `simulator`, then `edge-gateway`, then `c2-web`. The health checks call `/health/ready` with a bash TCP request, because the runtime images have no `curl`.

**Login and roles (Sprint 4).** `identity` seeds the first System Administrator from `SAR_ADMIN_USERNAME` (default `sar-admin`), `SAR_ADMIN_PHONE`, and `SAR_ADMIN_TEMP_PASSWORD` (default `Admin-Temp-Pass-1`); Keycloak forces a password change at the first login. The services validate the access tokens of the realm (`Sar__Authorization__Bearer__*`: the signing keys are fetched inside the network at `http://keycloak:8080`, the tokens carry the public issuer `http://localhost:${EDGE_PORT}/auth/realms/sar`), so **get tokens through the edge gateway origin**, not from port 8081. The development principals stay enabled for the simulator and the demo tools until S4-12 moves them to client credentials. The login demo (`tools/demo/src/login-demo.mjs`) and the PKCE smoke login need the `field-test` client of the realm, which exists only in the development realm file.

Changing `EDGE_PORT` or `C2_PORT` also needs the redirect URIs and web origins of the realm (`deploy/keycloak/realm-sar.json`); the realm takes the public origins from `C2_PUBLIC_ORIGIN` and `EDGE_PUBLIC_ORIGIN` (see below). Step 2 of the demo (the hosted login page and its language switch) is a browser step; `login-demo.mjs` covers steps 1 and 3 to 10.

**The field web app (S8-06).** `apps/field-web` is not a Compose service: run it with `npm run dev -w @sar/field-web` (port 5174) and `VITE_FIELD_AUTH=keycloak` to sign in with the `field-web` client of the realm (Authorization Code + PKCE; registration with `prompt=create`) and read `/v1/me` from the edge gateway. `FIELD_PUBLIC_ORIGIN` (default `http://localhost:5174`) is the origin the browser uses for it: it fills the `field-web` redirect URIs and web origins (`${FIELD_PUBLIC_ORIGIN}` in `realm-sar.json`) and is the second entry of the edge gateway `AllowedOrigins` (CORS). The app's authority is `<EDGE_PUBLIC_ORIGIN>/auth/realms/sar` (`VITE_FIELD_OIDC_AUTHORITY`) so that its tokens carry the issuer the services accept; see `apps/field-web/README.md`.

### Reaching the full profile from other devices (Tailscale Serve, development only)

`C2_PUBLIC_ORIGIN` (default `http://localhost:5173`) and `EDGE_PUBLIC_ORIGIN` (default `http://localhost:5000`) are the origins the browser uses. They drive the `c2-web` build arguments (`VITE_API_BASE_URL`, `VITE_HUB_URL`, `VITE_OIDC_AUTHORITY`), the token issuer `Sar__Authorization__Bearer__Issuer` (`<EDGE_PUBLIC_ORIGIN>/auth/realms/sar`), `TokenPublicOrigin` (simulator, realtime-gateway), the edge gateway `AllowedOrigins`, and the redirect URIs and web origins of the `c2-web` client (`${C2_PUBLIC_ORIGIN}`/`${EDGE_PUBLIC_ORIGIN}` placeholders in `realm-sar.json`). The port bindings stay on `127.0.0.1`: Tailscale Serve runs on the same host and proxies to them, so nothing else is exposed.

1. In `deploy/compose/.env`:

   ```bash
   C2_PUBLIC_ORIGIN=https://yossi.tail037128.ts.net
   EDGE_PUBLIC_ORIGIN=https://yossi.tail037128.ts.net:8443
   EDGE_TRUST_FORWARDED_HEADERS=true
   ```

2. Serve the two ports over HTTPS (tailnet only, not Funnel):

   ```bash
   tailscale serve --bg --https=443 http://127.0.0.1:5173
   tailscale serve --bg --https=8443 http://127.0.0.1:5000
   ```

3. Rebuild, because `VITE_*` values are fixed at build time: `docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait`.
4. **Existing `keycloak-db` volume:** the realm is imported only on a clean volume, so either `down --volumes` once, or run `deploy/keycloak/scripts/add-c2-origin.sh` and `deploy/keycloak/scripts/add-field-web-client.sh` (kcadm, development admin credentials from `.env`; the second creates the `field-web` client when the realm predates it), or add the two origins to the `c2-web` client's valid redirect URIs and web origins in the Keycloak admin console (realm `sar`).

**Forwarded headers.** `EDGE_TRUST_FORWARDED_HEADERS=true` makes the edge gateway use `X-Forwarded-Proto` and `X-Forwarded-Host` of the incoming request (Tailscale Serve sends them) instead of its own `http` and upstream host; YARP then forwards them to Keycloak (`KC_PROXY_HEADERS=xforwarded`, `KC_HOSTNAME_STRICT=false`), which builds `https://yossi.tail037128.ts.net:8443/auth/...` URLs and issues tokens with the matching issuer. Keep it `false` (the default) whenever clients can reach the gateway directly. Verify:

```bash
curl -s https://yossi.tail037128.ts.net:8443/auth/realms/sar/.well-known/openid-configuration | grep -o '"issuer":"[^"]*"'
```

It must print `"issuer":"https://yossi.tail037128.ts.net:8443/auth/realms/sar"`. If the port is missing or the scheme is `http`, check what `tailscale serve` forwards in `X-Forwarded-Host`/`X-Forwarded-Proto`. This path is covered by the edge-gateway tests `Trusted_forwarded_headers_reach_keycloak_as_https_and_the_original_host` and `Forwarded_headers_are_ignored_unless_trusted`. Existing development principals are still enabled in this environment, so share the tailnet only with people you trust.

**Development only.** The services run with `ASPNETCORE_ENVIRONMENT=Development` and the development authentication handler (D5, `libs/authorization`): anyone who can reach a service can act as the configured principals (`controller`, `simulator`). Published ports therefore bind to `127.0.0.1`. Never expose this environment to a network. The `c2-web` image points at the realm for login (`VITE_OIDC_AUTHORITY`, `VITE_OIDC_CLIENT_ID`); no token is baked in.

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

**Database roles (S5-03, ADR-0023).** `db-init` creates `operations_owner`, `operations_app`, `identity_owner`, and `identity_app`. Passwords are development defaults; override them with `OPERATIONS_DB_OWNER_PASSWORD`, `OPERATIONS_DB_APP_PASSWORD`, `IDENTITY_DB_OWNER_PASSWORD`, `IDENTITY_DB_APP_PASSWORD`, `SUBJECT_VAULT_DB_OWNER_PASSWORD`, and `SUBJECT_VAULT_DB_APP_PASSWORD` in a git-ignored `.env`. A database created before S5-03 belongs to another role: run `docker compose -f deploy/compose/compose.yaml --profile full down -v` once.
