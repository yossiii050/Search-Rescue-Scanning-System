# ICD-005: Identity API and Events

| Field     | Value                                                                                                                                                                                                                                    |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Version   | Draft v0.2 (Sprint 5 planning)                                                                                                                                                                                                           |
| Date      | 2026-11-27                                                                                                                                                                                                                               |
| Provider  | `identity`                                                                                                                                                                                                                               |
| Consumers | API: C2 web (through the edge gateway), later the mobile app; demo tooling. Bus events: every service that checks capabilities (`operations`, `telemetry`, `coverage`, `realtime-gateway`, `subject-vault`) through `libs/authorization` |
| Spec      | `contracts/openapi/identity.v1.yaml` (API); `contracts/asyncapi/bus-identity.v1.yaml` (events); shared schemas in `contracts/schemas/identity.schema.json`                                                                               |
| Related   | ADR-0003, ADR-0004, ADR-0007, ADR-0013, ADR-0015, ADR-0017, ADR-0019; FR-101, FR-104–117, FR-119, FR-1003; NFR-104, NFR-602–605; SRS Appendix A                                                                                          |

### Change Log

| Version | Date       | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1     | 2026-11-26 | First draft (Sprint 4 planning).                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 0.2     | 2026-11-27 | Sprint 5 planning (no wire change except an optional Problem Details field): security event kinds and reason codes listed (§1.6, resolves OQ-033); `/v1/me` for service clients and incomplete accounts (§1.9, resolves OQ-030); `roles.last-admin` also on block (§1.9, resolves OQ-031); `auth.capability-missing` covers scope failures with optional `requiredScope`, and every service emits the §1.9 codes (resolves OQ-027); `realtime-gateway` service client and `subject-vault` consumer (§3). |

Common conventions (time, catalogs, errors, classification, authentication) follow the ICD README. Req. column rule: a field that is not marked optional is required.

---

## 1. API

### 1.1 Endpoints

All endpoints require a bearer access token (ADR-0007). Mutating endpoints use optimistic concurrency with `expectedVersion` (ADR-0015).

| Method and path                                                  | Capability                                      | Purpose                                                                                        | SRS                                |
| ---------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------- |
| `GET /v1/me`                                                     | authenticated (no capability)                   | Own profile and effective capabilities; provisions the profile on first call (ADR-0019 rule 2) | FR-101, FR-105 AC 4, FR-116 (view) |
| `GET /v1/users?query=&status=&cursor=&limit=`                    | `users.view`                                    | Search by display name or phone (substring, case-insensitive)                                  | FR-114                             |
| `GET /v1/users/{userId}`                                         | `users.view`                                    | One user                                                                                       | FR-114                             |
| `PUT /v1/users/{userId}/roles`                                   | `users.roles.manage`                            | Replace the set of global roles                                                                | FR-108                             |
| `PUT /v1/users/{userId}/qualifications`                          | `users.qualifications.manage`                   | Replace the set of qualification tags                                                          | FR-110                             |
| `POST /v1/users/{userId}/block`                                  | `users.block`                                   | Block                                                                                          | FR-113                             |
| `POST /v1/users/{userId}/unblock`                                | `users.block`                                   | Unblock                                                                                        | FR-113 AC 5                        |
| `POST /v1/users/{userId}/credential-reset`                       | `users.credentials.reset`                       | Force a credential reset                                                                       | FR-117                             |
| `GET /v1/qualifications`                                         | `users.view` or `qualifications.catalog.manage` | Catalog                                                                                        | FR-109                             |
| `POST /v1/qualifications`                                        | `qualifications.catalog.manage`                 | Add a tag                                                                                      | FR-109 AC 2                        |
| `GET /v1/audit?actorId=&targetId=&from=&to=&cursor=&limit=`      | `audit.view`                                    | Administrative audit trail                                                                     | FR-115                             |
| `GET /v1/security-events?userId=&kind=&from=&to=&cursor=&limit=` | `audit.view`                                    | Security event log                                                                             | NFR-605                            |

There is no endpoint that edits or deletes an audit entry or a security event (FR-115 AC 2). There is no endpoint that edits capability bundles (FR-106 AC 4).

### 1.2 `User`

| Field               | Type                 | Req.     | Class | Description                                                                                                   |
| ------------------- | -------------------- | -------- | ----- | ------------------------------------------------------------------------------------------------------------- |
| `userId`            | uuid                 | Yes      | Int   | Keycloak `sub`.                                                                                               |
| `displayName`       | string               | Yes      | Pers  |                                                                                                               |
| `phone`             | string               | Yes      | Pers  | E.164.                                                                                                        |
| `status`            | string               | Yes      | Int   | `active` or `blocked`.                                                                                        |
| `globalRoles`       | string[]             | Yes      | Int   | Role codes: `system-administrator`, `incident-commander`, `c2-operator`, `exercise-controller` (FR-106 AC 1). |
| `qualifications`    | `QualificationRef[]` | Yes      | Sens  | Tags held. Sensitive tags are omitted unless the caller is entitled (§1.7).                                   |
| `trustLevel`        | string               | Yes      | Int   | `casual`, `trained`, `tl-qualified` (derived, FR-111).                                                        |
| `currentIncidentId` | uuid                 | Optional | Int   | Absent until participation by real users exists (Sprint 6+).                                                  |
| `version`           | int                  | Yes      | Int   | ADR-0015.                                                                                                     |
| `createdAt`         | Time                 | Yes      | Int   |                                                                                                               |
| `updatedAt`         | Time                 | Yes      | Int   |                                                                                                               |

`QualificationRef`: `code` (string, Sens), `sensitive` (boolean, Int). The code is Sensitive here because a tag held by a person is sensitive in that context (high-water mark check, S4-01); in the catalog (`QualificationTag`) it is Int. The container is Sensitive by the high-water mark because a sensitive tag's presence on a person is itself sensitive.

### 1.3 `GET /v1/me` response `Me`

| Field                 | Type                | Req. | Class | Description                                                                             |
| --------------------- | ------------------- | ---- | ----- | --------------------------------------------------------------------------------------- |
| `user`                | `User`              | Yes  | Sens  | Own profile, including own sensitive tags (FR-116 AC 1, FR-1003).                       |
| `capabilities`        | `CapabilityGrant[]` | Yes  | Int   | Effective capabilities for UI gating only (ADR-0013 rule 5); never enforced by clients. |
| `capabilitiesVersion` | string              | Yes  | Int   | Opaque; changes whenever `capabilities` changes. Clients poll and compare.              |

`CapabilityGrant`: `capability` (string, Int), `scope` (string, Int): `all`, `exercise-only` (qualifier E), or `own-team` (qualifier T, unused until Sprint 6).

### 1.4 Requests

| Request                          | Fields                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `ReplaceRolesRequest`            | `roles` (string[], Int), `expectedVersion` (int, Int)                                                  |
| `ReplaceQualificationsRequest`   | `codes` (string[], Int), `expectedVersion` (int, Int)                                                  |
| `BlockRequest`, `UnblockRequest` | `expectedVersion` (int, Int)                                                                           |
| `CredentialResetRequest`         | `temporaryPassword` (string, Sens, write-only, never returned or logged), `expectedVersion` (int, Int) |
| `CreateQualificationRequest`     | `code` (kebab-case string, Int), `sensitive` (boolean, Int)                                            |

### 1.5 `AuditEntry`

| Field          | Type   | Req.     | Class | Description                                                                                                                            |
| -------------- | ------ | -------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `entryId`      | uuid   | Yes      | Int   |                                                                                                                                        |
| `time`         | Time   | Yes      | Int   | Commit time.                                                                                                                           |
| `actor`        | string | Yes      | Int   | Actor identifier (§1.8).                                                                                                               |
| `action`       | string | Yes      | Int   | `roles.changed`, `qualifications.changed`, `user.blocked`, `user.unblocked`, `credentials.reset`, `catalog.tag-added`, `admin.seeded`. |
| `targetUserId` | uuid   | Optional | Int   | Absent for catalog changes.                                                                                                            |
| `oldValue`     | object | Optional | Sens  | Previous value of what changed (roles, tag codes, status). Never a credential.                                                         |
| `newValue`     | object | Optional | Sens  | New value.                                                                                                                             |

### 1.6 `SecurityEvent`

| Field           | Type   | Req.     | Class | Description                                                  |
| --------------- | ------ | -------- | ----- | ------------------------------------------------------------ |
| `eventId`       | uuid   | Yes      | Int   |                                                              |
| `time`          | Time   | Yes      | Int   |                                                              |
| `kind`          | string | Yes      | Int   | ADR-0019 rule 9. Catalog below.                              |
| `userId`        | uuid   | Optional | Int   | When known.                                                  |
| `clientId`      | string | Optional | Int   |                                                              |
| `sourceAddress` | string | Optional | Pers  | Client IP address.                                           |
| `reasonCode`    | string | Optional | Int   | For failures (Keycloak error code mapped to a catalog code). |

Catalogs (open; v0.2, OQ-033). The C2 has Hebrew and English text for every code (`packages/i18n`).

| Field        | Codes                                                                                                                                                                            |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`       | `login-succeeded`, `login-failed`, `login-locked`, `session-revoked`, `token-refresh-failed`                                                                                     |
| `reasonCode` | `login.invalid-credentials`, `login.user-disabled`, `login.user-locked`, `login.invalid-client`, `login.rejected`, `token.refresh-rejected`, `user.blocked`, `credentials.reset` |

### 1.7 Visibility of Sensitive Tags (FR-1003)

A qualification flagged `sensitive` is returned only when the caller holds `users.view` (System Administrator), holds `c2.view` (a C2 role), or is the user who holds it. Otherwise the tag is omitted from `qualifications` (not masked). Non-sensitive tags are always returned to callers that may see the user.

### 1.8 Actor Identifiers

Used in `AuditEntry.actor`, and in `changedBy` of every API (ICD-004 v0.3 §1.4): the token `sub` for a user; `client:<clientId>` for a service client using client credentials (for example `client:simulator`); `system` for actions `identity` takes itself (seeding, reconciliation).

### 1.9 Errors

| Status | `reasonCode`                                                                      | Meaning                                                                                                                                                                                                                                        |
| ------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `401`  | `auth.unauthenticated`                                                            | Missing, invalid, or expired token.                                                                                                                                                                                                            |
| `403`  | `auth.capability-missing`                                                         | Problem Details include `capability`, and `requiredScope` (`exercise`, later `own-team`) when the caller holds the capability only with a scope that the target does not satisfy (v0.2; replaces the former `capability.scope-not-satisfied`). |
| `403`  | `auth.user-blocked`                                                               | Caller is blocked.                                                                                                                                                                                                                             |
| `404`  | `user.not-found`                                                                  | Also returned by `GET /v1/me` for a service-client token and for an account without a valid display name or E.164 phone; nothing is provisioned (v0.2, OQ-030).                                                                                |
| `409`  | `concurrency.version-conflict`                                                    | ADR-0015 rule 3, with `currentVersion`, `changedAt`, `changedBy`.                                                                                                                                                                              |
| `409`  | `roles.last-admin`                                                                | The change would leave no active System Administrator (FR-108 AC 3): a role change, or a block of the last active System Administrator (v0.2, OQ-031).                                                                                         |
| `422`  | `roles.unknown-code`, `qualifications.unknown-code`, `qualifications.code-exists` | Problem Details include `field` and `value`.                                                                                                                                                                                                   |
| `503`  | `identity.keycloak-unavailable`                                                   | A mutation needs Keycloak and Keycloak is down; nothing was changed.                                                                                                                                                                           |

The same `401` and `403` codes are used by every service (`libs/authorization`). Former codes `auth.token-invalid`, `capability.missing`, and `capability.scope-not-satisfied` are no longer emitted (v0.2, OQ-027).

---

## 2. Bus Events

### 2.1 Envelope, Stream, and Delivery

Envelope and delivery as in ICD-003 §1 (CloudEvents attribute model, `Nats-Msg-Id` = `id`, transactional outbox, at-least-once, consumers idempotent by `id`). `source` = `identity`. No `incidentid`.

| JetStream stream | Subjects         | Retention (initial)                                                                                                                                                              |
| ---------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IDENTITY`       | `sar.identity.>` | Limits-based, **no max age**, max messages per subject 1 (`sar.identity.user.<userId>` keeps only the latest state). A consumer rebuilds its read model by replaying the stream. |

Subjects: `sar.identity.user.<userId>` for user events, `sar.identity.catalog` for catalog events.

**Self-contained events.** Every user event carries the user's full current authorization state (`UserAuthState`, §2.2) with `version`. A consumer keeps the highest `version` per user and never needs earlier events.

### 2.2 `UserAuthState`

| Field                | Type     | Req. | Class | Description                                                                                                   |
| -------------------- | -------- | ---- | ----- | ------------------------------------------------------------------------------------------------------------- |
| `userId`             | uuid     | Yes  | Int   |                                                                                                               |
| `version`            | int      | Yes  | Int   | Same as `User.version`.                                                                                       |
| `status`             | string   | Yes  | Int   | `active` or `blocked`.                                                                                        |
| `globalRoles`        | string[] | Yes  | Int   |                                                                                                               |
| `qualificationCodes` | string[] | Yes  | Sens  | Including sensitive codes: services need them to derive trust level. Never forwarded to clients by consumers. |
| `trustLevel`         | string   | Yes  | Int   |                                                                                                               |
| `displayName`        | string   | Yes  | Pers  | So that services can resolve actor names in their own views without calling `identity`.                       |

### 2.3 Event Types

| Type (`type` attribute)                         | Subject                      | Data                                                                                                                                 | When                                                                           |
| ----------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `sar.identity.user-provisioned.v1`              | `sar.identity.user.<userId>` | `UserAuthState`                                                                                                                      | Profile created (ADR-0019 rules 2, 3, 6).                                      |
| `sar.identity.user-roles-changed.v1`            | same                         | `UserAuthState`                                                                                                                      | FR-108.                                                                        |
| `sar.identity.user-qualifications-changed.v1`   | same                         | `UserAuthState` plus `tlQualifiedRevokedWhileAppointed` (boolean, optional, Int; always false until appointments exist, FR-110 AC 2) | FR-110.                                                                        |
| `sar.identity.user-blocked.v1`                  | same                         | `UserAuthState`                                                                                                                      | FR-113. `realtime-gateway` closes the user's connections on receipt.           |
| `sar.identity.user-unblocked.v1`                | same                         | `UserAuthState`                                                                                                                      | FR-113 AC 5.                                                                   |
| `sar.identity.user-profile-changed.v1`          | same                         | `UserAuthState`                                                                                                                      | Display name change (FR-116, Early; defined now, published when FR-116 lands). |
| `sar.identity.qualification-catalog-changed.v1` | `sar.identity.catalog`       | `{ tags: [{ code, sensitive }], version }`                                                                                           | FR-109.                                                                        |

Because the stream keeps one message per subject, consumers must treat every type on a user subject the same way: replace their copy of `UserAuthState` when `version` is higher.

---

## 3. Identity Read Model in Consuming Services

Implemented once in `libs/authorization`; each service stores it in its own database (ADR-0002: no service reads another's database).

1. Consumer of `IDENTITY` with a durable name per service instance identity (same scheme as OQ-018). Idempotent by event `id` and `version`.
2. Effective capabilities (FR-107) = union of the bundles of `globalRoles`, the bundle of `trustLevel`, and active incident-scoped appointments (none until Sprint 6). Bundles come from service configuration generated from SRS Appendix A (one shared file in `libs/authorization`, checked by a test against the Appendix table).
3. Qualifier E: the capability applies only to incidents whose `mode` is `exercise` (each service already holds incident mode in its operations read model; a service without incident context applies E capabilities only to non-incident operations, of which there are none in v1). Qualifier T: own-team scope, evaluated from appointments once they exist.
4. A `sub` missing from the read model, or with `status = blocked`, has no capabilities.
5. Service clients (`client:<clientId>`) get capabilities from configuration (for example `simulator`: `simulation.manage`, `incidents.create` scoped E, `incidents.settings.edit` scoped E; `realtime-gateway`: `incidents.view`, for the incident lookup of ICD-002 §2.2 rule 3, v0.2), never from the read model. Each service client is a confidential client in realm `sar` with a secret from `.env`.
6. NFR-104 budget for permission, role, and block changes (10 s p95): outbox publish ≤ 1 s, consumer apply ≤ 1 s; the remaining budget covers client polling of `/v1/me` (5 s) in the C2.

## 4. Open Points

| #         | Point                                                          | Resolution plan                                                                               |
| --------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| ICD5-OP-1 | `GET /v1/users` search by phone substring on a Personal field. | Acceptable for one organization; revisit with the data-protection epic (E13).                 |
| ICD5-OP-2 | Security event log retention.                                  | With DD-16 (retention policy); until then kept indefinitely (synthetic data only, CON-SRS-1). |
