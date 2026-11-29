# Sprint 4: Login and Roles

| Field   | Value                                                                                                                                                                                                                                                                                   |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Version | v1.0 (D1–D12 and the open questions of §2 decided by the architect on the Product Owner's delegation, 2026-11-26)                                                                                                                                                                       |
| Date    | 2026-11-26                                                                                                                                                                                                                                                                              |
| Related | `docs/backlog/epics.md` §3 (E6), `docs/backlog/sprint-03.md`, `docs/open-questions.md`, ADR-0007, ADR-0013, ADR-0002, ADR-0003, ADR-0005, ADR-0017, ADR-0018, ADR-0019 (new), ADR-0020 (new), ICD-002 v0.5, ICD-004 v0.3, ICD-005 v0.1 (new); FR-101–119, FR-1003, NFR-104, NFR-602–605 |

## 1. Sprint Goal

Nobody reaches the system without logging in, and every action is allowed by a capability, not by a role name. A new user registers and starts as Casual. The seeded System Administrator finds the user in the C2, assigns roles and qualifications, blocks and unblocks, and resets credentials; every change takes effect on the user's next action, without logging in again, within 10 seconds (NFR-104), and is recorded in an append-only audit trail. A blocked user is thrown out of every open session and hub connection. The Sprint 3 coverage demo runs unchanged, now fully authenticated (the simulator with client credentials).

Path: C2 web → Keycloak (OIDC Authorization Code + PKCE) → `edge-gateway` (bearer token) → services; `identity` (new service) owns profiles, roles, qualifications, audit, and publishes `sar.identity.*`; every service evaluates effective capabilities from its own read model (ADR-0007 rules 6–11, ADR-0013).

## 2. Planning Decisions

The Product Owner delegated every decision of this sprint to the architect (2026-11-26). Rows marked **PO** were Product Owner-level choices; they are decided as proposed, and the Product Owner may reopen any of them at the sprint review.

| #           | Decision                                       | Decision taken                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Why                                                                                                                                   |
| ----------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| D1 (**PO**) | **User provisioning on registration** (FR-101) | Option C: registration on the Keycloak hosted page (display name and phone as Keycloak user-profile attributes, required). `identity` provisions the domain profile on the first authenticated call (`GET /v1/me`), reading the attributes once through the Keycloak admin API; a periodic reconciliation (every 5 min) provisions accounts that never called `identity`. Rejected: an own registration API, and a Keycloak event-listener SPI (Java). ADR-0019 rules 1–5.                                                                                                                                | No custom registration UI and no Java; tokens stay `sub`-only (ADR-0007 rule 6); FR-101 AC 4 (immediate login) is native in Keycloak. |
| D2 (**PO**) | **FR-118 self-service recovery and OQ-S7**     | FR-118 (Early) and OQ-S7 deferred; DD-8 stays open. This sprint delivers only the administrator reset (FR-117). ADR-0019 rule 13. No SRS change.                                                                                                                                                                                                                                                                                                                                                                                                                                                          | FR-118 is Early, not MVP; the channel decision has cost and privacy impact; nothing in Sprint 4 depends on it.                        |
| D3 (**PO**) | **Security event log** (NFR-605)               | `identity` owns a `security_events` table: Keycloak login events (success, failure, lockout) pulled from the Keycloak events API every 10 s; session revocations written by `identity` itself; authorization rejections written by `libs/authorization` as a structured log record with the `Security` category to OpenTelemetry (no bus event per rejection). C2 view of the security log: not in this sprint (API only). ADR-0019 rules 9–12.                                                                                                                                                           | Separate from incident logs (NFR-605) with bounded cost; one place to query login events.                                             |
| D4 (**PO**) | **Mobile parts of Area 1**                     | Mobile does not exist until Sprint 8. FR-101, FR-102 verified on the C2 web client and a `field-test` Keycloak client used by tests; the `mobile` Keycloak client is created now (PKCE, 24 h session, NFR-603 AC 2) but used from Sprint 8. FR-103 AC 2 (logout while participating) moves to the mobile sprint.                                                                                                                                                                                                                                                                                          | No UI is built twice; the realm is ready for mobile.                                                                                  |
| D5 (**PO**) | **Login page look** (ADR-0007 rule 5)          | A CSS and message-bundle Keycloak theme (FreeMarker templates kept), dark, matching the C2 design tokens, Hebrew and English with RTL. A Keycloakify (React) theme is recorded as a later option if the CSS theme cannot reach the C2 quality bar.                                                                                                                                                                                                                                                                                                                                                        | Fits the sprint; no extra build chain; UX remains a top priority, so the bar is checked in the review.                                |
| D6          | **Realm as code**                              | One realm `sar` in `deploy/keycloak/realm-sar.json`, imported at start (`--import-realm`). Clients: `c2-web` (public, PKCE), `mobile` (public, PKCE), `field-test` (tests only, Development), `simulator` (confidential, client credentials), `identity-admin` (confidential, service account with the minimal `realm-management` roles). Access token 5 min; C2 SSO idle 8 h (NFR-603 AC 1); brute-force: lockout delay after 5 failures (NFR-604); events on. Secrets from `.env`.                                                                                                                      | Repeatable clean-machine start; ADR-0007 rules 2–4.                                                                                   |
| D7          | **Initial administrator** (FR-104)             | `identity` seeds the configured account at startup when no System Administrator exists: creates it in Keycloak with a temporary password (forced change at first login) and assigns System Administrator in `identity`. Idempotent.                                                                                                                                                                                                                                                                                                                                                                       | ADR-0007 rule 12.                                                                                                                     |
| D8          | **Identity events and contract**               | New ICD-005 _Identity API and events_: `identity.v1.yaml` (`/v1/me`, users, roles, qualifications, catalog, block, credential reset, audit) and `bus-identity.v1.yaml` on stream `IDENTITY`: `sar.identity.user-provisioned.v1`, `user-roles-changed.v1`, `user-qualifications-changed.v1`, `user-blocked.v1`, `user-unblocked.v1`, `qualification-catalog-changed.v1`. Each event carries the full current state of what changed (not a delta), so a read model is correct after replay.                                                                                                                 | ADR-0003 (outbox, idempotent consumers); state-carrying events make replay trivial.                                                   |
| D9          | **Effective capabilities in services**         | `libs/authorization` gains: JWT bearer validation against the Keycloak issuer and JWKS; an `IdentityReadModel` (users, global roles, qualifications, blocked flag) fed by `sar.identity.*`, persisted in each service's own database; the bundle configuration of Appendix A; scope qualifier `E` evaluated against the incident mode (each service already has the incident read model). Qualifier `T` (Team Leader) is part of the model but has no appointments until Sprint 6. A user unknown to the read model has no capabilities. The development handler stays, for tests and `Development` only. | ADR-0007 rule 9, ADR-0013 rules 3–5; changes apply on the next action, not at the next login.                                         |
| D10         | **FR-119 and OQ-020 (d)**                      | C2 roles see all incidents; the hub checks `c2.view` and incident existence on `subscribeIncident` and on every reconnect. On `user-blocked` or a revoked C2 role, `realtime-gateway` closes that user's connections with close reason `session.revoked` (ICD-002 v0.5, additive).                                                                                                                                                                                                                                                                                                                        | FR-113 AC 1, FR-119; closes OQ-020 (d).                                                                                               |
| D11         | **Actor model** (`changedBy`, OQ-017)          | `changedBy` = the token `sub` for users, `client:<clientId>` for service clients. Documented in ICD-004 v0.3; type unchanged (non-empty string).                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Fixes the open item of OQ-017 without a breaking change.                                                                              |
| D12         | **Sprint 3 coverage defect** (OQ-025)          | ADR-0020: a kept point gets a disc only when each neighbor segment is absent or `gap`, never next to an `over-foot-speed` segment (amends ADR-0018 rule 6, OQ-025); a segment whose ends lie in different collection windows is a `gap` (amends rule 4, OQ-023 (e)); task S4-00.                                                                                                                                                                                                                                                                                                                          | Today a vehicle-speed burst produces a continuous coverage strip, which violates FR-604 AC 1 and demo step 5.                         |

Other open questions, decided in this planning session (`docs/open-questions.md`): OQ-009 conventions accepted, architecture §7.1 updated; OQ-010 confirmed as implemented; OQ-013 MapLibre 5 pin accepted; OQ-018 and OQ-026 deferred to DD-14; OQ-023 confirmed except (e) (ADR-0020); K-5 (#112): keep the own AEQD, no ProjNET; OQ-024 ICD2-OP-1 closed, 500 ms batching kept. The duplicate OQ-024 of S3-03 was renumbered OQ-026. DD-2 (C2 libraries) accepted as implemented.

## 3. Planning Deliverables (committed with this file, before any S4 task starts)

- **P-1:** ADR-0019 _User provisioning and security event log_ (D1, D2, D3, D7); ADR-0020 _Coverage discs for isolated points and segments across collection windows_ (D12, amends ADR-0018 rules 4 and 6); ADR index and ADR-0018 status updated.
- **P-2:** ICD-005 v0.1 (D8); ICD-002 v0.5 (D10: hub authentication with `access_token`, `session.revoked` close reason); ICD-004 v0.3 (D11); ICD README updated.
- **P-3:** `architecture.md` v0.9.4 (§6.5 `identity`, §7.1 C2 modules (OQ-009), §10 development handler limited to `Development` and tests, §14 DD-2 accepted, DD-8 deferred, DD-14 inputs); `conventions/c2-web.md` (C2C-OP-1, C2C-OP-2 resolved); `open-questions.md` (decisions above); `epics.md` (Sprint 4 row); `AGENTS.md` current-work pointer. `srs.md` unchanged.

## 4. Demo Script

1. `docker compose --profile full up` on a clean machine. Keycloak and `identity` start with the others; the seeded administrator exists (FR-104).
2. Open the C2: the browser is redirected to the dark, Hebrew login page. Switch to English: the page flips to LTR.
3. Register a new user (display name, phone, password). The user is logged in immediately, is Casual, and sees a "no C2 access" screen (FR-101 AC 1, 4; FR-119 AC 2).
4. In a second browser, the administrator logs in (forced password change on first login), searches the new user by phone, and assigns C2 Operator. Within 10 s, without logging in again, the first browser shows the incident map (FR-108 AC 1, FR-107, NFR-104).
5. The administrator adds a qualification tag to the catalog, assigns Trained and Firearm licence to the user; the sensitive tag is marked as such (FR-109, FR-110, FR-111).
6. `curl` a protected operations endpoint with the Casual user's token: rejected with a reason code and no state change (FR-105 AC 1–3). In the C2, actions the user lacks are hidden (FR-105 AC 4).
7. Block the user: the first browser is thrown out within 10 s, its hub connection closes, and a new login shows only "account blocked" (FR-113 AC 1–2, FR-102 AC 3). Unblock: login works again (FR-113 AC 5).
8. Reset the user's credentials: the old password is rejected (FR-117). Five wrong passwords in a row: further attempts are delayed (NFR-604).
9. The audit trail shows every change of steps 4–8 with actor, target, time, old and new values (FR-115); the security log API shows the logins, failures, and revocations (NFR-605).
10. Run the Sprint 3 coverage demo script: it authenticates with client credentials and runs unchanged.

## 5. Out of Scope

Mobile login and registration UI, and FR-103 AC 2 (Sprint 8); FR-116 own profile editing and FR-118 self-service recovery (Early; FR-118 pending D2); incident-scoped appointments and Team Leader capabilities in use (Sprint 6, model only now); FR-1003 visibility toward Team Leaders (Sprint 6, the rule is implemented in the `identity` API now); C2 security-log screen; bundle editing UI (P3, FR-106 AC 4); TLS outside `localhost` and production Keycloak hosting (DD-9, DD-10); per-incident staff assignment (FR-119 note); `processed_events` retention and restore behavior (DD-14).

## 6. Tasks

Every task is one GitHub issue, executed in dependency order by the agent named in section 7.

### 6.0 Carry-over from Sprint 3

Unchanged scope and AC, finished first: S3-17 (#104), S3-18 (#105), S3-19 (#106, PR #129; AC 1 needs the clean-machine run and S3-18). K-5 (#112) is decided (keep the own AEQD); close it with a comment linking OQ-023.

**S4-00: `coverage`: no discs next to over-foot-speed segments.** Owner: `services/coverage` (engine).
Implement ADR-0020 rules 1 and 2 in the S3-04 engine; update `services/coverage/README.md` (OQ-023 (e)).

- AC: 1. A track at 40 km/h with reports every 0.5 s produces no coverage (FR-604 AC 1). 2. A stationary searcher and a sparse searcher (neighbors absent or `gap`) still get discs (ADR-0020 rule 1). 3. A collection window that closes and reopens within the gap time and distance produces no coverage across the closed period, and the segment is `gap` in the raw-track view (ADR-0020 rule 2, FR-601 AC 2). 4. The FR-607 property tests still pass. 5. The S3-16 service-level check asserts that the speed burst adds no coverage.
- Dependencies: P-1.

### 6.1 Contracts

**S4-01: Contract specs for ICD-005 v0.1, ICD-002 v0.5, ICD-004 v0.3.** Owner: `contracts`, `packages/contracts`, `libs/contracts`.
New `identity.v1.yaml` and `bus-identity.v1.yaml`; `security` schemes (OIDC bearer) on every existing OpenAPI spec; `session.revoked` close reason in `c2-realtime.v1.yaml`; `changedBy` description in `operations.v1.yaml`. Regenerate TS and .NET code; examples for every new schema.

- AC: 1. All specs pass lint, classification, and breaking-change checks (every change additive). 2. Valid and `.invalid` examples for every new schema (including a role code not in the catalog and an audit entry without `actor`). 3. Generated code updated by script; CI freshness check passes. 4. Every phone number and display name is classified Personal; sensitive qualification tags carry `x-classification: Sensitive`.
- Dependencies: P-2.

### 6.2 Keycloak

**S4-02: Keycloak in Compose with realm as code.** Owner: `deploy/compose`, `deploy/keycloak`.
Keycloak (pinned 26.x image) with its own PostgreSQL database in the `infra` profile; realm import per D6; user profile with required `displayName` and `phone` (format validated); events enabled; health check.

- AC: 1. `docker compose --profile infra up` starts Keycloak healthy and the realm is imported on a clean volume. 2. A test obtains tokens through PKCE with the `field-test` client and through client credentials with `simulator`. 3. Access-token lifetime 5 min, C2 idle 8 h, brute-force delay after 5 failures (verified by test). 4. Registration without display name or phone is rejected; a duplicate login identifier is rejected (FR-101 AC 2, 3). 5. No secret in the repository (secret scan).
- Dependencies: P-1.

**S4-03: Keycloak theme (Hebrew and English, RTL).** Owner: `deploy/keycloak/themes`.
Login, registration, password change, and "account blocked" pages in the C2 look (design tokens copied by a script from the C2 package, not by hand); message bundles in Hebrew and English.

- AC: 1. All four pages render correctly in RTL and LTR (screenshots in the PR). 2. A blocked user sees a general notice without details (FR-102 AC 3, FR-113 AC 2). 3. A failed login does not reveal whether the identifier or the password was wrong (FR-102 AC 2). 4. Passes the C2 accessibility checks used in Sprint 1 (contrast, keyboard).
- Dependencies: S4-02.

### 6.3 Authorization library

**S4-04: `libs/authorization`: bearer tokens, identity read model, effective capabilities.** Owner: `libs/authorization`.
Per D9: JWT validation (issuer, audience, JWKS rotation); `IdentityReadModel` consumer of `sar.identity.*`, idempotent, persisted through a schema each service applies by migration; capability bundles from configuration (Appendix A); `E` qualifier from the incident mode; rejection reason codes; `Security` log category for rejections (D3); actor helper for `changedBy` (D11). Development handler limited to `Development` and tests.

- AC: 1. A user with IC + C2 Operator gets the union; revoking one role removes only capabilities no other source grants (FR-107 AC 1, 2). 2. Trust level derived from qualifications per FR-111 AC 1–3. 3. An `E` capability is granted only on Exercise incidents. 4. A blocked or unknown user has no capabilities; a role change applies on the next request after the event (FR-108 AC 1, 2). 5. Replay of the `IDENTITY` stream from the start rebuilds the same read model. 6. A service refuses to start with the development handler outside `Development`. 7. Every rejection writes one `Security` record with time, user, source, capability.
- Dependencies: S4-01.

### 6.4 `identity` service

**S4-05: `identity`: skeleton, database, Keycloak admin client, provisioning, `/v1/me`.** Owner: `services/identity`.
Service per `docs/conventions/dotnet.md` with its own database; typed Keycloak admin client (service account `identity-admin`); provisioning on `/v1/me` and reconciliation (D1); seeded administrator (D7); `/v1/me` returns profile, roles, qualifications, and effective capabilities for the UI (FR-105 AC 4); outbox for `sar.identity.*`. Architecture tests from the first commit.

- AC: 1. A newly registered user calling `/v1/me` is provisioned once (idempotent under concurrent calls) as Casual with no roles (FR-101 AC 1) and `user-provisioned` is published. 2. Reconciliation provisions a registered user who never called `identity`. 3. On an empty deployment the configured administrator can log in and has System Administrator (FR-104 AC 1); a restart does not create a second one. 4. Keycloak down: `/v1/me` of an already provisioned user still works. 5. Integration tests with PostgreSQL, NATS, and Keycloak containers.
- Dependencies: S4-01, S4-02, S4-04.

**S4-06: `identity`: global roles, qualification catalog, qualification assignment.** Owner: `services/identity`.
FR-108–111 with capabilities `users.roles.manage`, `qualifications.catalog.manage`, `users.qualifications.manage`; optimistic concurrency (ADR-0015); initial catalog of FR-109 AC 1; events carry full current state (D8); audit entries in the same transaction.

- AC: 1. FR-108 AC 3: the last System Administrator cannot lose the role (`roles.last-admin`). 2. A new tag is added without a code change (FR-109 AC 2). 3. Revoking TL-qualified from a current Team Leader publishes the change and a warning flag (FR-110 AC 2; the C2 warning itself comes with Sprint 6). 4. Every change produces one audit entry with old and new values (FR-115 AC 1). 5. Events validate against `bus-identity.v1.yaml`.
- Dependencies: S4-05.

**S4-07: `identity`: block, unblock, credential reset, user administration view, audit trail.** Owner: `services/identity`.
FR-113 (Keycloak disable, revoke sessions and refresh tokens, `user-blocked`), unblock, FR-117 (Keycloak required action "update password", sessions revoked), FR-114 search by name or phone, FR-115 read API (`audit.view`), append-only by database permission (no `UPDATE`/`DELETE` grant).

- AC: 1. After block, a refresh fails at once and the access token is rejected by services within 10 s (FR-113 AC 1, with S4-04). 2. Unblock restores login only (FR-113 AC 5). 3. After a reset the old password is rejected and the user can set a new one (FR-117 AC 1, 2). 4. Search by partial name or phone returns the matching users with status, roles, qualifications (FR-114). 5. No API edits or deletes audit entries, and the database role cannot (FR-115 AC 2). 6. Sensitive tags are returned only to holders of C2 roles, administrators, and the user (FR-1003).
- Dependencies: S4-06.

**S4-08: `identity`: security event log.** Owner: `services/identity`.
Per D3: pull Keycloak login events every 10 s into `security_events` (deduplicated by event id), record session revocations; `GET /v1/security-events` (`audit.view`), filterable by user and time.

- AC: 1. A successful login, a failed login, a lockout, and a revocation each produce one record with time, user if known, and source (NFR-605 AC 1). 2. No credential or token value is ever stored or logged (NFR-602; test greps logs of an integration run). 3. Keycloak unavailable: pulling resumes without loss after recovery (Keycloak event retention 7 days).
- Dependencies: S4-05.

### 6.5 Existing services and gateways

**S4-09: `operations`, `telemetry`, `coverage`: switch to bearer tokens and the identity read model.** Owner: each service (configuration and migration only).
Add the `IDENTITY` consumer and read-model migration from S4-04; enable bearer authentication; keep every existing capability check; `changedBy` per D11.

- AC: 1. Every protected endpoint rejects a request with no token, an expired token, a blocked user, or a missing capability, with no state change (FR-105 AC 1–3; table-driven test over all endpoints of each spec). 2. Existing integration tests pass with tokens from the test realm. 3. `changedBy` holds the user `sub` or `client:simulator`. 4. No change to service internals beyond startup, configuration, and the migration (review checklist).
- Dependencies: S4-04, S4-05.

**S4-10: `realtime-gateway`: authenticated hub and revocation.** Owner: `services/realtime-gateway`.
Token from `access_token` (ICD-002 v0.5); re-validation on reconnect; `c2.view` and FR-119 checks on `subscribeIncident`; on `user-blocked` or loss of `c2.view`, close the user's connections with `session.revoked`.

- AC: 1. A connection without a valid token is refused. 2. A Casual user cannot subscribe (FR-119 AC 2); a C2 Operator can subscribe to every open incident without assignment (FR-119 AC 1). 3. Blocking closes all the user's connections within 10 s; other users are unaffected (FR-113 AC 1). 4. Messages still validate against `c2-realtime.v1.yaml`.
- Dependencies: S4-01, S4-04.

**S4-11: `edge-gateway`: identity routes and Keycloak behind the single origin.** Owner: `edge-gateway`.
Route `/v1/me`, `/v1/users…`, `/v1/qualifications…`, `/v1/audit…`, `/v1/security-events` to `identity`; proxy Keycloak under `/auth` so the C2 has one origin; forward `Authorization` unchanged; rate limit on `/auth` login endpoints from one source (NFR-604 "from a source").

- AC: 1. The C2 reaches Keycloak and `identity` through the single origin. 2. Existing routes unchanged (regression test). 3. More than the configured login attempts per minute from one source are rejected with 429.
- Dependencies: S4-01, S4-02.

**S4-12: `simulator` and demo tools: client credentials.** Owner: `simulator`, `tools/demo`.
The simulator and the demo script obtain tokens from the `simulator` client and refresh them before expiry; the control API itself requires `simulation.manage`.

- AC: 1. A 30-minute run (6 token lifetimes) never fails on an expired token. 2. Without a client secret the simulator refuses to start with a clear error. 3. The Sprint 3 demo script runs unchanged apart from configuration. 4. No reference to service projects (NFR-1101 architecture test).
- Dependencies: S4-02, S4-09.

### 6.6 C2

**S4-13: C2: login, session, and capability-gated UI.** Owner: `apps/c2-web` / new `auth` feature, `app-shell`, `live-feed`.
OIDC Authorization Code + PKCE (library decided in the task plan, conventions §12 style), silent refresh, logout (FR-103 AC 1), idle expiry (NFR-603 AC 1); token on the generated REST client and the hub; `/v1/me` capability store; `<RequireCapability>` used by every action; "no C2 access" screen; on `session.revoked` go to the login page with the general notice.

- AC: 1. Without a session every route redirects to login (FR-102 AC 4). 2. A user without a C2 role sees only the "no C2 access" screen (FR-119 AC 2). 3. Actions the user lacks are hidden or disabled (FR-105 AC 4); a capability change shows within 10 s without reload (polling `/v1/me` every 5 s, or on `session.revoked`). 4. After logout the previous token is rejected (FR-103 AC 1). 5. Hebrew and English, RTL and LTR. 6. No module outside `auth`, `app-shell`, and `live-feed` imports the OIDC library (architecture check).
- Dependencies: S4-01, S4-11.

**S4-14: C2: user administration.** Owner: `apps/c2-web` / new `administration` feature.
User list with search by name or phone, user detail (status, roles, qualifications, current incident field shown as "—" until Sprint 6), assign and revoke roles and qualifications, block and unblock with confirmation, credential reset; conflict (409) handling per ADR-0015.

- AC: 1. FR-114 AC 1, 2. 2. Every action of FR-108, FR-110, FR-113, FR-117 is reachable and gated by its capability. 3. Blocking and reset ask for confirmation and name the user. 4. The last-administrator rejection shows a localized message from the reason code (ADR-0017). 5. Component and contract tests from the S4-01 examples.
- Dependencies: S4-13, S4-07.

**S4-15: C2: qualification catalog and audit trail.** Owner: `apps/c2-web` / `administration`.
Catalog screen (add tag, sensitive flag); audit trail table filterable by actor, target, and time.

- AC: 1. A new tag appears in the assignment picker without reload (FR-109 AC 2). 2. The audit trail shows actor, target, time, old and new values for every FR-115 action. 3. Hebrew and English, RTL and LTR.
- Dependencies: S4-14.

### 6.7 Integration and verification

**S4-16: Compose and demo script for login and roles.** Owner: `deploy/compose`, `tools/demo`.
`identity` and its database in `services` and `full`; the demo script prepares demo steps 3–9 (creates a demo user through the Keycloak admin API, prints the commands of step 6); smoke test extended.

- AC: 1. On a clean machine, `docker compose --profile full up` plus the demo script runs steps 1, 3–10 at the API level. 2. The smoke test logs in with PKCE (`field-test`), calls `/v1/me`, and checks that an unauthenticated call is rejected.
- Dependencies: S4-09, S4-10, S4-11, S4-12.

**S4-17: Security end-to-end tests and NFR-104 measurement.** Owner: `tests/e2e`, `docs/performance`.
(a) Every endpoint of every spec, called without a token and with an under-privileged token: rejected, state unchanged. (b) Role assignment, revocation, and block measured from the administrative call to the effect on a second session (REST and hub), 50 repetitions. (c) Logs and databases scanned for credentials and tokens.

- AC: 1. (a) passes for 100% of the endpoints in the specs (the list is generated from the specs, not hand-written). 2. (b) p95 ≤ 10 s for every change type (NFR-104); method and results in `docs/performance/permission-propagation.md`. 3. (c) finds nothing (NFR-602 AC 1). 4. Runs in CI (nightly allowed).
- Dependencies: S4-16.

**S4-18: Sprint 4 demo runbook.** Owner: `docs/runbooks`.

- AC: 1. The demo of section 4 runs end to end from the runbook on a clean machine, including every C2 view and both browsers.
- Dependencies: S4-03, S4-14, S4-15, S4-16, S4-17.

### 6.8 Knowledge prerequisites (Product Owner, vision §14)

| #   | Topic                                                                                            | Outcome                                               |
| --- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| K-1 | OAuth 2.0 and OIDC: Authorization Code + PKCE, client credentials, access vs refresh vs ID token | Able to explain ADR-0007 rule 2 and the C2 login flow |
| K-2 | JWT: signature, `iss`/`aud`/`exp`, JWKS rotation; why tokens carry only `sub` here               | Able to review S4-04                                  |
| K-3 | Keycloak basics: realm, client, user profile, required actions, brute-force detection, events    | Able to read `realm-sar.json`                         |
| K-4 | Session revocation and the short-token window; OWASP authentication cheat sheet                  | Able to judge FR-113 AC 1 and NFR-604                 |

## 7. Execution Lanes

Same rules as sprint-03 §7. Contracts, the authorization library, `identity`, and the gateways stay with Claude Code (security and persistence); Keycloak theme, simulator, and browser work go to Antigravity. Every PR is reviewed by the Claude Code `reviewer` subagent before the Product Owner merges.

| Lane                     | Tasks, in order                                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Claude Code              | S3-17 → S4-00 → S4-01 → S4-02 → S4-04 → S4-05 → S4-06 → S4-07 → S4-08 → S4-09 → S4-10 → S4-11 → S4-16 → S4-17                 |
| Antigravity              | S3-18 → S3-19 → S4-03 (after S4-02) → S4-12 (after S4-09) → S4-13 (after S4-11) → S4-14 → S4-15 → S4-18 (after S4-17)         |
| Product Owner / external | Planning decisions D1–D12 and the open questions of §2; K-1 to K-4; S1-13 mobile spike (#14), needed before the mobile sprint |

Cross-lane order: the lanes meet at S4-03 (needs S4-02), S4-12 (needs S4-09), S4-13 (needs S4-11), and S4-18. Contract changes only in the Claude Code lane.

## 8. Risks and Notes

- **Every service changes at once.** S4-09 touches three services and S4-10 the gateway; a broken token setup stops the whole demo. Mitigation: S4-04 ships with a test realm fixture first; services switch one PR at a time; the development handler stays available in `Development`.
- **Keycloak admin API coupling.** Only `identity` calls it, through one typed client; Keycloak version pinned; upgrades get their own task.
- **Login look.** If the CSS theme cannot reach the C2 quality bar (D5), record an open question before switching to Keycloakify.
- **Sprint size.** 19 tasks plus carry-over. If the sprint runs long, S4-08 (security log) and S4-15 (catalog and audit screens) move to Sprint 5 first; demo step 9 then runs through the API only. The goal (steps 1–8, 10) depends on S4-00 to S4-14 and S4-16.
- **Local HTTPS.** Keycloak and the C2 run on `localhost` over HTTP in Development only; NFR-601 for deployed environments stays with DD-9 and DD-10.

## 9. Dependency Overview

```mermaid
flowchart LR
  P[P-1..P-3 Planning docs] --> S400[S4-00 Coverage fix]
  P --> S401[S4-01 Contracts]
  P --> S402[S4-02 Keycloak realm]
  S402 --> S403[S4-03 Theme]
  S401 --> S404[S4-04 Authorization lib]
  S401 --> S405[S4-05 identity: provisioning]
  S402 --> S405
  S404 --> S405
  S405 --> S406[S4-06 Roles + qualifications]
  S406 --> S407[S4-07 Block, reset, admin view, audit]
  S405 --> S408[S4-08 Security log]
  S404 --> S409[S4-09 Services on tokens]
  S405 --> S409
  S401 --> S410[S4-10 Hub auth + revocation]
  S404 --> S410
  S401 --> S411[S4-11 Edge routes]
  S402 --> S411
  S402 --> S412[S4-12 Simulator client credentials]
  S409 --> S412
  S411 --> S413[S4-13 C2 login + gating]
  S413 --> S414[S4-14 C2 user admin]
  S407 --> S414
  S414 --> S415[S4-15 C2 catalog + audit]
  S409 --> S416[S4-16 Compose + demo]
  S410 --> S416
  S411 --> S416
  S412 --> S416
  S416 --> S417[S4-17 Security E2E + NFR-104]
  S403 --> S418[S4-18 Runbook]
  S414 --> S418
  S415 --> S418
  S417 --> S418
```
