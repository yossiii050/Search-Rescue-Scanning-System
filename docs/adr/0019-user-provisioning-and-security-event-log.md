# ADR-0019: User Provisioning and Security Event Log

| Field   | Value                                                                                                                                                                                           |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted** (decided by the architect on the Product Owner's delegation, Sprint 4 planning, 2026-11-26)                                                                                        |
| Date    | 2026-11-26                                                                                                                                                                                      |
| Decider | Yossi (Product Owner), delegated to the architect                                                                                                                                               |
| Related | ADR-0003, ADR-0007, ADR-0013, ADR-0015, ADR-0017; ICD-005; FR-101, FR-102, FR-104, FR-113, FR-115, FR-117, FR-118; NFR-602, NFR-603, NFR-604, NFR-605; architecture §6.5, §6.8, DD-8; SRS OQ-S7 |

## Context

- ADR-0007 splits identity: Keycloak authenticates (credentials, sessions, brute-force protection, login events); `identity` owns the domain side (profiles, global roles, qualifications, audit) and wraps the Keycloak admin API. Tokens carry `sub` only (ADR-0007 rule 6).
- FR-101 requires registration with display name, mobile phone, and credentials, an immediate login without approval (AC 4), and a Casual trust level for every new account (AC 1). ADR-0007 does not say how a Keycloak account becomes an `identity` profile.
- NFR-605 requires a security event log (login success and failure, authorization rejections, session revocations) separate from incident logs. ADR-0007 rule 4 names Keycloak login events as an input, but not where the log lives.
- FR-104 requires one System Administrator on a fresh deployment (ADR-0007 rule 12: seeded into both Keycloak and `identity`).
- FR-118 (self-service recovery, Early) has no channel: FR-101 collects no email and SMS has a cost (SRS OQ-S7, DD-8).
- Solo developer, .NET only, zero budget (vision CON-2). Code inside Keycloak (SPIs) is Java.

## Options

**Provisioning**

| Option                                                                                                                                                                                                     | Pros                                                                                         | Cons                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| A. `identity` exposes a registration API and creates the Keycloak user through the admin API                                                                                                               | One place for validation; profile exists before first login                                  | Builds and secures a public registration endpoint and UI ourselves; registration abuse protection is ours; the hosted page is unused |
| B. Keycloak event-listener SPI pushes registrations to `identity`                                                                                                                                          | Profile exists at registration time                                                          | Java code and a second build inside Keycloak; ties `identity` to a Keycloak extension                                                |
| C. Registration on the Keycloak hosted page (display name and phone as required user-profile attributes); `identity` provisions the profile on the first authenticated call and by periodic reconciliation | No custom registration UI, no Java; FR-101 AC 2–4 native in Keycloak; tokens stay `sub`-only | A registered account has no profile until its first call or the next reconciliation                                                  |

**Security event log**

| Option                                                                                                                                                                               | Pros                                                         | Cons                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| A. Structured logs only (OpenTelemetry)                                                                                                                                              | Nothing to build                                             | Keycloak login events are not queryable in one place; no retention guarantee    |
| B. `identity` table: Keycloak login events pulled from Keycloak, revocations written by `identity`; authorization rejections as structured `Security` log records from every service | One queryable place for logins and revocations; bounded cost | Rejections are in the log backend, not in the table                             |
| C. As B, but every rejection is also a bus event into the table                                                                                                                      | Everything in one table                                      | A rejection storm becomes a bus storm; a bus dependency on every denied request |

## Decision

**Provisioning option C, security log option B. FR-118 deferred.**

### Provisioning

1. Registration uses the Keycloak hosted page of realm `sar`. The Keycloak user profile declares `displayName` (required, 1–80 characters) and `phone` (required, E.164 format) as user attributes; duplicate usernames are rejected by Keycloak (FR-101 AC 2, 3). Registration does not require email verification or administrator approval (FR-101 AC 4).
2. `identity` provisions a domain profile the first time an authenticated user calls `GET /v1/me` (ICD-005): it reads `displayName` and `phone` once through the Keycloak admin API, creates the profile with no roles and no qualifications (Casual, FR-101 AC 1, FR-111), and publishes `sar.identity.user-provisioned.v1`. Provisioning is idempotent by `sub` (a unique key; concurrent first calls create one profile).
3. A reconciliation job in `identity` runs every 5 minutes _(initial)_: it lists Keycloak users created since its last run (with a 10-minute overlap) and provisions any that have no profile. A user therefore appears in the administration view (FR-114) within 5 minutes of registering, even without logging in to a client.
4. Display name and phone are owned by `identity` after provisioning. Later changes (FR-116, Early) go through `identity`, which writes them back to Keycloak; Keycloak's own account console is disabled for these attributes.
5. Every service treats a `sub` with no `identity` profile in its read model as having no capabilities (ADR-0013). `GET /v1/me` is the only `identity` endpoint that a user without a profile can call.

### Initial administrator (refines ADR-0007 rule 12)

6. At startup, when no profile holds System Administrator, `identity` creates the configured account in Keycloak (username from configuration, temporary password from a secret, required action "update password") if it does not exist, provisions its profile, and assigns System Administrator. The step is idempotent and is recorded in the audit trail with actor `system`.

### Block, reset, and sessions

7. Block (FR-113): `identity` disables the Keycloak user, revokes all its sessions and refresh tokens (admin API logout), commits the profile change, audit entry, and `sar.identity.user-blocked.v1` in one transaction (outbox, ADR-0003), and records a `session-revoked` security event. Every service rejects the user on receipt of the event; the 5-minute access-token lifetime bounds the window if the event is delayed (ADR-0007 rule 11). Unblock enables the Keycloak user only (FR-113 AC 5).
8. Credential reset (FR-117): `identity` sets the Keycloak required action "update password" with a temporary password delivered out of band by the administrator, and revokes all sessions. The old password stops working at once (AC 1).

### Security event log (NFR-605)

9. `identity` owns a `security_events` table: `id`, `time`, `kind` (open catalog: `login-succeeded`, `login-failed`, `login-locked`, `session-revoked`, `token-refresh-failed`), `userId` (if known), `source` (client id and IP address), `details` (codes only, ADR-0017).
10. Keycloak login events are pulled from the Keycloak events API every 10 s _(initial)_, deduplicated by Keycloak event id. Keycloak keeps events for 7 days, so an `identity` outage shorter than that loses nothing.
11. Authorization rejections are written by `libs/authorization` in every service as one structured log record per rejection, category `Security`, with time, user, source, capability, and `reasonCode`, exported through OpenTelemetry. They are not bus events.
12. No credential, token, or session secret is ever stored in the table or written to any log (NFR-602). `GET /v1/security-events` requires `audit.view`.

### Recovery

13. FR-118 (Early) and SRS OQ-S7 are deferred to the sprint that schedules FR-118; DD-8 stays open. Until then the administrator reset (FR-117) is the only recovery path. Keycloak's "forgot password" link is disabled in the theme.

## Consequences

- New contracts: ICD-005 (`identity.v1.yaml`, `bus-identity.v1.yaml`, stream `IDENTITY`).
- New repository content: `services/identity`, `deploy/keycloak/realm-sar.json` (realm as code), `deploy/keycloak/themes/sar`.
- `libs/authorization` gains a `Security` log category and the identity read model (ICD-005 §3).
- A registered user who never calls `identity` is invisible to services for at most one reconciliation period. This has no functional effect: such a user has no capabilities anyway until an administrator assigns them.
- Revisit triggers: a second organization (multi-tenant realms), a requirement for the security log in the C2 (a screen over `GET /v1/security-events`), or a need for a rejection count that the log backend cannot answer.
