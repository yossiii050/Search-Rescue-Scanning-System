# Sprint 4 Demo Runbook (S4-18)

| Field       | Value                                                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Task        | S4-18 (#149)                                                                                                                      |
| Demo script | [sprint-04.md](../backlog/sprint-04.md) §4                                                                                        |
| Builds on   | [sprint-03-demo.md](sprint-03-demo.md) and [sprint-02-demo.md](sprint-02-demo.md) (prerequisites, Windows notes, troubleshooting) |
| Audience    | Product Owner or any developer starting from a clean checkout                                                                     |
| Time        | ~6 min first Compose build, ~15 min interactive run                                                                               |

What this demo shows: nobody reaches the system without logging in, and every action is allowed by a **capability**, never a role name (ADR-0007, ADR-0013). A new user registers on the dark Hebrew/English Keycloak page and starts as **Casual** with no C2 access; the seeded **System Administrator** assigns roles and qualifications in the C2 user administration UI; every change takes effect on the user's next action without re-login within 10 s (NFR-104) and is recorded in an append-only **audit trail** (FR-115); blocking throws the user out of open sessions and SignalR hub connections (`session.revoked`); and the Sprint 3 coverage demo runs unchanged, now authenticated with OAuth2 client credentials (`simulator`).

Path: C2 web → Keycloak (OIDC Authorization Code + PKCE, under `/auth`) → `edge-gateway` (single origin, bearer token) → `identity` + `operations` + `telemetry` + `coverage` + `realtime-gateway` + `simulator`.

## 1. Prerequisites

Same as [sprint-02-demo.md](sprint-02-demo.md) §1:

- Node.js 22+, Docker Compose v2.30+ (Windows: Docker Desktop with WSL2, `DOCKER_HOST` empty), Chrome/Chromium with hardware acceleration.
- Two isolated browser sessions (for example **Browser A** = normal Chrome window for the new user, **Browser B** = Chrome Incognito window or Firefox for the System Administrator).
- Free localhost ports: `5000` (`edge-gateway`), `5173` (`c2-web`), `8081` (Keycloak direct dev port), `5432`, `4222`, `8222`, `18888`, `4317`.
- All commands run from the repository root.

Default development credentials (from `deploy/compose/compose.yaml`, development only — never use outside local dev):

| Account / Client                        | Username / Client ID | Default secret / password                          |
| --------------------------------------- | -------------------- | -------------------------------------------------- |
| Seeded System Administrator             | `sar-admin`          | `Admin-Temp-Pass-1` (forced change at first login) |
| Simulator client (`client_credentials`) | `simulator`          | `simulator_dev_secret` (`SIMULATOR_CLIENT_SECRET`) |
| Keycloak admin console (dev only)       | `admin`              | `admin_dev_password`                               |

## 2. Clean-machine start (demo step 1)

Drop any previous volumes so Keycloak imports `deploy/keycloak/realm-sar.json` fresh and `identity` seeds the initial administrator (FR-104):

```bash
docker compose -f deploy/compose/compose.yaml --profile full down -v
docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait
npm ci
```

Verify that Keycloak, `identity`, `edge-gateway`, `simulator`, and `c2-web` are all healthy:

```bash
docker compose -f deploy/compose/compose.yaml --profile full ps
```

Expected: every service in `full` is `running (healthy)` (except `db-init`, which exits `0`).

## 3. Interactive browser walkthrough (demo steps 2–9)

Keep **Browser A** (new user) and **Browser B** (System Administrator) open side by side.

| Step   | Browser / Terminal    | Action                                                                                                                                                                                                                                                                                                          | Expected observation                                                                                                                                                                                                                                                                                                                                            |
| ------ | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **2**  | Browser A             | Open `http://localhost:5173`.                                                                                                                                                                                                                                                                                   | Browser redirects to the dark C2-themed Keycloak login page under `http://localhost:5000/auth/...` in **Hebrew (RTL)**. Use the language switcher to switch to **English**: the page flips to **LTR** cleanly. Switch back to Hebrew or stay in English as desired.                                                                                             |
| **3**  | Browser A             | Click **Register / הרשמה**. Fill in username (e.g. `dana`), **Display name** (`Dana Levi`), **Phone** (`+972501234567`), and a password (e.g. `Demo-Pass-1!`). Submit.                                                                                                                                          | Registration succeeds (missing display name or phone is rejected, FR-101 AC 2). The user is logged in immediately (FR-101 AC 4), provisioned by `identity` as **Casual** with no roles, and sees the **"No C2 access"** screen (`FR-119 AC 2`).                                                                                                                 |
| **4a** | Browser B             | Open `http://localhost:5173` and log in as `sar-admin` / `Admin-Temp-Pass-1`. Set a permanent password (e.g. `Admin-Final-Pass-1`) when prompted.                                                                                                                                                               | Forced password change completes (FR-104). Browser B lands in the C2 header with access to **User administration** (`/admin/users`).                                                                                                                                                                                                                            |
| **4b** | Browser B             | Open **User administration** (`/admin/users`). Search for `501234` (partial phone of `dana`). Select `Dana Levi`, assign the **C2 Operator** role, and click **Save roles**.                                                                                                                                    | `Dana Levi` shows status **Active** and role **C2 Operator** (FR-108 AC 1, FR-114).                                                                                                                                                                                                                                                                             |
| **4c** | Browser A             | Watch Browser A **without refreshing or logging in again**.                                                                                                                                                                                                                                                     | Within **10 seconds** (NFR-104; `/v1/me` polls every 5 s), the "No C2 access" screen disappears and Browser A shows the **incident map** (FR-107, FR-108 AC 1). Notice that actions `c2-operator` lacks (such as **User administration**) remain hidden (FR-105 AC 4).                                                                                          |
| **5**  | Browser B             | In **User administration**, switch to the **Qualification catalog** tab. Add a new tag: code `search-dog`, check **Sensitive qualification**, click **Add tag**. Switch back to the **Users** tab (no page reload), select `Dana Levi`, check **Trained**, **Firearm licence**, and **`search-dog`**, and save. | The new `search-dog` tag appears immediately in the assignment picker without reload (FR-109 AC 2). Saving updates `Dana Levi`'s trust level to **Trained** (FR-111) and marks sensitive tags (`firearm-licence`, `search-dog`) with the **Sensitive** badge (FR-110, FR-1003).                                                                                 |
| **6**  | Terminal + Browser A  | Obtain a token for a Casual user (or use the `curl` command printed by `node tools/demo/src/login-demo.mjs` below) and call `POST http://localhost:5000/v1/incidents` with that token. Also inspect Browser A's header/menus.                                                                                   | The `curl` request is rejected with **HTTP 403** and a JSON `reasonCode` (`capability.denied`), with no incident created (FR-105 AC 1–3). In Browser A, actions the user's capabilities do not grant are hidden/disabled (FR-105 AC 4).                                                                                                                         |
| **7a** | Browser B → Browser A | In Browser B (**Users** tab → `Dana Levi`), click **Block user**, confirm in the dialog naming `Dana Levi`. Watch Browser A.                                                                                                                                                                                    | Within **10 seconds**, Browser A's SignalR hub connection closes with `session.revoked`, Browser A is thrown out to the session-revoked / login screen (FR-113 AC 1). Trying to log back in as `dana` in Browser A shows only a general **"account blocked"** notice without details (FR-102 AC 3, FR-113 AC 2).                                                |
| **7b** | Browser B → Browser A | In Browser B, click **Unblock user** for `Dana Levi`. In Browser A, log in again as `dana`.                                                                                                                                                                                                                     | Login succeeds again (FR-113 AC 5).                                                                                                                                                                                                                                                                                                                             |
| **8a** | Browser B → Browser A | In Browser B, click **Reset credentials** for `Dana Levi` and confirm. In Browser A, log out (or try logging in with the old password `Demo-Pass-1!`).                                                                                                                                                          | The old password is rejected and Keycloak requires setting a new password (FR-117).                                                                                                                                                                                                                                                                             |
| **8b** | Browser A             | Enter a wrong password **5 times in a row** for `dana`.                                                                                                                                                                                                                                                         | Failed logins do not reveal whether the username or password was wrong (FR-102 AC 2); after 5 consecutive failures, further attempts are delayed / temporarily locked out (NFR-604).                                                                                                                                                                            |
| **9a** | Browser B             | Switch to the **Audit trail** tab in **User administration**. Filter by target user (`Dana Levi`'s user ID) or actor.                                                                                                                                                                                           | Every administrative change from steps 4–8 (roles changed, catalog tag added, qualifications changed, user blocked, user unblocked, credentials reset) appears with **time**, **actor**, localized **action**, **target**, **old value**, and **new value** (FR-115). Switch language between **English (LTR)** and **עברית (RTL)** to confirm both directions. |
| **9b** | Terminal              | Query the security event log API with an administrator token (`audit.view`): `curl -H "Authorization: Bearer $ADMIN_TOKEN" http://localhost:5000/v1/security-events`                                                                                                                                            | Returns the recorded login successes, login failures, lockout, and session revocation events with timestamp, user (if known), and source — never credentials or token values (NFR-605, NFR-602).                                                                                                                                                                |

## 4. Authenticated Sprint 3 coverage demo (demo step 10)

The Sprint 3 coverage demo script runs unchanged, now authenticating against `operations` and `simulator` with OAuth2 **client credentials** (`simulator` client, S4-12):

```bash
node tools/demo/src/demo.mjs up --count 20 --seed 1 --sweep-width 20
node tools/demo/src/demo.mjs coverage
```

Open the printed incident URL in **Browser A** (logged in as a C2 Operator, e.g. `dana` after unblocking):

```text
http://localhost:5173/incidents/<incidentId>
```

Expected: the Exercise incident, live searchers, and swept-area coverage appear on the 3D map exactly as in [sprint-03-demo.md](sprint-03-demo.md), while the `simulator` service and `demo.mjs` both authenticate using bearer tokens from Keycloak's `simulator` client (no `X-Dev-Principal` on simulator calls).

Stop the run when done:

```bash
node tools/demo/src/demo.mjs stop
```

## 5. Automated API-level demo, smoke test, and security verification

To run steps 1 and 3–9 automatically at the API level (including printing the exact `curl` command for step 6):

```bash
node tools/demo/src/login-demo.mjs
```

To run the end-to-end smoke test (PKCE login, `/v1/me`, unauthenticated/Casual rejections, live telemetry + coverage):

```bash
node tools/demo/src/smoke.mjs
```

To run the Sprint 4 security end-to-end suite and NFR-104 permission-propagation measurement (S4-17; see [docs/performance/permission-propagation.md](../performance/permission-propagation.md)):

```bash
npm run e2e:security -w @sar/e2e
```

## 6. Clean up

```bash
docker compose -f deploy/compose/compose.yaml --profile full down -v
```

## 7. Troubleshooting

See [sprint-02-demo.md](sprint-02-demo.md) §4 and [sprint-03-demo.md](sprint-03-demo.md) §6. Additionally:

| Symptom                                                                   | Cause and fix                                                                                                                                                                   |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser redirects to Keycloak but shows `Invalid parameter: redirect_uri` | Open C2 via `http://localhost:5173` (matches `realm-sar.json` `c2-web` redirect URIs).                                                                                          |
| `sar-admin` login fails on a reused volume                                | Run `docker compose ... down -v` so Keycloak and `identity` start clean and seed `sar-admin` with `Admin-Temp-Pass-1`.                                                          |
| Role or block change takes > 10 s                                         | Check `docker compose logs identity operations realtime-gateway` for NATS `IDENTITY` stream delivery; C2 polls `/v1/me` every 5 s and hub closes immediately on `user-blocked`. |
| `simulator` container exits immediately on start                          | `SIMULATOR_CLIENT_SECRET` is empty; verify `Sar__Simulator__ClientSecret` in `compose.yaml` or `.env` (S4-12 AC 2).                                                             |
| `demo.mjs` returns `401` on `open` or `up`                                | Verify Keycloak is healthy at `http://localhost:5000/auth/realms/sar/.well-known/openid-configuration` and `SIMULATOR_CLIENT_SECRET` matches `realm-sar.json`.                  |

## 8. Verification Record

- **Automated API, unit, and E2E checks:** S4-03 (Keycloak theme live check in RTL/LTR), S4-12 (simulator & demo client-credentials tests), S4-13–S4-15 (C2 auth, user administration, catalog, and audit trail tests), S4-16 (`login-demo.mjs` and `smoke.mjs`), and S4-17 (`security.test.mjs` and NFR-104 measurement) all pass.
- **Full interactive two-browser run on a clean machine (S4-18 AC 1):** Written against the merged Sprint 4 services, Compose configuration, and C2 UI; to be executed interactively with two live browser windows by the Product Owner during the Sprint 4 review.
