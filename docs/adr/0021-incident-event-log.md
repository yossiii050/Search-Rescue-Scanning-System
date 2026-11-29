# ADR-0021: Incident Event Log

| Field   | Value                                                                                                                                                                                                                                                            |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted** (decided by the architect on the Product Owner's delegation, Sprint 5 planning, 2026-11-27)                                                                                                                                                         |
| Date    | 2026-11-27                                                                                                                                                                                                                                                       |
| Decider | Yossi (Product Owner), delegated to the architect                                                                                                                                                                                                                |
| Related | ADR-0002, ADR-0003, ADR-0005, ADR-0013, ADR-0015, ADR-0017, ADR-0022, ADR-0023; ICD-002 v0.6, ICD-004 v0.4, ICD-006; FR-201 AC 4, FR-204 AC 2, FR-206 AC 4, FR-209 AC 2, FR-210 AC 4, FR-211 AC 5, FR-213 AC 3, FR-901–906; NFR-104, NFR-1002; architecture §6.2 |

## Context

- FR-901 requires a chronological log per incident with server time, actor, event type, and references to related entities. FR-902 lists the automatic events and requires each one to be verified by a test. FR-903 adds free-text entries with optional location and related entity; FR-904 makes the log append-only, with corrections as new entries; FR-905 needs live updates and combinable filters; FR-906 limits it to C2 roles (`log.view`).
- Architecture §6.2 already places an Event Log module inside `operations`, next to the modules whose changes it records. Most FR-902 events originate in `operations`; a few come from other services (sensitive-field changes in `subject-vault`, ADR-0022; later possibly alerts from telemetry signals).
- The backend is language-neutral (ADR-0017): no display text in entries.
- Changes in `operations` already commit with an outbox row in one transaction (ADR-0003), and the C2 `operations` stream has a per-incident sequence assigned in the same transaction (ICD-004 §3).
- Volume: participation state changes of 50 simulated searchers are the largest source. Positions and coverage are never logged.

## Options

| Option                                                                                                                                                                          | Pros                                                                                                                | Cons                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| A. Event Log module in `operations`; entries appended in the transaction of the change through a public in-process interface; entries from other services consumed from the bus | A change and its entry commit or fail together (FR-902 AC 1 holds by construction); no new service; one query store | `operations` grows (AR-3); other services' entries are eventually consistent                                                         |
| B. Separate log service fed only by bus events                                                                                                                                  | Independent scaling and storage                                                                                     | Every entry eventually consistent; a lost or late event means a missing entry; one more service for a solo developer (ADR-0002)      |
| C. Derive the log from the existing domain events at read time                                                                                                                  | No new storage                                                                                                      | Events carry current state, not old/new values or actor; manual entries need storage anyway; FR-904 corrections have nowhere to live |

## Decision

**Option A.**

1. **Module.** `EventLog` is a module of `operations` with its own tables and a public interface `IEventLog`. Other modules append only through `IEventLog.Append(entry)` inside their own unit of work; architecture tests forbid any other access (ADR-0002).
2. **Same transaction.** An `operations` change and its log entries are committed in one transaction, together with the outbox rows. A rolled-back change leaves no entry; a committed change always has its entries.
3. **Entry model.** `entryId` (uuid), `incidentId`, `logSeq` (contiguous per incident, assigned in the transaction), `serverTime`, `actor` (actor identifier, ICD-005 §1.8: user `sub`, `client:<clientId>`, or `system`), `type` (open code catalog, ICD-004 §6), `refs` (array of `{ kind, id }`: `incident`, `subject`, `reference-point`, `participation`, later `task`, `team`, `alert`), `data` (type-specific object of codes and values, never display text; `changes: [{ field, old?, new? }]` for edits), optional `text` (manual entries and corrections, Personal), optional `location` (`{ lat, lon }`, Personal), optional `correctsEntryId`.
4. **Sensitive values never enter the log.** For sensitive subject fields only field names are recorded (FR-209 AC 2). The schema classifies `data` as Personal; a contract check rejects any Sensitive property inside `LogEntry` (ICD README classification rule 6).
5. **Manual entries and corrections.** A manual entry (`log.write`) has type `manual-entry`, `text`, and optional `location` and one ref. A correction has type `correction`, `text`, and `correctsEntryId`, which must name an entry of the same incident; the original stays and both are returned (FR-904 AC 2). Any entry can be corrected; a correction can itself be corrected.
6. **Append-only.** No API updates or deletes an entry. Tables have triggers that refuse `UPDATE`, `DELETE`, and `TRUNCATE`, and the service runs as a runtime role with only `SELECT, INSERT` on them (ADR-0023).
7. **Entries from other services.** `operations` consumes their events (first: `sar.subject-vault.sensitive-fields-changed.v1`, ADR-0022) idempotently by event `id`, and appends the entry with the event's actor and the event's time as `data.occurredAt`; `serverTime` is the append time.
8. **Read API.** `GET /v1/incidents/{incidentId}/log` with combinable filters `type` (repeatable), `actor`, `from`, `to`, and keyset paging by `logSeq` (newest first by default), capability `log.view` (FR-905, FR-906).
9. **Live delivery.** Each entry publishes `sar.operations.log-entry-appended.v1` through the outbox, with an operations live-stream sequence (ICD-004 §3). `realtime-gateway` forwards it as `log.entry-added.v1` on the C2 `operations` stream, only to connections whose user holds `log.view`. The operations snapshot does not contain the log; the C2 loads the newest page by REST and appends live entries with a higher `logSeq` (ICD-002 v0.6 §5.11).
10. **Event types grow with features.** Every task that adds a recorded action adds its log type and a test that the action produces it (FR-902 AC 1). Sprint 5 types are listed in ICD-004 v0.4 §6.
11. **Retention.** Entries are kept with the incident (FR-1011); no deletion in MVP (DD-16).

## Consequences

- `operations` gains the `EventLog` project and migrations; ICD-004 v0.4 defines the API, the event, and the type catalog; ICD-002 v0.6 the live message.
- Every later sprint's tasks carry their log types in their AC (teams, tasks, alerts, broadcasts, removals, disconnects, exports).
- The C2 renders entries from `type` and `data` through `packages/i18n`; an unknown type is shown by its code.
- The `operations` stream now also carries log messages, so a gap on it reloads the snapshot and the newest log page.
- Revisit trigger: if one incident's log exceeds 100,000 entries in a load run, add an archive partition (additive).
- Knowledge prerequisite: audit log vs event sourcing (sprint-05 K-2).
