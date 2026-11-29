# ADR-0012: Repository Structure, CI, and Local Development

| Field   | Value                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------ |
| Status  | **Accepted**                                                                                                             |
| Date    | 2026-11-25                                                                                                               |
| Decider | Yossi (Product Owner)                                                                                                    |
| Related | vision §8.3, CON-1, CON-2, CON-5, A-6, G-7; ADR-0002, ADR-0004, ADR-0008, ADR-0010; NFR-601, NFR-604, NFR-1102, NFR-1104 |

## Context

- vision §8.3: each service is independently buildable, testable, and deployable, with its own folder structure; Docker from the start; Docker Compose for local and dev; automated CI on every change; Kubernetes later.
- Contract-first with code generation (ADR-0004): a contract change affects several consumers at once.
- TypeScript sharing between C2 and mobile (ADR-0010).
- Small, self-contained tasks for developers or AI agents need all context reachable from the docs and the issue.
- Zero budget (CON-2). iOS builds need macOS runners (CON-5, A-6).
- The Product Owner prefers a **private** repository, with the option to change later (G-7).

## Options

| Option                                                       | Pros                                                                                                                                                                                       | Cons                                                                                                           |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| A. Monorepo                                                  | A contract change and all its consumers in one PR; shared TS packages without publishing; full context for AI agents; one issue tracker; service independence preserved by CI path filters | CI needs path filters; the repository grows                                                                    |
| B. Multi-repo (one per service + contracts repo)             | Maximum independence                                                                                                                                                                       | Contract changes span repos and package versions; high overhead for a solo developer; fragmented agent context |
| C. Hybrid (backend + contracts together, frontends separate) | Compromise                                                                                                                                                                                 | Shared TS packages need publishing; gains of neither option                                                    |

## Decision

**Option A: monorepo on GitHub, private.**

### 1. Structure

```
/docs              vision, conops, srs, architecture, adr/, icd/, backlog/, conventions/
/contracts         openapi/, asyncapi/, schemas/   (source of truth, ADR-0004)
/services          telemetry/, operations/, coverage/, realtime-gateway/, identity/, subject-vault/
/simulator
/edge-gateway
/apps              c2-web/, mobile/
/packages          TypeScript shared: api-client (generated), contracts (generated types), i18n, domain
/libs              .NET shared: messaging (IEventBus, outbox), contracts (generated), testing
/deploy            compose/, k8s/ (later)
/spikes            throwaway experiments (not built by product CI)
```

Each service and app folder contains its own solution or package manifest, `Dockerfile` (where deployable), tests, and `README.md`.

### 2. Repository visibility

- **Private.** Visibility can be changed later without restructuring.
- Secrets are never committed (local `.env` files are git-ignored), and CI runs a secret scanner on every PR, so that making the repository public later does not expose history.

### 3. CI: GitHub Actions (Linux runners)

- One workflow per service and per app, triggered by **path filters**. Changes in `contracts/`, `libs/`, or `packages/` trigger all their consumers.
- Every PR runs: build, unit tests, architecture tests, contract tests and contract breaking-change check, lint, secret scan, and Docker image build for affected services.
- Linux runners only, to stay within the private-repository allowance.
- **Branching:** trunk-based; short-lived branches; merge to `main` only through a PR with all checks green.

### 4. iOS builds: Codemagic (free tier)

- iOS unsigned builds run on Codemagic's free macOS minutes (vision A-6), triggered manually or on mobile-app changes to `main`, not on every PR.
- Android builds run on GitHub Actions (Linux).
- If the Product Owner later arranges a Mac and a paid Apple account (ADR-0010 §6), this section is revisited.

### 5. Local development: Docker Compose

Compose profiles:

- `infra`: PostgreSQL + PostGIS, NATS (JetStream), Keycloak (from the identity sprint), and the standalone Aspire Dashboard for logs, traces, and metrics through OpenTelemetry.
- `services`: all backend services and the edge gateway.
- `full`: everything, including the simulator and the C2 web app.

Daily workflow: run `infra` in Compose; run the service under development from the IDE with a debugger.

### 6. Edge gateway: YARP

- A small .NET service built on YARP is the single external entry point: TLS termination (NFR-601), routing to services, CORS for browser clients (ADR-0004), and edge rate limiting (NFR-604).
- Local TLS uses development certificates.

### 7. Observability

All services emit OpenTelemetry logs, traces, and metrics from their first commit. Locally they go to the Aspire Dashboard. The production backend is a deferred decision.

### 8. Definition of Done (enforced where automatable)

- Code, tests (unit; integration where the task touches storage or the bus), contract updates, and docs updated in the same PR.
- All CI checks green.
- Acceptance criteria of the task demonstrated.

## Consequences

- Sprint 0 closes with the repository skeleton: folder structure, CI templates, Compose `infra` profile, conventions documents.
- The private-repository Actions allowance must be monitored. If it becomes a constraint, options are: make the repository public, reduce CI scope, or a paid plan (each requires a Product Owner decision).
- Kubernetes manifests (`deploy/k8s/`) are a future epic; images and configuration are built to be Kubernetes-ready (environment-based configuration, health endpoints, stateless processes).
