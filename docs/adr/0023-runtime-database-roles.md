# ADR-0023: Runtime Database Roles

| Field   | Value                                                                                                       |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted** (decided by the architect on the Product Owner's delegation, Sprint 5 planning, 2026-11-27)    |
| Date    | 2026-11-27                                                                                                  |
| Decider | Yossi (Product Owner), delegated to the architect                                                           |
| Related | ADR-0006, ADR-0012, ADR-0019, ADR-0021, ADR-0022; FR-115 AC 2, FR-904, FR-1007 AC 2; NFR-605; OQ-032; DD-10 |

## Context

- FR-115 AC 2 (administrative audit), FR-904 (incident event log), and FR-1007 AC 2 (sensitive access record) require append-only records. Sprint 4 task S4-07 AC 5 also requires that "the database role cannot" change audit entries.
- Every service connects with one database role, the owner that applies the migrations. An owner always holds `UPDATE` and `DELETE` on its tables and can disable triggers, so triggers alone do not meet the AC (OQ-032).
- Local deployment is Docker Compose with one PostgreSQL container per service database (ADR-0006, ADR-0012). Secrets come from `.env` (DD-10 for deployed environments).

## Options

| Option                                                     | Pros                                                                       | Cons                                                            |
| ---------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------- |
| A. Triggers only                                           | No deployment change                                                       | Owner can bypass; AC not met                                    |
| B. Owner role for migrations, runtime role for the service | Least privilege; append-only enforced by grants, triggers as a second line | Two credentials per database; migrations become a separate step |

## Decision

**Option B.**

1. Each service database that has append-only tables, and every new service from its first commit, has two roles: `<service>_owner` (owns the schema, runs migrations) and `<service>_app` (runtime). Both passwords come from `.env`; none is committed.
2. The service runs migrations only when started with `--migrate` (or as a one-shot `migrate` container in Compose), connected as owner, and then exits. The long-running service connects as `<service>_app`.
3. The owner grants `<service>_app` `SELECT, INSERT, UPDATE, DELETE` on ordinary tables and only `SELECT, INSERT` on append-only tables, plus `USAGE` on the sequences it needs. Default privileges are set by a migration so new tables follow the rule, and append-only tables revoke the extra rights explicitly in their own migration.
4. Append-only tables keep triggers that refuse `UPDATE`, `DELETE`, and `TRUNCATE` (second line, also active for the owner unless disabled).
5. Append-only tables in v1: `identity` audit trail and security events; `operations` event log; `subject-vault` sensitive access record. Outbox and `processed_events` tables are ordinary tables.
6. Integration tests connect as the runtime role and assert that `UPDATE`, `DELETE`, and `TRUNCATE` fail on every append-only table.
7. `docs/conventions/dotnet.md` documents the pattern; every new service follows it from its first commit.

## Consequences

- Compose gains a migrate step per service database and two credentials per database; `deploy/compose/.env.example` lists them.
- Task S5-03 applies the pattern to `identity` and `operations`; `subject-vault` starts with it (S5-10). `telemetry` and `coverage` move to it when convenient (no append-only tables there; tracked in `docs/conventions/dotnet.md`).
- Resolves OQ-032. Deployed-environment secret handling stays with DD-10.
- Knowledge prerequisite: PostgreSQL roles and grants (sprint-05 K-4).
