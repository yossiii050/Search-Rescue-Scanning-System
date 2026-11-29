# ADR-0007: Identity and Authentication: Self-Hosted Keycloak, Domain-Owned Authorization

| Field   | Value                                                                                                                                         |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted**                                                                                                                                  |
| Date    | 2026-11-25                                                                                                                                    |
| Decider | Yossi (Product Owner)                                                                                                                         |
| Related | ADR-0002, ADR-0003; research conclusions (no public-cloud lock-in); FR-101–119, FR-305, FR-1001–1005; NFR-104, NFR-601–605, NFR-902, NFR-1001 |

## Context

- Self-registration with display name and phone (FR-101); login (FR-102); initial administrator from configuration (FR-104).
- Capability-based authorization with global roles, trust levels derived from qualifications, and incident-scoped appointments (FR-105–112).
- Role and qualification changes take effect on the next action, without re-login (FR-108, FR-110), within 10 s (NFR-104).
- Global block ends active sessions within 10 s (FR-113); administrator credential reset (FR-117); self-service recovery (FR-118, Early).
- Credential protection (NFR-602), session lifetime rules (NFR-603), login throttling (NFR-604), security event log (NFR-605).
- Hebrew and English with RTL (NFR-1001). Self-hostable; future police adoption implies on-prem.

## Options

| Option                                              | Pros                                                                                                                                                                                             | Cons                                                                                                                                              |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Self-hosted Keycloak                             | Mature open-source IdP (Apache 2.0); full OIDC; brute-force protection, password hashing, security events, session revocation, admin console, localization and themes; less security code to own | Java, relatively heavy container (~0.5–1 GB RAM); login through the system browser (ASWebAuthenticationSession / Custom Tabs) with a custom theme |
| B. In-house: ASP.NET Core Identity + OpenIddict     | Pure .NET; full control; lighter; native login screens                                                                                                                                           | All login security is owned in-house (throttling, reset, lockout, token handling); more code and risk                                             |
| C. Managed IdP (Auth0, Entra External ID, Firebase) | Least work                                                                                                                                                                                       | Cloud lock-in, contrary to the research conclusions; free-tier limits; data residency                                                             |

## Decision

**Option A, with authorization owned by the domain.**

### Authentication (Keycloak)

1. Keycloak answers only "who is this user". It is self-hosted and runs in Docker Compose.
2. Flows:
   - C2 web and mobile: **OIDC Authorization Code + PKCE**.
   - Simulator and service-to-service calls: **client credentials**.
3. Access tokens are short-lived (initially 5 minutes). Refresh tokens are revocable. Mobile refresh-token lifetime allows a scanning participant's session to stay valid for at least 24 hours (NFR-603 AC 2). C2 idle timeout is 8 hours (NFR-603 AC 1).
4. Keycloak provides password hashing (NFR-602), brute-force protection (NFR-604), and login events, which feed the security event log (NFR-605).
5. Login and registration pages use a custom Keycloak theme matching the product look, in Hebrew and English with RTL (NFR-1001).

### Authorization (domain)

6. Tokens carry identity (`sub`) only. Roles, qualifications, capability bundles, and appointments are **not** stored in Keycloak.
7. The `identity` service owns user profiles, global roles, qualifications and their catalog, the user administration view (FR-114), and the administrative audit trail (FR-115). It wraps the Keycloak admin API for account operations (registration completion, credential reset FR-117, enable/disable).
8. `operations` owns incident-scoped appointments (FR-112).
9. Capability bundles are defined in configuration (FR-106). Every service computes **effective capabilities** (FR-107) from a local read model updated by events (`UserRolesChanged`, `UserQualificationsChanged`, `AppointmentChanged`), so changes apply on the next action within NFR-104, without re-login.
10. Every protected endpoint checks the required capability server-side (FR-105 AC 3).

### Global block (FR-113)

11. Blocking disables the user in Keycloak, revokes their sessions and refresh tokens, and publishes `UserBlocked`. All services reject the user immediately on receipt, and `realtime-gateway` closes their connections. The short access-token lifetime bounds the window even if an event is delayed.

### Initial administrator (FR-104)

12. The first administrator is seeded from deployment configuration into both Keycloak and `identity`.

## Consequences

- Keycloak (with its own PostgreSQL database) is part of Docker Compose from the sprint that introduces login.
- The `identity` service is a thin domain service, not a credential store.
- Until login is introduced, Sprint 1 services run with a development authentication scheme limited to local environments.
- **Open SRS issue (non-blocking):** FR-118 (self-service recovery, Early) needs a recovery channel. SMS has a cost (CON-2) and FR-101 has no email field. A proposed SRS change (optional email at registration) will be raised when FR-118 is scheduled.
- Knowledge prerequisite: OIDC/OAuth 2.0 flows (PKCE, refresh tokens), Keycloak realm configuration.
