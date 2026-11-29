# ICD-006: Subject Vault API and Events

| Field     | Value                                                                                                                                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Version   | Draft v0.1 (Sprint 5)                                                                                                                                                                                                               |
| Date      | 2026-11-27                                                                                                                                                                                                                          |
| Provider  | `subject-vault`                                                                                                                                                                                                                     |
| Consumers | API: C2 web (through the edge gateway). Bus events: `operations` (event log)                                                                                                                                                        |
| Spec      | `contracts/openapi/subject-vault.v1.yaml` (API); `contracts/asyncapi/bus-subject-vault.v1.yaml` (events); shared schemas in `contracts/schemas/subject-vault.schema.json`                                                           |
| Related   | ADR-0002, ADR-0003, ADR-0013, ADR-0015, ADR-0016, ADR-0021, ADR-0022, ADR-0023; ICD-004 v0.4 §1.10, §2.4, §2.7; ICD-005 §1.8, §1.9, §3; FR-208 AC 1, FR-209 AC 2, FR-214 AC 1, FR-1001, FR-1006, FR-1007, FR-1011; NFR-701, NFR-702 |

### Change Log

| Version | Date       | Change                           |
| ------- | ---------- | -------------------------------- |
| 0.1     | 2026-11-27 | First draft (Sprint 5 planning). |

Common conventions (time, catalogs, errors, classification, authentication) follow the ICD README. Req. column rule: a field that is not marked optional is required.

---

## 1. API

### 1.1 Endpoints

All endpoints require a bearer access token (ADR-0007). Capabilities with qualifier E are evaluated against the mode of the subject's incident, from the vault's read model (ADR-0022 rule 4).

| Method and path                                                | Capability                 | Purpose                                            | SRS                            |
| -------------------------------------------------------------- | -------------------------- | -------------------------------------------------- | ------------------------------ |
| `GET /v1/subjects/{subjectId}/sensitive`                       | `subjects.sensitive.view`  | Read the sensitive fields; writes an access record | FR-1001, FR-1006, FR-1007 AC 1 |
| `PUT /v1/subjects/{subjectId}/sensitive`                       | `subjects.manage`          | Replace the sensitive fields                       | FR-208 AC 1, FR-209            |
| `GET /v1/subjects/{subjectId}/sensitive-access?cursor=&limit=` | `subjects.sensitive.audit` | Access record of one subject, newest first         | FR-1007                        |

Responses that carry sensitive fields have `Cache-Control: no-store` (ADR-0022 rule 9).

### 1.2 `SensitiveSubjectData`

| Field                 | Type                      | Req.     | Class | Description                                  |
| --------------------- | ------------------------- | -------- | ----- | -------------------------------------------- |
| `subjectId`           | uuid                      | Yes      | Int   |                                              |
| `incidentId`          | uuid                      | Yes      | Int   |                                              |
| `sensitiveBackground` | string (≤ 4000)           | Optional | Sens  | Medical and mental background (FR-208 AC 1). |
| `contacts`            | array of `Contact` (≤ 10) | Yes      | Sens  | May be empty.                                |
| `version`             | int                       | Yes      | Int   | ADR-0015; 0 when nothing was stored yet.     |
| `updatedAt`           | time                      | Optional | Int   |                                              |
| `updatedBy`           | string                    | Optional | Int   | Actor identifier (ICD-005 §1.8).             |

`Contact`: `{ name (1–100), relation? (≤ 100), phone? (E.164), notes? (≤ 1000) }`, every field Sensitive.

A subject whose sensitive fields were never written returns `200` with `contacts = []`, no `sensitiveBackground`, and `version = 0`.

### 1.3 `PUT /v1/subjects/{subjectId}/sensitive`

Request: `{ sensitiveBackground?, contacts, expectedVersion }` (`expectedVersion = 0` for the first write). The request replaces both fields. Processing:

1. The subject must be in the read model; if it is not, the vault waits up to 2 s for it (ADR-0022 rule 5), then answers `404 subject.not-found`.
2. The incident must be open (`422 incident.not-open`, FR-214 AC 1).
3. The change and the `sensitive-fields-changed` event (§2.2) are committed in one transaction (outbox, ADR-0003). `changedFields` lists the fields whose value differs from the stored one; a request that changes nothing stores nothing, publishes nothing, and returns the current state.

Response `200`: `SensitiveWriteResult` = `{ subjectId, incidentId, version, updatedAt, updatedBy }`, without the values, so that a write never serves as a read: reading needs `subjects.sensitive.view` and always writes an access record (FR-1006, FR-1007).

### 1.4 `GET /v1/subjects/{subjectId}/sensitive`

Same catch-up rule as §1.3 step 1. On success, one `SensitiveAccessRecord` is appended in the same request (FR-1007 AC 1). Reads are allowed on closed incidents (FR-1011). Response `200`: `SensitiveSubjectData`.

### 1.5 `SensitiveAccessRecord`

| Field        | Type   | Req. | Class | Description                     |
| ------------ | ------ | ---- | ----- | ------------------------------- |
| `recordId`   | uuid   | Yes  | Int   |                                 |
| `subjectId`  | uuid   | Yes  | Int   |                                 |
| `incidentId` | uuid   | Yes  | Int   |                                 |
| `actor`      | string | Yes  | Int   | Actor identifier of the reader. |
| `time`       | time   | Yes  | Int   |                                 |

Append-only: no endpoint changes or deletes records, and the runtime database role cannot (ADR-0023, FR-1007 AC 2). Response of the list endpoint: `{ items: [SensitiveAccessRecord], nextCursor? }`, `limit` 1–200, default 50.

### 1.6 Errors

| Status       | `reasonCode`                                                           | Meaning                                                           |
| ------------ | ---------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `400`        | `request.schema-invalid`                                               |                                                                   |
| `401`, `403` | `auth.unauthenticated`, `auth.capability-missing`, `auth.user-blocked` | ICD-005 §1.9.                                                     |
| `404`        | `subject.not-found`                                                    | Unknown after the catch-up wait.                                  |
| `409`        | `concurrency.version-conflict`                                         | ADR-0015 rule 3, with `currentVersion`, `changedAt`, `changedBy`. |
| `422`        | `incident.not-open`                                                    | Write on a closed incident.                                       |

---

## 2. Bus Events

### 2.1 Envelope, Stream, and Delivery

Envelope and delivery as in ICD-003 §1 (CloudEvents attribute model, `Nats-Msg-Id` = `id`, transactional outbox, at-least-once, consumers idempotent by `id`). `source` = `subject-vault`. `incidentid` is always present.

| JetStream stream | Subjects              | Retention (initial)                                   |
| ---------------- | --------------------- | ----------------------------------------------------- |
| `SUBJECT_VAULT`  | `sar.subject-vault.>` | Limits-based, max age 30 days (same as `OPERATIONS`). |

Subject pattern: `sar.subject-vault.<event-name>.<incidentId>`.

### 2.2 `sar.subject-vault.sensitive-fields-changed.v1`

Published on every write that changed at least one field. **Carries no value of a sensitive field** (ADR-0022 rule 7; a contract check rejects any Sensitive property in this schema). Consumer: `operations` (log entry `subject-sensitive-fields-changed`, ICD-004 §2.7).

| Field           | Type           | Req. | Class | Description                                       |
| --------------- | -------------- | ---- | ----- | ------------------------------------------------- |
| `subjectId`     | uuid           | Yes  | Int   |                                                   |
| `incidentId`    | uuid           | Yes  | Int   |                                                   |
| `changedFields` | string[] (≥ 1) | Yes  | Int   | `sensitiveBackground`, `contacts` (open catalog). |
| `actor`         | string         | Yes  | Int   | Actor identifier.                                 |
| `occurredAt`    | time           | Yes  | Int   | Commit time.                                      |
| `version`       | int            | Yes  | Int   | New `version` of the sensitive data.              |

### 2.3 Consumed Events

| Event                                               | Use                                                                                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sar.operations.incident-updated.v1` (ICD-004 §2.2) | Incident mode (qualifier E), state, `closedAt`.                                                                                                              |
| `sar.operations.subject-upserted.v1` (ICD-004 §2.4) | Subject existence and `subjectId` → `incidentId`. Only `subjectId`, `incidentId`, and `version` are stored; the vault stores no non-sensitive subject field. |
| `sar.identity.*` (ICD-005 §2)                       | Identity read model through `libs/authorization`.                                                                                                            |

---

## 3. Open Points

| #         | Point                                                                                                              | Resolution plan                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| ICD6-OP-1 | Retention and pseudonymization of sensitive fields and access records.                                             | DD-16, after legal review (OQ-S4); kept indefinitely until then (synthetic data only, CON-SRS-1). |
| ICD6-OP-2 | Field devices never call the vault in MVP (FR-1001: sensitive fields only for C2 Operator and Incident Commander). | Revisit if the tier mapping is changed to grant a field role `subjects.sensitive.view`.           |
