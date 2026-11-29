# ADR-0022: Subject Data Split and Photo Storage

| Field   | Value                                                                                                                                                                                                                       |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted** (decided by the architect on the Product Owner's delegation, Sprint 5 planning, 2026-11-27)                                                                                                                    |
| Date    | 2026-11-27                                                                                                                                                                                                                  |
| Decider | Yossi (Product Owner), delegated to the architect                                                                                                                                                                           |
| Related | ADR-0002, ADR-0003, ADR-0006, ADR-0013, ADR-0016, ADR-0021, ADR-0023; ICD-004 v0.4, ICD-006 v0.1; FR-208, FR-209, FR-210, FR-214, FR-705, FR-1001, FR-1006, FR-1007, FR-1011; NFR-701, NFR-702; architecture §6.2, §6.6, §9 |

## Context

- ADR-0016 splits a subject: non-sensitive fields in `operations`, sensitive fields (sensitive background, contacts) in `subject-vault`, joined by subject ID. FR-1006 AC 1: a user with full access to telemetry and tasks but without `subjects.sensitive.view` must not obtain sensitive fields through any interface.
- ADR-0016 does not say how the C2 writes and reads sensitive fields, how `subject-vault` knows that a subject exists and which incident (mode, open or closed) it belongs to, or how FR-209 AC 2 (log the changed field names, not the values) is met.
- FR-208 includes a photo. FR-1001 places the photo in the Casual tier, so it is not sensitive, but it is personal data, and phone photos carry metadata (EXIF, often GPS coordinates of where the photo was taken).
- FR-1007 (Early) asks for an append-only record of every view of sensitive fields.
- Zero budget, solo developer; Docker Compose is the deployment (ADR-0012). FR-208 AC 3: at least 5 subjects per incident.

## Options

**Sensitive data path**

| Option                                                                                                                                                              | Pros                                                                  | Cons                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| A. The C2 reads and writes sensitive fields directly at `subject-vault` (through the edge gateway); the vault learns subjects and incidents from `sar.operations.*` | `operations` never handles sensitive values; separation is structural | Eventual consistency between creating a subject and writing its sensitive fields                                                      |
| B. `operations` proxies all subject calls to the vault                                                                                                              | One API for the C2; synchronous consistency                           | Sensitive values pass through `operations` (memory, logs, request tracing), weakening FR-1006; synchronous coupling (ADR-0002 rule 2) |

**Photo storage**

| Option                                                                                   | Pros                                                                               | Cons                                                               |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| A. PostgreSQL `bytea` in the `operations` database, separate table, behind `IPhotoStore` | No new infrastructure; transactional with the subject; backed up with the database | Database size grows with photos (bounded: a few per incident)      |
| B. S3-compatible object store in Compose                                                 | Standard for blobs; scales                                                         | New service, credentials, license review, backup of a second store |
| C. Files on a Docker volume                                                              | Simple                                                                             | No transactions, separate backup, path handling                    |

## Decision

**Sensitive data path: Option A. Photo storage: Option A.**

### Subject split

1. `operations` owns the subject aggregate: `subjectId`, `incidentId`, `displayLabel` (required, "Unknown" allowed), name, age, general description, clothing, equipment, circumstances of disappearance, photo reference, resolution (`outcome`, `outcomeText`, `resolvedAt`), `version`. It publishes `sar.operations.subject-upserted.v1` with the non-sensitive state (ICD-004 v0.4).
2. `subject-vault` owns `sensitiveBackground` and `contacts` per `subjectId`, with their own `version` (ADR-0015). No other service stores them, and no event carries them.
3. The C2 calls `GET`/`PUT /v1/subjects/{subjectId}/sensitive` on `subject-vault` through the edge gateway (ICD-006). Reads require `subjects.sensitive.view`, writes `subjects.manage`; both are scoped by the incident mode (qualifier E, ICD-005 §3).
4. `subject-vault` keeps a read model of incidents (mode, state, `closedAt`) and subjects (`subjectId` → `incidentId`) from `sar.operations.incident-updated.v1` and `sar.operations.subject-upserted.v1`, through `libs/messaging` like every consumer. It also consumes `IDENTITY` through `libs/authorization`.
5. **Catch-up.** A request for a `subjectId` the read model does not know yet waits up to 2 s for it, polling the read model, and then fails with `404 subject.not-found`. The C2 retries once after a `404` on a subject it has just created.
6. **Closed incident.** Writes to a subject of a closed incident are rejected with `422 incident.not-open` (FR-214 AC 1); reads stay available to authorized users (FR-1011).
7. **Log without values.** Every successful write publishes `sar.subject-vault.sensitive-fields-changed.v1` with `subjectId`, `incidentId`, `changedFields` (names), `actor`, and time, never values. `operations` appends the FR-209 AC 2 log entry from it (ADR-0021 rule 7).
8. **Access record (FR-1007).** Every successful read of sensitive fields appends one record (`userId`, `subjectId`, `incidentId`, time) in the same request. Records are append-only (triggers and runtime role, ADR-0023) and readable with `subjects.sensitive.audit`.
9. Responses that carry sensitive fields are sent with `Cache-Control: no-store`. The C2 keeps them only while the panel is open (sprint-05 S5-16).

### Visibility tiers (FR-1001)

10. The field-to-tier mapping is configuration in `operations` (initial mapping of FR-1001). Tier capabilities: `subjects.view.basic` (photo, first name, age, general description, display label, resolution), `subjects.view.extended` (also clothing, equipment, circumstances). `operations` builds every API response and snapshot at the caller's tier (every C2 role holds `subjects.view.extended`); bus events, which go only to services, carry the extended tier, and `realtime-gateway` forwards them only to C2 connections. Field devices (Sprint 8) receive the tier of the user. A subject's `resolution` (outcome) is returned only to holders of `c2.view` (A-SRS-18, FR-809).

### Photo

11. One photo per subject, stored by `operations` behind `IPhotoStore`; implementation in MVP: a `subject_photos` table (`bytea`) in the `operations` database.
12. Upload: `PUT /v1/subjects/{subjectId}/photo` with the raw image body, `image/jpeg`, `image/png`, or `image/webp`, at most 5 MB (`413 photo.too-large`, `415 photo.unsupported-type`, `422 photo.undecodable`). The service decodes and re-encodes the image as JPEG (quality 85), scaled to at most 1024 px on the long side, which drops all metadata (EXIF, XMP, ICC); orientation is applied before re-encoding. Library: SkiaSharp (MIT).
13. Download: `GET /v1/subjects/{subjectId}/photo` with `subjects.view.basic`, `Cache-Control: private, max-age=300`, `ETag` = photo version. A photo can be replaced or removed (`DELETE`) while the incident is open (FR-209); a closed incident is read-only (FR-214 AC 1), so its photos stay (FR-1011).
14. The photo is classified Personal.

## Consequences

- New service `services/subject-vault` with its own database and runtime role (ADR-0023), routes in the edge gateway, and ICD-006.
- `operations` gains the `Subject` module and the photo store; the SkiaSharp native assets must be in the Linux container image.
- The C2 uses two services for one subject; the sensitive section is loaded only on demand and only for holders of `subjects.sensitive.view`.
- A future object store replaces `IPhotoStore` without contract changes. Revisit if photos per incident exceed 50 or the `operations` database exceeds 5 GB.
- Knowledge prerequisite: image metadata and privacy (sprint-05 K-3).
