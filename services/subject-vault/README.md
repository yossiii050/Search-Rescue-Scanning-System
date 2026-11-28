# subject-vault

Sensitive subject data (S5-10, ADR-0022, ICD-006, FR-208 AC 1, FR-209, FR-214, FR-1006). The medical and mental background and the contacts of a subject exist **only** in this service: `operations`, the live feed, the event log, and every bus event carry none of them. A request for them needs `subjects.sensitive.view` (read) or `subjects.manage` (write), both scoped by the mode of the subject's incident (qualifier E).

## Structure

| Project                               | Role                                                                                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `Sar.SubjectVault.Infrastructure`     | EF Core database, read-model projector and its consumer, `SensitiveService`, outbox, migrations (never references the API)                 |
| `Sar.SubjectVault.Api`                | Composition root: `Program.cs`, the two endpoints, `--migrate` run mode                                                                    |
| `Sar.SubjectVault.Architecture.Tests` | Fails if a project references another service, if the service reads another database, or if the vault stores a non-sensitive subject field |
| `Sar.SubjectVault.Api.Tests`          | Integration tests against PostgreSQL (and NATS)                                                                                            |

## API (ICD-006 section 1)

- `GET /v1/subjects/{subjectId}/sensitive`: `subjects.sensitive.view`. A subject never written reads as empty with `version = 0`. `Cache-Control: no-store`. Allowed on a closed incident (FR-1011).
- `PUT /v1/subjects/{subjectId}/sensitive`: `subjects.manage`. Replaces both fields; `expectedVersion` (0 for the first write) gives optimistic concurrency (ADR-0015). The response carries no value. A request that changes nothing stores and publishes nothing. A closed incident is `422 incident.not-open`.

- `GET /v1/subjects/{subjectId}/sensitive-access?cursor=&limit=`: `subjects.sensitive.audit` (S5-11, FR-1007). Every successful read of the sensitive fields appended one record (user, subject, incident, time) in the same request; a write, a rejected read, and a read of an unknown subject write none. Newest first, paged by the record sequence (`limit` 1 to 200, default 50). The table is append-only: triggers refuse `UPDATE`, `DELETE`, and `TRUNCATE` for every role, and the runtime role has `SELECT, INSERT` only (ADR-0023).

## Data flow

- **Read model** from `OPERATIONS` (`incident-updated`, `subject-upserted`): `incidents` (mode, state, `closedAt`, version) and `subjects` (subject id, incident id, version) only; the highest version per aggregate wins, so redelivery and reordering are harmless. The durable consumer is named after the identity of this database (`instance` table): a new, empty database replays the stream.
- **Catch-up (ADR-0022 rule 5):** a request for a subject the read model does not know yet waits up to `Sar:SubjectVault:CatchUpWaitMs` (2000), polling, then answers `404 subject.not-found`. The C2 retries once after a 404 on a subject it has just created.
- **Event:** every write that changed a field publishes `sar.subject-vault.sensitive-fields-changed.v1` through the outbox (stream `SUBJECT_VAULT`) with the field names, the actor, and the time, never a value (`SensitiveFieldsChangedData` has no value property and rejects extra properties).
- **Identity:** the identity read model of `libs/authorization` (table `identity_users`), like every service.

## Configuration

| Key                                                   | Required | Default | Description                                                                   |
| ----------------------------------------------------- | -------- | ------- | ----------------------------------------------------------------------------- |
| `Sar:SubjectVault:Database:ConnectionString`          | Yes      |         | The `subject_vault` database, as the runtime role (ADR-0023)                  |
| `Sar:SubjectVault:Database:MigrationConnectionString` | No       |         | Owner connection used only by `--migrate`                                     |
| `Sar:SubjectVault:Database:RuntimeRole`               | No       |         | Role that receives its grants after the migrations (`subject_vault_app`)      |
| `Sar:SubjectVault:Database:MigrateOnStartup`          | No       | `false` | Apply migrations at startup (development, tests); deployments run `--migrate` |
| `Sar:SubjectVault:CatchUpWaitMs`                      | No       | `2000`  | Wait for a subject the read model does not know yet                           |
| `Sar:Messaging:Url`                                   | Yes      |         | NATS server                                                                   |

The service follows the runtime-role convention of `docs/conventions/dotnet.md` §5 from its first commit. Compose wiring (database, roles, migrate step, edge route) is part of S5-19 and S5-13.
