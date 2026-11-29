# .NET Conventions

| Field           | Value                                                                                                                                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Document        | docs/conventions/dotnet.md                                                                                                                                                                   |
| Version         | v0.1 (draft, pending Product Owner approval: S2-02 AC 1)                                                                                                                                     |
| Date            | 2026-11-25                                                                                                                                                                                   |
| Applies to      | Every .NET project: `services/*`, `simulator`, `edge-gateway`, `libs/*`                                                                                                                      |
| Binding sources | ADR-0001, ADR-0002, ADR-0003, ADR-0004, ADR-0006, ADR-0011, ADR-0012, ADR-0013, ADR-0015, ADR-0017; architecture §6, §10, §11; SRS NFR-701, NFR-801 to NFR-803, NFR-1002, NFR-1003, NFR-1101 |

This document turns the backend decisions into rules a developer or an AI agent can follow and a tool can check. References look like "§4 rule 2". Section 11 lists the rules that can be automated with the check that enforces it and the task that introduces it, and the rules that only review can check (`review`). A check marked **proposed** is not part of the current sprint scope: it is a suggested addition to the named task and needs your approval (section 13, NET-OP-4); until then it is not claimed to exist. Section 12 lists the choices that need your approval. Where this document names a tool, its behavior is confirmed by the first task that uses it (the same approach as the C2 conventions spike in S1-03); if a tool does not cover a rule, the rule stays and the check changes or becomes `review`.

---

## 1. Stack

| Concern              | Choice                                                                                                              | Source                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Runtime              | .NET 10 (LTS), `net10.0`, C# latest, nullable enabled, warnings as errors, SDK pinned in `global.json`              | ADR-0001, `Directory.Build.props` |
| Web                  | ASP.NET Core minimal APIs; SignalR in `realtime-gateway`                                                            | ADR-0005                          |
| Database             | PostgreSQL + PostGIS; EF Core with Npgsql (and NetTopologySuite where geometry is stored); one database per service | ADR-0002, ADR-0006                |
| Messaging            | NATS JetStream behind `IEventBus` (`libs/messaging`)                                                                | ADR-0003                          |
| Authorization        | `libs/authorization` (capabilities, scope qualifiers)                                                               | ADR-0013                          |
| Hosting defaults     | `libs/hosting` (OpenTelemetry, health, Problem Details, configuration validation)                                   | ADR-0012 §7                       |
| Contracts            | `libs/contracts` (generated models and clients)                                                                     | ADR-0004                          |
| Edge                 | YARP in `edge-gateway`                                                                                              | ADR-0012 §6                       |
| Tests                | xUnit, Testcontainers (PostgreSQL, NATS), architecture tests                                                        | ADR-0012 §8                       |
| Supporting libraries | See section 12 (proposed)                                                                                           | proposed                          |

---

## 2. Solution and Folder Layout

```
services/<name>/
  Sar.<Name>.sln
  Dockerfile
  README.md
  src/
    Sar.<Name>.Api/              composition root: Program.cs, endpoints, auth, hosting
    Sar.<Name>.Application/      use cases (commands, queries, handlers), ports
    Sar.<Name>.Domain/           entities, value objects, domain rules; no dependencies
    Sar.<Name>.Infrastructure/   EF Core, migrations, outbox, NATS consumers, adapters
  tests/
    Sar.<Name>.Domain.Tests/
    Sar.<Name>.Application.Tests/
    Sar.<Name>.Api.Tests/             endpoint tests with WebApplicationFactory
    Sar.<Name>.Infrastructure.Tests/  integration tests with Testcontainers
    Sar.<Name>.Architecture.Tests/    dependency rules (section 10)
libs/<lib>/
  Sar.<Lib>.sln  (or one solution per lib)
  src/Sar.<Lib>/
  tests/Sar.<Lib>.Tests/
```

Rules:

1. **Names.** Assemblies and root namespaces are `Sar.<Service>.<Layer>`, `Sar.<Lib>`. One type per file; file name equals the type name.
2. **Dependency direction.** `Api` depends on `Application` and `Infrastructure`; `Infrastructure` depends on `Application`; `Application` depends on `Domain`; `Domain` depends on nothing but the BCL. No other direction.
3. **Modules inside `operations`.** Each module (Incident, Participation, ...) is one implementation project (`Sar.Operations.Incident`, layers as folders; split into Domain, Application, and Infrastructure projects when a module grows) plus a small public contract project (`Sar.Operations.Incident.Contracts`). A module references another module's `Contracts` project only. Chosen in S2-08 (ADR-0002 rule 3 only requires separate projects with public interfaces and no table access across modules): each module has its own `DbContext`, PostgreSQL schema, outbox, and migrations; a shared `Sar.Operations.Kernel` project owns the cross-module stream sequence (NET-OP-2). The Sprint 2 modules are Incident and Participation.
4. **Tests per project.** Every production project has a matching test project; test projects reference only their project under test (and test helpers from `libs/testing`).
5. **Central packages.** All package versions live in `Directory.Packages.props`; project files carry no versions. Common properties live in `Directory.Build.props`.
6. **One solution per service**, built by the reusable `_dotnet-service.yml` workflow (build, test, Docker image).
7. **No service project references another service's projects.** Cross-service use goes through generated contract clients and events (ADR-0002 rules 1 and 2).

---

## 3. Minimal APIs

1. **Endpoints are thin.** An endpoint binds the generated request model, calls one Application handler, and maps the result to a response. No business logic and no EF Core in `Api`.
2. **Grouping.** One `static class <Feature>Endpoints` per feature with `MapGroup("/v1/...")`; all routes carry the major version (ADR-0004 rule 3). Each group is mapped from `Program.cs` by one extension method.
3. **Contract first.** Request and response types are the generated models from `contracts/` (section 9). Route, method, status codes, and reason codes match the OpenAPI spec; a contract test validates real responses against the spec.
4. **Authorization on every endpoint.** Each endpoint declares its capability (`.RequireCapability("incidents.create")` from `libs/authorization`). An endpoint without a capability or an explicit `AllowAnonymous` (health only) fails the architecture test (ADR-0013).
5. **Idempotency.** Commands that must be repeatable take a client key (`requestId`, `batchId`, `eventId`) defined in the contract; the handler stores the key and returns the original result on repeat.
6. **Concurrency.** Commands on mutable aggregates carry `expectedVersion`; a mismatch is a `409` (section 6, ADR-0015).
7. **Cancellation.** Every handler and endpoint passes `CancellationToken` down.
8. **Time.** Handlers take `TimeProvider`; never `DateTime.Now` or `DateTime.UtcNow` (section 7).

---

## 4. Configuration and Options

1. **Options pattern.** Each component binds one options class from its own section (`Sar:Telemetry:...`), registered with `AddValidatedOptions<T>(section)` from `libs/hosting`, which validates data annotations (top-level properties) and `ValidateOnStart()` with a message that names the full key. Missing or invalid required configuration fails startup with a message naming the key (S2-03 AC 3).
2. **Sources and precedence.** `appsettings.json` (defaults, no secrets) < `appsettings.{Environment}.json` < environment variables (`Sar__Section__Key`). Secrets and connection strings come from environment variables or secret stores only; `.env` files are git-ignored (CLAUDE.md).
3. **Development-only features** (development authentication handler, seeding, automatic migration) are enabled by configuration and refuse to start outside the `Development` environment (architecture §10, S2-07 AC 3).
4. **Defaults of NFR-402** (T1, T2, intervals, thresholds) are configuration with documented defaults, never constants in code.
5. **Every service README** lists its configuration keys, defaults, and which are required.

---

## 5. Persistence (EF Core, Npgsql)

1. **One `DbContext` per service**, one per module in `operations`. Contexts are internal to `Infrastructure`.
2. **Naming.** Snake case for tables and columns (`UseSnakeCaseNamingConvention` or equivalent); one PostgreSQL schema per module in `operations`.
3. **Time and units.** `timestamptz` in UTC mapped to `DateTimeOffset`; metric units; WGS 84 geometries (ADR-0006 §3).
4. **Migrations per service.** Migrations live in `Sar.<Name>.Infrastructure/Migrations`, are generated with `dotnet ef`, are committed, and are never edited after merge (a fix is a new migration). ADR-0006 §7 requires that they are applied on deployment. Proposal: a `--migrate` run mode of the service does it (an init step in Compose), and in the `Development` environment they may also be applied at startup (NET-OP-3).
   **Runtime database roles (ADR-0023, S5-03).** A service with append-only tables, and every new service from its first commit, connects as a runtime role `<service>_app`; `--migrate` runs as the owner `<service>_owner` (`Sar:<Name>:Database:MigrationConnectionString`) and, after the migrations, `RuntimeRoleGrants.ApplyAsync` (`Sar.Hosting`) grants the runtime role `SELECT, INSERT, UPDATE, DELETE` on the schemas of the service and removes `UPDATE, DELETE, TRUNCATE` on its append-only tables (a static list in the service's `DatabaseMigrator`, schema-qualified). Compose `db-init` creates both roles; passwords come from `.env`, never from the repository. The service starts with `ConnectionString` of the runtime role and `MigrateOnStartup` off; the integration test connects as the runtime role and asserts that `UPDATE`, `DELETE`, and `TRUNCATE` fail. `telemetry` and `coverage` have no append-only tables yet and still use one role (they move when convenient).
5. **Optimistic concurrency.** Aggregates have an integer `Version` column incremented on each change and checked in the `WHERE` clause (ADR-0015); EF Core concurrency tokens are used where they fit.
6. **Outbox.** The outbox table is part of the service's `DbContext` and is written in the same transaction as the state change (ADR-0003 rule 2, `libs/messaging`).
7. **Persist before acknowledge.** A handler returns success to its caller only after `SaveChanges` committed (NFR-802).
8. **No cross-boundary data access.** No query touches another service's database or another module's tables (ADR-0002).
9. **Queries** are read-only (`AsNoTracking`) and project to read models; no lazy loading.

---

## 6. Error Model

1. **RFC 9457 Problem Details** for every non-success response, with the `application/problem+json` content type and the `Problem` schema of `contracts/schemas/common.schema.json`: `type`, `status`, `reasonCode`, optional `instance`, optional `data`.
2. **Reason codes** are lower-case kebab-case, dot-separated (`incident.mode-not-allowed`, `concurrency.version-conflict`), listed in the ICD of the endpoint, and defined once per service as constants in `Application`. Display text never appears in a response (ADR-0004 rule 7, NFR-1002); the clients translate the code (ADR-0017).
3. **Mapping.** Domain and application failures are returned as typed results and mapped to status codes in one place (an exception handler and an `IResult` helper in `libs/hosting`). Unexpected exceptions become `500` with no internal detail; the details go to the log. Proposal: reason code `internal.unexpected`, to be listed in the ICD of the first endpoint that returns it.
4. **Status codes** (as used in ICD-004 and ICD-002): `400` schema or syntax error, `401`, `403` missing capability, `404`, `409` version conflict (ADR-0015), `422` business rule rejection, `503` stream or dependency unavailable. Each endpoint lists its codes in its ICD.
5. **Version conflicts** return `409` with `data` containing `currentVersion`, `changedAt`, and `changedBy` (ADR-0015 rule 3).
6. **No sensitive data in errors** (NFR-702, NFR-605): no tokens, credentials, or personal data in `data` or in the log message.

---

## 7. Time, Randomness, and Determinism

1. Time comes from an injected `TimeProvider`; tests use a fake provider. `DateTime.Now`, `DateTime.UtcNow`, and `DateTimeOffset.UtcNow` are banned outside the composition root.
2. Randomness comes from an injected, seedable source (`Random` instance or an `IRandom` port); the simulator is deterministic for a seed (NFR-1105).
3. All times are UTC. Times the server emits use exactly three fractional digits and `Z`; times it reads are lenient (README of `contracts/`, OQ-007). The conversion lives in the generated-code converters (section 9), not in handlers.
4. Delays and timers use `TimeProvider.CreateTimer` or `Task.Delay(delay, timeProvider, ct)` so tests control them.

---

## 8. Logging, Metrics, and Traces

1. **OpenTelemetry from the first commit** (ADR-0012 §7): logs, traces, and metrics exported over OTLP, configured once by `libs/hosting`. Locally they go to the Aspire Dashboard from the Compose `infra` profile.
2. **Structured logging** with `ILogger` and message templates (`"Accepted {ReportCount} reports"`), never string interpolation. Log level guidance: `Information` for state changes worth auditing, `Warning` for rejected input, `Error` for failures that need attention, `Debug` for development.
3. **No personal data, positions, tokens, or credentials in logs.** Identifiers (`incidentId`, `participationId`) are allowed. Positions and names are not (NFR-702, NFR-602).
4. **Security events** (authorization denials, authentication failures) use the logger category `Sar.Security` so they can be routed separately from incident logs (NFR-605).
5. **Traces.** Incoming HTTP, outgoing HTTP, EF Core, and NATS publish and consume are instrumented; the trace context travels in the NATS message headers (`traceparent`) so one trace spans producer and consumer.
6. **Metrics.** Request and consumer counts and durations come from the standard instrumentation; each service adds domain metrics with a `sar.<service>.` prefix (for example `sar.telemetry.reports_accepted`).
7. **Health.** `/health/live` (process is up) and `/health/ready` (database reachable; NATS is **not** part of readiness for `telemetry`, so it keeps serving while NATS is down, NFR-803).

---

## 9. Contract Code Generation

1. **Generated, never hand-written** (CLAUDE.md rule 4): .NET models from `contracts/schemas/` and the OpenAPI and AsyncAPI documents, and HTTP clients from `contracts/openapi/*.yaml`, are generated into `libs/contracts` by a script (S2-04). Services use the generated models for requests, responses, and event payloads.
2. **Server side.** Endpoints stay hand-written minimal APIs bound to the generated models (section 3 rule 3); servers are not generated. A contract test per service validates real responses and published events against the specs.
3. **Clients.** Any call to a service (simulator to `telemetry` and `operations`, later tests and tools) uses the generated client.
4. **Generated code** lives under a `Generated/` folder with a header comment, is committed, and is never edited. CI regenerates and fails if the result differs (`generate:check`, as for `@sar/contracts`).
5. **Behavior that the generator cannot express** (lenient time input and strict output, OQ-007; `x-classification` metadata) lives in hand-written partial classes or converters next to the generated code, with tests.
6. **Round trip.** Every valid example in `contracts/examples/` deserializes and serializes back to an equivalent document; every `.invalid.json` fails validation (S2-04 AC 2).
7. The generator tool is chosen and confirmed at the start of S2-04 (section 12). A short generator spike is a suggested addition to S2-04, not part of its current scope (NET-OP-1).

---

## 10. Testing Rules (ADR-0012 §8)

1. **Tests are part of Definition of Done.** Domain and application logic: unit tests. A task that touches storage or the bus adds integration tests.
2. **Stack.** xUnit; plain xUnit assertions; Testcontainers for PostgreSQL (the PostGIS image) and NATS with JetStream; `WebApplicationFactory` for endpoint tests; no mocking of the database or the bus in integration tests.
3. **Categories.** Unit tests have no external dependency and run in milliseconds. Integration tests carry `[Trait("Category", "Integration")]`. CI runs both; a local run may filter with `--filter "Category!=Integration"`.
4. **Deterministic.** Fake `TimeProvider`, seeded randomness, no real sleeps, no network beyond the test containers. Tests wait on conditions with a bounded poll helper, not on fixed delays.
5. **Architecture tests** (project `Sar.<Name>.Architecture.Tests`) run in CI on every PR from the first commit of a service (ADR-0002) and check: layer dependencies (§2 rule 2), no service-to-service project reference, module boundaries in `operations` (§2 rule 3), no direct NATS client use outside `libs/messaging` (S2-05 AC 3), no role names in code (S2-07 AC 2), a capability on every endpoint (§3 rule 4), no `DbContext` outside `Infrastructure`.
6. **Contract tests** validate responses and events against the specs in `contracts/`.
7. **Fault tests** (restart a service, stop NATS) are end-to-end scenarios on the Compose environment (S2-22), not unit tests.
8. **Test names** state behavior: `Rejects_creating_participation_in_a_real_incident`.
9. **Coverage logic** (later sprints) is unit-tested without a database (ADR-0006).

---

## 11. Rules That Can Be Automated

"Introduced by" is the task that adds the check; "now" means it exists today. **Proposed** means the check is a suggested addition to that task's scope and needs your approval (NET-OP-4); it is not claimed to exist. A `review` row has no tool and is covered by the reviewer subagent and the PR review.

| # | Rule | Check | Introduced by |
|---|---|---|---|
| D1 | Target `net10.0`, nullable enabled, warnings as errors, latest recommended analyzers (§1) | `Directory.Build.props` (`TreatWarningsAsErrors`, `AnalysisLevel`) | now |
| D2 | File-scoped namespaces, using placement, naming of private fields (`.editorconfig`) | `EnforceCodeStyleInBuild` with `.editorconfig` severities (build fails on a violation) | now |
| D3 | Central package versions (§2 rule 5) | `ManagePackageVersionsCentrally`; restore fails on a version in a project file | now |
| D4 | Formatting of C# files is exact | `dotnet format --verify-no-changes` as a CI step | proposed addition to S2-03 |
| D5 | No `DateTime.Now`, `DateTime.UtcNow`, `DateTimeOffset.UtcNow`, `Random.Shared` (§7 rule 1) | `Microsoft.CodeAnalysis.BannedApiAnalyzers` with a shared `BannedSymbols.txt`, error severity. The analyzer applies per project, so the composition root (`Program.cs` of `Api`) opts out with a documented `#pragma warning disable RS0030` and nowhere else; the simulator takes its clock and randomness from injected ports | proposed addition to S2-03 |
| D6 | Layer dependencies, no service-to-service project reference, a test project for every production project (§2 rules 2, 4, 7) | architecture test per service (NetArchTest.Rules plus a project-reference check) | S2-08 (architecture tests from its first commit, ADR-0002); proposed for the reference service of S2-03 |
| D7 | Module boundaries inside `operations`; Participation never accesses Incident tables (§2 rule 3) | architecture test | S2-08 (AC 4) |
| D8 | No direct NATS client use outside `libs/messaging` | architecture test | S2-05 (AC 3) |
| D9 | No role names in code | architecture test | S2-07 (AC 2) |
| D10 | A capability on every endpoint, except health (§3 rule 4) | architecture test over the endpoint route table | proposed addition to S2-07 |
| D11 | No `DbContext` or EF Core types outside `Infrastructure` | architecture test | proposed addition to S2-08 |
| D12 | Configuration validated at startup (§4 rule 1) | integration test: missing required key fails startup with a clear error | S2-03 (AC 3) |
| D13 | `/health/live` and `/health/ready` exist and behave (§8 rule 7) | integration test in the reference service and in `telemetry` (ready while NATS is down) | proposed addition to S2-03; S2-10 AC 3 covers `telemetry` |
| D14 | Generated .NET contract code is up to date (§9 rule 4) | CI step `generate:check` for `libs/contracts` | S2-04 (AC 1) |
| D15 | Examples round-trip; invalid examples fail (§9 rule 6) | test in `libs/contracts` over `contracts/examples/` | S2-04 (AC 2) |
| D16 | Responses and events validate against the specs, including the `/v1` route prefix and the reason-code pattern of `common.schema.json` (§3 rule 2, §6 rule 2, §10 rule 6) | contract test per service | each service task (for example S2-08 AC 3, S2-09 AC 4) |
| D17 | Every service builds, tests, and builds its Docker image | reusable workflow `_dotnet-service.yml` | S2-03 (AC 1) |
| D18 | Cancellation tokens are passed on (§3 rule 7) | analyzer CA2016 at warning severity (an error through warnings as errors) | proposed addition to S2-03 (`.editorconfig`) |
| D19 | No known-vulnerable package | `dotnet list package --vulnerable --include-transitive` in CI | proposed addition to S2-03 |
| D20 | Migrations are committed and match the model | CI step that fails when `dotnet ef migrations has-pending-model-changes` reports a change | proposed addition to S2-08 |
| D21 | Snake-case table and column names (§5 rule 2) | integration test over the generated model | proposed addition to S2-08 |
| D22 | Formatting of non-C# files | Prettier `format:check` | now |
| D23 | No secrets committed | secret scan in CI | now |
| R1 | Endpoints thin, logic in Application (§3 rule 1) | `review` | always |
| R2 | Reason codes defined as constants and listed in the ICD (§6 rule 2) | `review`; D16 covers the ones in the spec | always |
| R3 | No personal data in logs and error data (§6 rule 6, §8 rule 3) | `review` | always |
| R4 | Structured log templates, level guidance (§8 rule 2) | `review` (analyzer CA2254 reports non-constant templates when enabled) | always |
| R5 | Persist-before-ack and outbox use in handlers (§5 rules 6 and 7) | `review`, plus the integration tests of S2-06 and S2-11 | always |
| R6 | Queries are read-only projections (§5 rule 9) | `review` | always |
| R7 | One type per file, file name equals type name (§2 rule 1) | `review` (no analyzer chosen) | always |
| R8 | Time rule beyond banned APIs: timers and delays use `TimeProvider` (§7 rule 4) | `review`; D5 covers the clock reads | always |
| R9 | Integration tests carry the `Integration` trait (§10 rule 3) | `review` | always |

## 12. Decisions Needing Approval

Recommendations with the main alternative. Exact versions are pinned by the first task that uses the tool. Every library is open source under a permissive licence (MIT, Apache 2.0, BSD), consistent with CON-2; each task records the licence of the versions it pins.

| Concern                           | Recommendation                                                                                                                                                                                                                                                                                                                                        | Why                                                                                                                          | Main alternative                                              |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **Test framework**                | xUnit with plain xUnit assertions                                                                                                                                                                                                                                                                                                                     | Most common in .NET, works with Testcontainers; avoids an assertion library whose licence changed to commercial at version 8 | NUnit; Shouldly (MIT)                                         |
| **Containers in tests**           | Testcontainers for .NET (PostgreSQL with PostGIS image, NATS)                                                                                                                                                                                                                                                                                         | Real dependencies, same images as Compose, ADR-0012 §8                                                                       | Shared Compose services (state leaks between tests)           |
| **Architecture tests**            | NetArchTest.Rules                                                                                                                                                                                                                                                                                                                                     | Simple fluent rules for layers and namespaces, runs as a normal test                                                         | ArchUnitNET (more expressive, heavier)                        |
| **Banned APIs**                   | `Microsoft.CodeAnalysis.BannedApiAnalyzers`                                                                                                                                                                                                                                                                                                           | Build-time failure with a clear message                                                                                      | Custom analyzer (more work)                                   |
| **NATS client**                   | `NATS.Net` (official client) inside `libs/messaging` only                                                                                                                                                                                                                                                                                             | Maintained by the NATS project, JetStream support                                                                            | Hand-written protocol (no)                                    |
| **Observability**                 | OpenTelemetry .NET SDK with OTLP exporter and the standard instrumentation packages                                                                                                                                                                                                                                                                   | Vendor neutral, ADR-0012 §7                                                                                                  | Vendor SDK (lock-in)                                          |
| **Logging**                       | `Microsoft.Extensions.Logging` through OpenTelemetry; no extra logging framework                                                                                                                                                                                                                                                                      | One pipeline for logs, traces, and metrics                                                                                   | Serilog (richer sinks, second pipeline)                       |
| **Naming convention for EF Core** | `EFCore.NamingConventions` (snake case)                                                                                                                                                                                                                                                                                                               | Readable SQL, conventional PostgreSQL                                                                                        | Explicit names per property                                   |
| **Edge gateway**                  | YARP                                                                                                                                                                                                                                                                                                                                                  | Already decided in ADR-0012 §6                                                                                               | n/a                                                           |
| **Contract code generation**      | A generator that produces C# models from JSON Schema and OpenAPI, and HTTP clients from OpenAPI. Candidates: NSwag (MIT; models and clients) and Kiota (MIT; clients). Proposal: NSwag, confirmed or replaced by a short spike at the start of S2-04 against the actual specs (`$ref` across files, `allOf`, discriminator-like unions, lenient time) | One tool for models and clients keeps the toolchain small; the spike checks it handles our schemas                           | Kiota for clients plus a separate model generator (two tools) |
| **Project template**              | A reference "hello" service in S2-03 is the template; copy-and-rename, not a `dotnet new` template yet                                                                                                                                                                                                                                                | Fewer moving parts for one developer                                                                                         | `dotnet new` template (after three services)                  |

Decisions that change contracts or module boundaries need their own ADR. None of the choices above do.

---

## 13. Open Points

| #        | Point                                                                                                              | Resolution plan                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| NET-OP-1 | Exact generator and its limits for our schemas | A short spike at the start of S2-04 is a suggested addition to that task (section 12); the result updates §9 and the table in section 12. |
| NET-OP-2 | One `DbContext` and one PostgreSQL schema per `operations` module, and a `Contracts` project per module versus one shared `Operations.Contracts` project (proposals beyond ADR-0002 rule 3) | **Resolved in S2-08:** each module has one implementation project plus a small `<Module>.Contracts` project (its public interface), its own `DbContext`, schema, outbox, and migrations; a shared `Sar.Operations.Kernel` project owns the cross-module stream sequence. See `services/operations/README.md`. |
| NET-OP-3 | How migrations are applied: the `--migrate` run mode and automatic migration in `Development` are proposals compatible with ADR-0006 §7; deployed environments (init container versus a job) are open | Decide with the Kubernetes work (ADR-0012 consequences); Compose uses the `--migrate` run mode. |
| NET-OP-4 | Checks marked **proposed** in section 11 (`dotnet format` and vulnerable-package steps, banned APIs, `CancellationToken` analyzer, health tests, architecture tests in the reference service, route-table capability check, `DbContext` placement, migration drift check, naming test) are not in the scope of S2-03, S2-07, or S2-08 today | Product Owner decides per row: add to the named task, defer, or drop. Rows not approved are removed from section 11 before this document is marked approved. |
