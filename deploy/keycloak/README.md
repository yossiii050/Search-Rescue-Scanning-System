# deploy/keycloak

Realm as code for Keycloak (ADR-0007, ADR-0019, Sprint 4 decision D6). `realm-sar.json` is imported at start (`--import-realm`) on a clean volume; changing the file does not change an existing realm.

| Client             | Type                              | Use                                                                                         |
| ------------------ | --------------------------------- | ------------------------------------------------------------------------------------------- |
| `c2-web`           | public, PKCE S256                 | C2 login; idle session 8 h (NFR-603 AC 1)                                                   |
| `field-web`        | public, PKCE S256                 | The interim field web app (S8-06, ADR-0026); origins from `FIELD_PUBLIC_ORIGIN`; idle 24 h  |
| `mobile`           | public, PKCE S256                 | Created now, used from Sprint 8; idle session 24 h (NFR-603 AC 2)                           |
| `field-test`       | public, PKCE S256, password grant | Automated tests only (Development)                                                          |
| `simulator`        | confidential, client credentials  | Simulator and demo tools (`simulation.manage`)                                              |
| `realtime-gateway` | confidential, client credentials  | The gateway looks an incident up in `operations` on a cache miss (`incidents.view`, OQ-035) |
| `identity-admin`   | confidential, service account     | `identity` calls the admin API with the minimal `realm-management` roles                    |

Access token 5 min; brute-force delay after 5 failures; login events kept 7 days; registration requires `displayName` (1 to 80 characters) and `phone` (E.164); "forgot password" is off (ADR-0019 rule 13). Secrets come from the environment (`SIMULATOR_CLIENT_SECRET`, `REALTIME_GATEWAY_CLIENT_SECRET`, `IDENTITY_ADMIN_CLIENT_SECRET`, `KEYCLOAK_ADMIN_PASSWORD`); compose provides development defaults, never use them elsewhere.

The dark login theme (`themes/sar/login`, S4-03, D5) extends `keycloak.v2` with C2 design tokens copied from `apps/c2-web/src/shared/styles/tokens.css` via `node deploy/keycloak/scripts/sync-tokens.mjs` (`--check` verifies freshness in CI), CSS logical properties for Hebrew RTL and English LTR, and custom Hebrew/English message bundles.

Checks: `npm test -w @sar/keycloak-check` (static realm, theme, token-freshness, and WCAG contrast checks in CI) and `node tools/keycloak-check/src/live-check.mjs` against a running `infra` profile (workflow `keycloak.yml`).

**Development only.** `field-test` allows the password grant and the compose file supplies development default secrets (`*_dev_secret`, `*_dev_password`), like the existing PostgreSQL default. A deployed environment must set every variable above to its own value and use a realm file without `field-test` (DD-9, DD-10).

Keycloak is served under `/auth` (`KC_HTTP_RELATIVE_PATH`), so the edge gateway proxies it on the single origin (S4-11); direct access is `http://localhost:8081/auth`. `KEYCLOAK_URL` of the live check can point at the gateway (`http://localhost:5000`).
