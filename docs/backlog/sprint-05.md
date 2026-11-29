# Sprint 5: Incident Management, Subjects, and Event Log

| Field   | Value                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Version | v1.0 (D1–D10 and the open questions of §3.2 decided by the architect on the Product Owner's delegation, 2026-11-27)                                                                                                                                                                                                                                                                                                      |
| Date    | 2026-11-27                                                                                                                                                                                                                                                                                                                                                                                                               |
| Related | `docs/backlog/epics.md` §3 (E7, E11), `docs/backlog/sprint-04.md`, `docs/open-questions.md` (OQ-027 to OQ-035), ADR-0002, ADR-0003, ADR-0013, ADR-0015, ADR-0016, ADR-0017, ADR-0018; ADR-0021, ADR-0022, ADR-0023 (new); ICD-002 v0.6, ICD-004 v0.4, ICD-005 v0.2, ICD-006 v0.1 (new); FR-201–217, FR-707 (subset), FR-710 (subset), FR-901–906, FR-1001, FR-1006, FR-1007, FR-1011; NFR-104, NFR-105, NFR-701, NFR-702 |

## 1. Sprint Goal

An Incident Commander runs an incident from the C2 from start to end, without scripts or URLs. They open it from the incident list with a name and one click on the map, set its type and sensitivity, move reference points and the search-area radius on the map, and add subjects with a photo. Sensitive subject data (background, contacts) lives only in the new `subject-vault` and is never reachable through operational data. Every change, plus free-text entries and corrections, appears live in an append-only incident event log. The commander resolves subjects, ends the search, and closes the incident; closure is blocked while participants are unaccounted for, unless overridden with a reason, and the closed incident becomes read-only. In parallel, the coverage latency defect found in Sprint 3 (NFR-105, OQ-028) is fixed, so the live demo shows coverage within 5 s again.

Path: C2 → `edge-gateway` → `operations` (incident, reference points, subjects, lifecycle, event log) and `subject-vault` (sensitive fields) → `sar.operations.*` / `sar.subject-vault.*` → `realtime-gateway` → C2.

## 2. Status at Planning (repository `main` at `90b12c0`, 2026-11-27)

- Sprint 4: all tasks S4-00 to S4-18 closed. The Sprint 4 review and retro have not been held yet; the Product Owner chose to start Sprint 5 planning first. Hold them at the Sprint 5 review at the latest (demo of `docs/runbooks/sprint-04-demo.md`, the Sprint 4 D1–D12 decisions the Product Owner may reopen, process notes).
- Open carry-over: S3-17 (#104) end-to-end coverage resilience tests. S1-13 (#14) mobile spike stays open; it is needed before Sprint 8.
- Open questions OQ-027 to OQ-035 are decided in §3.2.

## 3. Planning Decisions

The Product Owner delegated every decision of this sprint to the architect (2026-11-27). Rows marked **PO** were Product Owner-level choices; they are decided as proposed, and the Product Owner may reopen any of them at the sprint review.

### 3.1 Sprint decisions

| #           | Decision                                                 | Options                                                                                                                                                                                                                                                                                                                                              | Decision taken                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Why                                                                                                                                  |
| ----------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| D1 (**PO**) | **End search (FR-211) before tasks and broadcast exist** | A. Defer FR-211 to Sprint 7. B. Implement now: Demobilizing sub-status, rejection of new joins, event-log entry, telemetry unaffected; AC 1 (tasks closed or suspended) is completed by Sprint 6, AC 2 (critical broadcast) by Sprint 7, each through a hook in the lifecycle.                                                                       | **B.** `docs/backlog/epics.md` (Sprint 5 row) marks FR-211 _partial_ until Sprint 7.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | The lifecycle (open → demobilizing → closed) is demoable end to end now; the hooks keep Sprints 6–7 to additions, not rework.        |
| D2 (**PO**) | **Accountability and close (FR-212, FR-213)**            | A. Full FR-212 now. B. Now: the list holds every participation not in a terminal state (AC 1; AC 3 partial: last known position and last update time now, phone and team shown as "—" until user participations and teams exist); AC 2 ("accounted for" note for removed or blocked users) with removal in Sprint 6. FR-213 and FR-214 complete now. | **B.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Removal (FR-319) and real user participations do not exist yet; nothing can reach the AC 2 state in this sprint.                     |
| D3 (**PO**) | **Subject photo storage (FR-208)**                       | A. PostgreSQL `bytea` in the `operations` database, separate table, behind an `IPhotoStore` interface. B. S3-compatible object store in Compose (new infrastructure service, license review, backups). C. Files on a Docker volume.                                                                                                                  | **A**, with server-side processing: accept JPEG, PNG, or WebP up to 5 MB; decode and re-encode to JPEG at most 1024 px on the long side, which removes all metadata (EXIF GPS is personal data); one photo per subject; classified Personal; served by an authenticated endpoint with `subjects.view.basic`. Image library: SkiaSharp (MIT). ADR-0022.                                                                                                                                                                                                              | Few photos per incident (FR-208 AC 3: 5 subjects); no new infrastructure; the interface allows an object store later.                |
| D4          | **Sensitive subject data path (FR-1006)**                | A. The C2 reads and writes sensitive fields directly at `subject-vault` through the edge gateway. B. `operations` proxies the vault.                                                                                                                                                                                                                 | **A.** `subject-vault` keeps a read model of incidents and subjects from `sar.operations.*` (mode for scope `E`, open/closed state, subject existence). A write for a subject the read model does not know yet waits up to 2 s for it, then fails with `404 subject.not-found`. The vault publishes `sar.subject-vault.sensitive-fields-changed.v1` with **field names, actor, and time only**; `operations` turns it into the FR-209 AC 2 log entry. A closed incident is read-only in the vault too (FR-214 AC 1). ADR-0022.                                      | In B, `operations` would handle sensitive values, which defeats the separation of FR-1006 and ADR-0016.                              |
| D5          | **Sensitive access record (FR-1007, Early)**             | A. Now, in `subject-vault`. B. Later.                                                                                                                                                                                                                                                                                                                | **A**, below the cut line (§9): every read of sensitive fields writes one append-only record (user, subject, time); `GET` with `subjects.sensitive.audit`.                                                                                                                                                                                                                                                                                                                                                                                                          | Cheap while the vault is being built; strong privacy value. First task dropped if the sprint runs long.                              |
| D6          | **Event log design (FR-901–906)**                        | A. Event Log module inside `operations`; entries from `operations` modules are appended in the same transaction as the change, through a public in-process interface; entries from other services arrive as bus events. B. A separate log service fed only by bus events.                                                                            | **A.** Entry: `entryId`, `incidentId`, `logSeq`, `serverTime`, `actor` (actor identifier, ICD-005 §1.8), `type` (open code catalog), `refs` (kind + id), `data` (codes and values only, no display text, ADR-0017), optional `text`, `location`, `correctsEntryId`. Append-only enforced by triggers and by the runtime database role (D9). Reading: paginated REST with filters (type, actor, time range); live: `log.entry-added.v1` on the C2 `operations` stream, sent only to holders of `log.view`. The log is not part of the operations snapshot. ADR-0021. | Same-transaction append means no change without its log entry (FR-902 AC 1) and no extra service for a solo developer (ADR-0002).    |
| D7          | **Event types in this sprint (FR-902 subset)**           | —                                                                                                                                                                                                                                                                                                                                                    | Incident opened, details changed (old/new), search area changed, coverage settings changed, search ended, closed, close override; subject added, changed (field names; non-sensitive values old/new), sensitive fields changed (names only), resolved; reference point added, changed, moved; participation created and state changed; manual entry; correction. Each later sprint adds its own types (teams, tasks, alerts, broadcasts, removals, disconnects, exports) as part of its tasks' AC.                                                                  | FR-902 AC 1 is verified per type by automated tests; the list grows with the features.                                               |
| D8          | **Catalogs and subject visibility tiers**                | —                                                                                                                                                                                                                                                                                                                                                    | Incident types (FR-203), reference point types (FR-205), subject outcomes, and incident outcomes are deployment configuration in `operations`, exposed by `GET /v1/catalogs` (codes only; the C2 shows the i18n label, or the code itself when no label exists). The FR-1001 field-to-tier mapping is configuration in `operations` and applied to every response and live message it builds; sensitive fields never exist in `operations`.                                                                                                                         | NFR-1103 (open catalogs), ADR-0017, FR-1001 AC 2.                                                                                    |
| D9          | **Runtime database roles (OQ-032)**                      | A. Triggers only. B. Each service runs as a runtime role with only the grants it needs; migrations run with the owner role (`--migrate`).                                                                                                                                                                                                            | **B**, for `identity` (audit trail), `operations` (event log), and `subject-vault` (access record); triggers stay as a second line. ADR-0023.                                                                                                                                                                                                                                                                                                                                                                                                                       | The owner role can always update and disable triggers, so S4-07 AC 5 is not really met today.                                        |
| D10         | **Realtime-gateway incident lookup (OQ-035)**            | A. Keep the stream replay and document the limit. B. New `realtime-gateway` client-credentials client in the realm, and a lookup `GET /v1/incidents/{incidentId}` in `operations` on a cache miss; the replay stays as the cache.                                                                                                                    | **B.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | With the incident list, C2 users will open incidents older than the stream retention; a correct answer must not depend on retention. |

### 3.2 Open questions (`docs/open-questions.md`)

| OQ                                                            | Decision                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OQ-027 (auth reason codes; duplicate rows)                    | The ICD wins (contract-first): `libs/authorization` and `identity` emit `auth.unauthenticated` (401), `auth.capability-missing` (403, Problem Details gain optional `requiredScope` for the former `capability.scope-not-satisfied`), `auth.user-blocked` (403). No external client exists yet, so the rename is safe now and costlier later. Task S5-01. Remove the duplicate row. |
| OQ-028 (NFR-105 fails: p95 46 s)                              | Fix now as S5-00, the first task: buffer contiguous coverable runs as one `LineString` (ADR-0018 rule 6), recompute dirty buckets of different participations in parallel within a cycle, re-measure.                                                                                                                                                                               |
| OQ-029 (24 h snapshot size above the DD-3b trigger)           | Deferred: DD-3b stays open with this measurement as input, to be decided before the 24-hour verification campaign (E16, NFR-203). `bucketSeconds = 60` stays a demo-only override.                                                                                                                                                                                                  |
| OQ-030 (`/v1/me` for service clients and incomplete accounts) | Accept `404 user.not-found`; documented in ICD-005 v0.2 §1.9.                                                                                                                                                                                                                                                                                                                       |
| OQ-031 (block of the last administrator)                      | Accept `409 roles.last-admin`; documented in ICD-005 v0.2 and `identity.v1.yaml`.                                                                                                                                                                                                                                                                                                   |
| OQ-032 (append-only by database role)                         | D9, task S5-03.                                                                                                                                                                                                                                                                                                                                                                     |
| OQ-033 (identity codes without ICD entries or i18n strings)   | List the codes in ICD-005 v0.2 §1.6; add any missing strings in `packages/i18n` in S5-17 (C2 lane).                                                                                                                                                                                                                                                                                 |
| OQ-034 (`changedBy = "simulation"` on creation)               | Pass the caller's actor to the creation of a simulated participation (small change in `Participation` contracts), because the event log needs the real actor (FR-901 AC 1). Part of S5-08.                                                                                                                                                                                          |
| OQ-035 (gateway incident lookup)                              | D10, task S5-12. Also fixes the `auth.capability-missing` naming through OQ-027.                                                                                                                                                                                                                                                                                                    |

## 4. Planning Deliverables (committed with this file, before any S5 task starts)

- **P-1:** ADR-0021 _Incident event log_ (D6, D7); ADR-0022 _Subject data split and photo storage_ (D3, D4, D5); ADR-0023 _Runtime database roles_ (D9); ADR index updated.
- **P-2:** ICD-004 v0.4 (incident edit and lifecycle, catalogs, incident list and lookup, reference points, subjects and photo, accountability, event log API; events `incident-updated` extended additively with `type`, `sensitivity`, `outcome`, `closedAt` produced; `searchEndedAt`; `participation-upserted` adds `endReason` and `createdBy`; new `subject-upserted.v1`, `reference-point-upserted.v1`, `log-entry-appended.v1`); ICD-002 v0.6 (`IncidentSummary` additive `type`, `sensitivity`; operations snapshot gains `subjects` and `referencePoints`; new `subject.updated.v1`, `reference-point.upserted.v1`, `log.entry-added.v1`; recipient rule for `log.view`); ICD-006 v0.1 _Subject vault API and events_ (new); ICD-005 v0.2 (OQ-027, OQ-030, OQ-031, OQ-033; `realtime-gateway` client); ICD README updated.
- **P-3:** `architecture.md` v0.9.5 (§6.2 `operations` Event Log and lifecycle, §6.6 `subject-vault` data path, §9 runtime roles, §14 DD-3b input OQ-029, DD-15 note); `open-questions.md` (§3.2); `epics.md` (Sprint 5 row; FR-211 and FR-212 partial); `AGENTS.md` current-work pointer. `srs.md` unchanged.

## 5. Demo Script

1. `docker compose --profile full up` on a clean machine; the demo script creates an Incident Commander and a C2 Operator. Log in as the commander in browser 1 and as the operator in browser 2.
2. The incident list shows no open incidents. "New incident": type a name, click a point on the map. The incident opens with the EXERCISE banner and the default search circle; the list in browser 2 shows it; the log shows "Incident opened" (FR-201, FR-202, FR-216, FR-901).
3. Open a second incident and switch between them: nothing is shared (FR-215, FR-710 subset).
4. Set type Child and sensitivity Sensitive; drag the search-area radius on the map. Browser 2 sees both within 10 s; the log shows old and new values (FR-203, FR-204, FR-207, NFR-104).
5. Add two subjects, one with a photo; the form shows the fictional-data notice. Fill sensitive background and contacts: the log says "Sensitive fields changed: background, contacts", without values (FR-208, FR-209, FR-1006).
6. `curl` the operations snapshot as the operator: no sensitive field. `curl` the vault with a token lacking `subjects.sensitive.view`: rejected. The sensitive access record lists browser 1's view (FR-1006 AC 1, FR-1007).
7. Add a PLS reference point; move the primary IPP: the search circle moves, coverage already recorded stays, coverage % recomputes (FR-205, FR-206, FR-207 AC 3).
8. Start the Sprint 3 simulation: coverage appears within 5 s of the reports (NFR-105, measured).
9. Add a manual log entry, then a correction of it; filter the log by type and actor (FR-903–905). A Trained user's `curl` of the log is rejected (FR-906).
10. Resolve subject 1 (Found alive): the search continues. Resolve subject 2: the C2 prompts to end the search. End the search: Demobilizing; a new simulated join is rejected; positions still arrive (FR-210, FR-211 partial).
11. Close: rejected, listing the simulated participants not checked out. Close with override and a reason: the incident is closed and read-only everywhere, including the vault; a buffered report with a later device time is rejected, an earlier one is accepted; the list shows it as Closed (FR-212–214, FR-1011).

## 6. Out of Scope

Tasks and teams (Sprint 6) and with them FR-211 AC 1 and FR-212 AC 2; critical broadcast (FR-211 AC 2, Sprint 7); commander summary (FR-706) and the cross-incident alert indicator (FR-710 AC 1–2), both with alerts in Sprint 7; exports FR-907–910 (Early, E15); field-side subject visibility and FR-1002 (mobile, Sprint 8; the tier rule is implemented server-side now); kill-switch FR-1008; search-area polygons and sectors (P3, FR-207 AC 4 stays an extension point); a C2 screen for the security log; DD-3b compaction (OQ-029).

## 7. Tasks

Every task is one GitHub issue, executed in dependency order by the agent named in §8. Every task that records a change also appends its event-log entries (D7) and tests them.

### 7.0 Carry-over and fixes

S3-17 (#104): unchanged scope and AC, finished first.

**S5-00: `coverage`: meet NFR-105 at 50 searchers (OQ-028).** Owner: `services/coverage`.
Buffer each contiguous run of coverable segments as one `LineString` (ADR-0018 rule 6) instead of one capsule per segment; recompute dirty buckets of different participations in parallel within a cycle (bounded degree, deterministic result); re-run `measure-coverage-latency.ts`.

- AC: 1. p95 ≤ 5 s from report receipt to `coverage.updated.v1` and coverage % at 50 searchers on the reference Compose host, recorded in `docs/performance/coverage-latency.md` (NFR-105). 2. FR-607 property tests and the ADR-0020 tests still pass. 3. Coverage geometry for the S3-16 fixture equals the previous result within the ADR-0018 simplification tolerance. 4. The parallel cycle produces the same output for the same input (test).
- Dependencies: none.

**S5-01: Shared authorization reason codes (OQ-027).** Owner: `libs/authorization`, `libs/testing`, `services/identity`, `contracts`.
Emit `auth.unauthenticated`, `auth.capability-missing` (with optional `requiredScope`), `auth.user-blocked`; update spec descriptions and every test that names the old codes.

- AC: 1. No source file emits `auth.token-invalid`, `capability.missing`, or `capability.scope-not-satisfied` (CI grep). 2. The bearer matrix tests of every service pass with the new codes. 3. Spec checks pass; the change is description-only.
- Dependencies: P-2.

**S5-02: Contract specs for ICD-004 v0.4, ICD-002 v0.6, ICD-005 v0.2, ICD-006 v0.1.** Owner: `contracts`, `packages/contracts`, `libs/contracts`.
Extend `operations.v1.yaml`, `bus-operations.v1.yaml`, `c2-realtime.v1.yaml`, `identity.v1.yaml`; new `subject-vault.v1.yaml` and `bus-subject-vault.v1.yaml` (stream `SUBJECT_VAULT`); regenerate TS and .NET code; examples for every new schema.

- AC: 1. All specs pass lint, classification, and breaking-change checks (all changes additive). 2. Valid and `.invalid` examples for every new schema, including a subject without a display label, a log entry without `actor`, a reference point without location, and a `sensitive-fields-changed` event that carries a value. 3. Sensitive subject fields exist only in the vault specs and are classified Sensitive; photo, name, age, description classified Personal. 4. Generated code updated by script; CI freshness check passes.
- Dependencies: P-2.

**S5-03: Runtime database roles (D9, OQ-032).** Owner: `deploy/compose`, `services/identity`, `services/operations`, `docs/conventions/dotnet.md`.
Compose creates an owner and a runtime role per database; services migrate with `--migrate` as owner and run as the runtime role; append-only tables grant only `SELECT, INSERT` to the runtime role. Convention documented so `subject-vault` follows it from its first commit.

- AC: 1. The runtime role of `identity` cannot `UPDATE`, `DELETE`, or `TRUNCATE` audit and security-event rows (integration test). 2. A clean `docker compose --profile full up` migrates and starts every service. 3. Existing integration tests pass. 4. No password in the repository (secret scan).
- Dependencies: P-1.

### 7.1 `operations`

**S5-04: Event Log module.** Owner: `services/operations` (new `EventLog` module).
Per D6: storage with `logSeq` per incident; public `IEventLog.Append` used inside the caller's transaction; `log-entry-appended.v1` through the outbox; manual entries (`log.write`) with optional location and related entity; corrections (`correctsEntryId`, both shown); query API with combinable filters (type, actor, time range) and paging, `log.view`; append-only (triggers + runtime role, S5-03). Architecture tests: other modules use only the public interface.

- AC: 1. Every entry has server time, actor, type, and refs (FR-901 AC 1). 2. No API edits or deletes an entry, and the runtime role cannot (FR-904 AC 1). 3. A correction links to the original and both are returned (FR-904 AC 2). 4. A request without `log.view` is rejected (FR-906 AC 1). 5. A rolled-back change leaves no log entry, and a committed one always has one (test with a forced failure). 6. Filters combine (FR-905 AC 2).
- Dependencies: S5-02, S5-03.

**S5-05: Incident details, catalogs, search area, incident list.** Owner: `services/operations` (`Incident`).
FR-203 type and sensitivity; FR-204 edit with old/new log values; `GET /v1/catalogs`; FR-207 radius change (`incidents.searcharea.edit`); FR-216 list with filter by state and active participant count; `GET /v1/incidents/{id}` lookup (D10); optimistic concurrency (ADR-0015); opening logged (FR-201 AC 4, closing the ICD-004 §1.2 deferral).

- AC: 1. FR-203 AC 1–3 (a new type added by configuration only). 2. FR-204 AC 2 and FR-207 AC 1, 2 (change published within NFR-104). 3. FR-216 AC 1. 4. A stale `expectedVersion` is rejected with `changedBy` and `changedAt` (FR-709 AC 2). 5. FR-215 AC 1–2 (two incidents, test). 6. Mode cannot be changed by any endpoint (FR-202 AC 2).
- Dependencies: S5-04.

**S5-06: Reference points.** Owner: `services/operations` (`Incident`).
FR-205 model with typed catalog; FR-206 add, edit, move (`incidents.refpoints.manage`); moving the primary moves the search area; `reference-point-upserted.v1`.

- AC: 1. FR-205 AC 1–3. 2. FR-206 AC 1, 2, 4. 3. Moving the primary publishes `incident-updated` with the new search area; coverage items are unchanged and the coverage projection origin stays (ADR-0018 rule 1, FR-206 AC 3, integration test with `coverage`). 4. Exactly one primary per incident at all times.
- Dependencies: S5-05.

**S5-07: Subjects (non-sensitive fields), photo, resolution.** Owner: `services/operations` (new `Subject` module).
FR-208 non-sensitive fields; FR-209 edit; FR-210 resolve with outcome; photo upload and download (D3, `IPhotoStore`, SkiaSharp re-encode); FR-1001 tier filter on every response and event built for a recipient; `subject-upserted.v1`; "last subject resolved" flag for the C2 prompt.

- AC: 1. FR-208 AC 2, 3 (5 subjects). 2. FR-209 AC 2 for non-sensitive fields. 3. FR-210 AC 1, 2, 4; AC 3 by an `allSubjectsResolved` flag, never by an automatic end of search. 4. A stored photo has no metadata and at most 1024 px; a file over 5 MB or of another type is rejected with a reason code. 5. FR-1001 AC 1 by inspecting responses for each tier, and AC 2 by a configuration change in a test.
- Dependencies: S5-04.

**S5-08: Lifecycle: end search, accountability, close.** Owner: `services/operations` (`Incident`, `Participation`).
FR-211 partial (D1): Demobilizing sub-status, new joins rejected, hooks for tasks and broadcast; FR-212 AC 1, AC 3 partial (D2); FR-213 close and override (`incidents.close`, `incidents.close.override`); FR-214 effects: read-only, participations ended, `closedAt` published; participation creation and state changes logged with the caller's actor (OQ-034).

- AC: 1. FR-211 AC 3 (joins), 4, 5. 2. FR-212 AC 1, and AC 3 for the fields that exist (D2). 3. FR-213 AC 1–3. 4. FR-214 AC 1; AC 3, 4 by an integration test with `telemetry` (device time before and after `closedAt`). 5. `changedBy` of a simulated participation is `client:simulator` (OQ-034).
- Dependencies: S5-05.

**S5-09: Sensitive-field changes into the event log.** Owner: `services/operations` (`EventLog`).
Consumer of `sar.subject-vault.sensitive-fields-changed.v1`, idempotent; appends the FR-209 AC 2 entry.

- AC: 1. The entry holds field names and actor, never values (test asserts no value reaches the `operations` database). 2. Redelivery creates no duplicate entry.
- Dependencies: S5-04, S5-10.

### 7.2 `subject-vault`

**S5-10: `subject-vault`: service, sensitive fields API, read model.** Owner: `services/subject-vault` (new).
Service per `docs/conventions/dotnet.md`, own database and runtime role from the first commit; read model of incidents and subjects from `sar.operations.*`; `GET`/`PUT /v1/subjects/{subjectId}/sensitive` (`subjects.sensitive.view` / `subjects.manage`, scope `E` from the incident mode); 2 s catch-up wait (D4); closed incident read-only; outbox for `sensitive-fields-changed.v1`. Architecture tests from the first commit.

- AC: 1. FR-1006 AC 1: a user with every other C2 capability but without `subjects.sensitive.view` is rejected. 2. A write right after the subject's creation succeeds within the catch-up wait; a write for an unknown subject fails with `404 subject.not-found`. 3. Writes to a subject of a closed incident are rejected (FR-214 AC 1). 4. The published event carries no value (schema and test). 5. Integration tests with PostgreSQL and NATS.
- Dependencies: S5-02, S5-03, S5-07.

**S5-11: `subject-vault`: sensitive access record (FR-1007, Early).** Owner: `services/subject-vault`. _Below the cut line._

- AC: 1. Every successful read of sensitive fields writes one record with user, subject, and time (FR-1007 AC 1). 2. The runtime role cannot update or delete records (FR-1007 AC 2). 3. `GET /v1/subjects/{subjectId}/sensitive-access` requires `subjects.sensitive.audit`.
- Dependencies: S5-10.

### 7.3 Gateways

**S5-12: `realtime-gateway`: new operations messages and incident lookup.** Owner: `services/realtime-gateway`.
Forward `subject.updated.v1`, `reference-point.upserted.v1`, `log.entry-added.v1` (only to connections with `log.view`); new `realtime-gateway` client credentials and lookup on cache miss (D10).

- AC: 1. A C2 user subscribes to an incident whose events have aged out of the stream (test with short retention). 2. A connection without `log.view` never receives a log message (test). 3. Messages validate against `c2-realtime.v1.yaml`. 4. No sensitive subject field ever passes the gateway (schema check of every forwarded type).
- Dependencies: S5-02, S5-05.

**S5-13: `edge-gateway`: routes for the new endpoints and the vault.** Owner: `edge-gateway`.
Routes to the new `operations` endpoints and to `subject-vault`; request size limit 6 MB on the photo upload route, default elsewhere.

- AC: 1. Every new route reaches its service through the single origin. 2. Existing routes unchanged (regression test). 3. A larger upload is rejected at the gateway with `413` and Problem Details `request.too-large` (ICD-004 §1.13).
- Dependencies: S5-02.

### 7.4 C2

**S5-14: C2: incident list, opening, switching.** Owner: `apps/c2-web` / new `incidents` feature (architecture §7.1, conventions §2.1), `app-shell`.
FR-216 list with state filter and live updates; "New incident" (name + point on the map, FR-201) gated by `incidents.create`; switch between incidents (FR-710, without the alert indicator); the EXERCISE banner only on incident screens (FR-217).

- AC: 1. FR-216 AC 1, 2. 2. FR-201 AC 2 shown as field errors from reason codes. 3. Switching never shows data of the previous incident (state reset test). 4. Hebrew and English, RTL and LTR, including the hub codes `incident.not-found` and `incident.lookup-unavailable` (ICD-002 §2.2 rule 3).
- Dependencies: S5-05, S5-13.

**S5-15: C2: incident details and map editing.** Owner: `apps/c2-web` / `incidents`, `map-layers`, `map-rendering`, `app-shell` (callback wiring, conventions §2.2).
Edit name, type, sensitivity (FR-204); typed reference-point layer; add and drag reference points and drag the radius on the map (FR-707 subset), each gated by its capability; 409 handling (ADR-0015).

- AC: 1. FR-206 AC 1 (type shown on the map). 2. A drag issues one command on release, not one per frame. 3. A conflict shows "changed by X at T" and reloads (FR-709). 4. Only `map-rendering` imports map libraries (architecture check). 5. All editing is also possible by keyboard (FR-701).
- Dependencies: S5-06, S5-12, S5-14.

**S5-16: C2: subjects panel and form.** Owner: `apps/c2-web` / `panels`.
FR-705 panel with photo and resolution status; add and edit form with the fictional-data notice (FR-208 AC 4); photo upload; sensitive section loaded from the vault only on demand and only with `subjects.sensitive.view`; resolve with outcome; prompt to end the search when the last subject is resolved (FR-210 AC 3).

- AC: 1. FR-705 AC 1. 2. Without `subjects.sensitive.view` the C2 makes no vault request (network test). 3. The sensitive section is not kept in any store after the panel closes. 4. Hebrew and English, RTL and LTR.
- Dependencies: S5-07, S5-10, S5-12, S5-13.

**S5-17: C2: event log panel.** Owner: `apps/c2-web` / `event-log` (first implementation of the module in architecture §7.1), `packages/i18n`.
Live log (FR-905 AC 1) with combined filters; entries rendered from type codes and data through `packages/i18n` (ADR-0017); manual entry with optional map location (FR-903); correction action; missing identity strings of OQ-033.

- AC: 1. FR-903 AC 1, FR-905 AC 1–2. 2. A correction and its original are shown linked (FR-904 AC 2). 3. Every type of D7 has Hebrew and English text (test over the catalog); an unknown type is shown by its code. 4. No sensitive value is displayed (none exists in the data).
- Dependencies: S5-04, S5-12, S5-14.

**S5-18: C2: end search and close.** Owner: `apps/c2-web` / `incidents`.
End search confirmation (FR-211); accountability list (FR-212 AC 1, AC 3 partial: position and last update joined from the telemetry snapshot); close dialog with outcome, rejection listing unaccounted participants, override with mandatory reason (FR-213); closed incidents read-only in every view (FR-214 AC 1).

- AC: 1. FR-213 AC 1, 2 visible in the dialog. 2. Every edit action is hidden or disabled on a closed incident. 3. Capability gating per Appendix A (close and override only for holders). 4. Hebrew and English, RTL and LTR.
- Dependencies: S5-08, S5-14.

### 7.5 Integration and verification

**S5-19: Compose and demo script for incident management.** Owner: `deploy/compose`, `tools/demo`.
`subject-vault` and its database in `services` and `full`; the demo script creates the two C2 users and prints the `curl` commands of demo steps 6, 9, 11; smoke test extended.

- AC: 1. On a clean machine, `docker compose --profile full up` plus the demo script runs steps 1–11 at the API level. 2. The smoke test opens an incident, adds a subject with sensitive fields, and reads the log.
- Dependencies: S5-06, S5-08, S5-09, S5-10, S5-12, S5-13.

**S5-20: End-to-end tests for incidents, privacy, and the log.** Owner: `tests/e2e`.
(a) FR-902 AC 1 per D7 type: each action produces its entry. (b) FR-1006 AC 1: every endpoint and live message of every spec, called with a token that holds every capability except `subjects.sensitive.view`, returns no sensitive field (list generated from the specs). (c) FR-215 isolation of two incidents. (d) FR-214 closure effects across `operations`, `telemetry`, `coverage`, `subject-vault`.

- AC: 1. (a)–(d) pass in CI (nightly allowed). 2. (b) covers 100% of endpoints and message types in the specs.
- Dependencies: S5-19.

**S5-21: Sprint 5 demo runbook.** Owner: `docs/runbooks`.

- AC: 1. The demo of §5 runs end to end from the runbook on a clean machine, with both browsers.
- Dependencies: S5-15, S5-16, S5-17, S5-18, S5-20.

### 7.6 Knowledge prerequisites (Product Owner, vision §14)

| #   | Topic                                                                                          | Outcome                                        |
| --- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| K-1 | SAR incident lifecycle and reference points (IPP, PLS, LKP), demobilization and accountability | Able to judge FR-205, FR-211–213 in the review |
| K-2 | Audit logs vs event sourcing; append-only storage; why same-transaction append                 | Able to review ADR-0021 and S5-04              |
| K-3 | Image metadata (EXIF, GPS tags) and privacy of photos                                          | Able to judge D3                               |
| K-4 | PostgreSQL roles and grants (owner vs runtime role)                                            | Able to review ADR-0023 and S5-03              |

## 8. Execution Lanes

Same rules as sprint-04 §7. Contracts, backend services, gateways, and persistence stay with Claude Code; C2 work and the runbook go to Antigravity. Every PR is reviewed by the Claude Code `reviewer` subagent before the Product Owner merges.

| Lane                     | Tasks, in order                                                                                                                              |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code              | S3-17 → S5-00 → S5-02 → S5-01 → S5-03 → S5-04 → S5-05 → S5-06 → S5-07 → S5-08 → S5-10 → S5-09 → S5-12 → S5-13 → S5-11 → S5-19 → S5-20        |
| Antigravity              | S5-14 (after S5-05, S5-13) → S5-15 → S5-16 (after S5-10) → S5-17 (after S5-12) → S5-18 → S5-21 (after S5-20)                                 |
| Product Owner / external | Review of the delegated decisions (§3) at the sprint review; Sprint 4 review and retro; K-1 to K-4; S1-13 mobile spike (#14) before Sprint 8 |

Cross-lane order: the C2 lane can start once S5-05 and S5-13 are merged; S5-13 can move ahead of S5-06 if the C2 lane is idle. Contract changes only in the Claude Code lane.

## 9. Risks and Notes

- **Sprint size.** 22 tasks plus carry-over. Cut line, in this order: S5-11 (access record), then drag editing in S5-15 (form editing of reference points and radius stays), then the filters of S5-17 (live list stays). The goal (demo steps 1–5, 7–11) does not depend on them.
- **Eventual consistency between `operations` and `subject-vault`.** The 2 s catch-up wait (D4) hides it in normal use; the C2 retries once on `404 subject.not-found` right after creation.
- **Event-log volume.** Participation state changes of 50 simulated searchers produce many entries; paging and the type filter keep the panel usable. Position and coverage updates are never logged.
- **S5-00 touches the coverage engine** that Sprint 3 stabilized. Mitigation: geometry equality test against the S3-16 fixture before and after.
- **Photo processing** runs in the request path; bounded by the 5 MB limit and the 1024 px output. SkiaSharp native assets must be present in the Linux container image (checked in S5-07).

## 10. Dependency Overview

```mermaid
flowchart LR
  P[P-1..P-3 Planning docs] --> S502[S5-02 Contracts]
  P --> S503[S5-03 DB roles]
  S500[S5-00 Coverage NFR-105]
  P --> S501[S5-01 Auth codes]
  S502 --> S504[S5-04 Event log]
  S503 --> S504
  S504 --> S505[S5-05 Incident details + list]
  S505 --> S506[S5-06 Reference points]
  S504 --> S507[S5-07 Subjects + photo]
  S505 --> S508[S5-08 Lifecycle]
  S502 --> S510[S5-10 subject-vault]
  S503 --> S510
  S507 --> S510
  S510 --> S509[S5-09 Vault changes to log]
  S504 --> S509
  S510 --> S511[S5-11 Access record]
  S502 --> S512[S5-12 Realtime gateway]
  S505 --> S512
  S502 --> S513[S5-13 Edge routes]
  S505 --> S514[S5-14 C2 incident list]
  S513 --> S514
  S506 --> S515[S5-15 C2 details + map editing]
  S512 --> S515
  S514 --> S515
  S507 --> S516[S5-16 C2 subjects]
  S512 --> S516
  S510 --> S516
  S513 --> S516
  S504 --> S517[S5-17 C2 event log]
  S512 --> S517
  S514 --> S517
  S508 --> S518[S5-18 C2 end search + close]
  S514 --> S518
  S508 --> S519[S5-19 Compose + demo]
  S506 --> S519
  S509 --> S519
  S510 --> S519
  S512 --> S519
  S513 --> S519
  S519 --> S520[S5-20 E2E]
  S515 --> S521[S5-21 Runbook]
  S516 --> S521
  S517 --> S521
  S518 --> S521
  S520 --> S521
```
