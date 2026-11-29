# ADR-0002: Service Decomposition: Few Services, Modular Inside

| Field   | Value                                                                                                                           |
| ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Status  | **Accepted**                                                                                                                    |
| Date    | 2026-11-25                                                                                                                      |
| Decider | Yossi (Product Owner)                                                                                                           |
| Related | vision §8.2, §8.3, R-8; FR-211, FR-213, FR-501, FR-607, FR-709, FR-1006; NFR-202, NFR-801, NFR-802, NFR-803, NFR-1101, NFR-1104 |

## Context

- vision §8.3 requires a microservices architecture: each service independently buildable, testable, and deployable.
- vision R-8 warns that microservices add operational complexity for a solo developer, and its mitigation is to **start with a small number of services**.
- Several MVP workflows span multiple functional areas and must be consistent: End search (FR-211: tasks, participations, broadcast, log), Close (FR-213: accountability, log), stale-action rejection (FR-709).
- Some areas have distinct runtime characteristics: telemetry ingestion is high-volume and must keep working when other parts fail (NFR-802, NFR-803); coverage computation is CPU-heavy and rebuildable (FR-607); sensitive subject data requires hard separation (FR-1006, vision §8.2).

## Options

| Option                                                                                     | Pros                                                                                                                                                | Cons                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. One microservice per SRS functional area (~10 services)                                 | Literal match to §8.3; maximum independence                                                                                                         | R-8 at full strength; FR-211/FR-213 become distributed sagas; FR-709 hard across services; slows early sprints                                                            |
| B. Modular monolith (single backend deployable)                                            | Fastest to build; in-process transactions; simple debugging                                                                                         | Requires changing vision §8.3; weaker fault isolation (NFR-803); telemetry load and coverage CPU share a process with C2 operations; restart affects everything (NFR-801) |
| C. Few services split by runtime characteristics and data sensitivity, each modular inside | Satisfies §8.3 and R-8; isolation where NFRs require it; cross-area workflows stay transactional inside one service; modules can be extracted later | `operations` is the largest unit and needs enforced internal boundaries; some flows (block, kill-switch) still cross services via events                                  |

## Decision

**Option C.** The backend consists of the following services:

| Service            | Internal modules                                                        | Reason for separation                                                                                          | Introduced            |
| ------------------ | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------- |
| `telemetry`        | Telemetry (field ingress)                                               | High volume; sole device ingress (FR-501); persist-before-ack (NFR-802); must survive other failures (NFR-803) | Sprint 1              |
| `realtime-gateway` | Realtime Delivery                                                       | Connection management; independent scale-out (NFR-202); per-recipient filtering (NFR-702)                      | Sprint 1              |
| `operations`       | Incident, Participation & Teams, Tasking, Alerts & Messaging, Event Log | Cross-area workflows in one transaction (FR-211, FR-213, FR-709)                                               | Sprint 1 (minimal)    |
| `coverage`         | Coverage                                                                | CPU-heavy; rebuildable from telemetry (FR-607); failure isolation                                              | Sprint 2              |
| `identity`         | Identity & Access                                                       | Security boundary; may wrap an external IdP (ADR on identity)                                                  | Sprint 2–3            |
| `subject-vault`    | Subject Vault                                                           | Hard separation of sensitive subject data (FR-1006)                                                            | With subject profiles |
| `simulator`        | Simulator                                                               | External client of the public telemetry contract only (NFR-1101)                                               | Sprint 1              |

Rules:

1. **Database per service.** No service reads or writes another service's database. In local and dev environments, databases may share one database server instance, with separate databases and credentials. `subject-vault` always uses separate credentials.
2. **Inter-service communication** is asynchronous through the event bus (ADR-0003) by default. Synchronous calls between services are allowed only for queries where no event-driven read model is reasonable, and each such call is listed in the ICD.
3. **Modules inside a service** (especially `operations`) are separate projects with explicit public interfaces. Boundaries are enforced by automated architecture tests in CI. A module never accesses another module's tables directly.
4. A module may be extracted into its own service later without changing external contracts (NFR-1104).
5. An edge gateway (reverse proxy) is the single external entry point for TLS termination and routing (NFR-601). Its implementation is decided in the repo/CI/local-dev ADR.

## Consequences

- vision §8.3 is satisfied without change; R-8 mitigation is followed.
- Sprint 1 needs only `telemetry`, `realtime-gateway`, a minimal `operations`, and `simulator`.
- `operations` requires architecture tests from its first commit.
- Cross-service flows (global block, removal, kill-switch, check-out confirmation) are defined as event sequences in the ICD.
- Each service has its own folder, solution, Dockerfile, tests, and CI job.
