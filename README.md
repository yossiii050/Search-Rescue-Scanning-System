# Search & Rescue Scanning System

A search-and-rescue coverage system: field searchers (phone app or simulator) report their location, and a 3D C2 web map shows who has searched which area, with honest coverage estimates. Microservices on .NET 10, React C2, React Native mobile.

Start with [docs/vision.md](docs/vision.md), then [docs/architecture.md](docs/architecture.md). All documents are indexed in [docs/README.md](docs/README.md).

## Repository layout (ADR-0012)

| Folder          | Content                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `docs/`         | Vision, ConOps, SRS, architecture, [ADRs](docs/adr/README.md), [ICDs](docs/icd/README.md), [backlog](docs/backlog/epics.md) |
| `contracts/`    | OpenAPI, AsyncAPI, JSON Schema: the source of truth for interfaces                                                          |
| `services/`     | Backend .NET services                                                                                                       |
| `simulator/`    | Simulated searchers                                                                                                         |
| `edge-gateway/` | YARP entry point                                                                                                            |
| `apps/`         | `c2-web`, `mobile`                                                                                                          |
| `packages/`     | Shared TypeScript packages                                                                                                  |
| `libs/`         | Shared .NET libraries                                                                                                       |
| `deploy/`       | Docker Compose (Kubernetes later)                                                                                           |
| `spikes/`       | Throwaway experiments                                                                                                       |
| `tools/`        | Developer tooling (added beyond ADR-0012 §1 for the Sprint 1 fixture generator)                                             |

## Prerequisites

- Node.js 22 (see `.nvmrc`)
- .NET 10 SDK (see `global.json`)
- Docker with Compose

## Run locally

```bash
./scripts/setup.sh        # Windows: ./scripts/setup.ps1
docker compose -f deploy/compose/compose.yaml --profile infra up -d
```

`setup` enables the versioned git hooks and installs Node dependencies. The `infra` profile starts PostgreSQL + PostGIS, NATS with JetStream, and the Aspire Dashboard at http://localhost:18888 (details in [deploy/compose](deploy/compose/README.md)). Run the service you are working on from your IDE.

Run the C2 web app (supports both a recorded fixture feed and the live backend feed via `docker compose --profile full up`): `npm run dev -w @sar/c2-web` (http://localhost:5173). Full step-by-step instructions for the Sprint 1 (recorded feed) and Sprint 2 (live feed) demos are in the [demo runbook](docs/runbooks/sprint-02-demo.md); the Sprint 3 coverage demo is in the [Sprint 3 runbook](docs/runbooks/sprint-03-demo.md); see also [apps/c2-web](apps/c2-web/README.md), [deploy/compose](deploy/compose/README.md), [tools/demo](tools/demo/README.md), and [tests/e2e](tests/e2e/README.md).

Everyday commands:

```bash
npm run format:check   # Prettier (npm run format to fix)
npm run lint
npm test
npm run build
dotnet build && dotnet test   # once .NET solutions exist
```

## Codespaces and devcontainers

Open the repository in GitHub Codespaces (Code → Codespaces → Create) or in VS Code with the Dev Containers extension. `.devcontainer/devcontainer.json` provides:

- .NET 10 SDK, Node.js LTS, GitHub CLI, Claude Code
- Docker-in-Docker, so `docker compose -f deploy/compose/compose.yaml --profile infra up -d` works inside the container
- `scripts/setup.sh` on creation: git hooks enabled (pushes to `main` are blocked) and `npm ci` done

Forwarded ports: 5173 (C2 web app, Vite), 5432 (PostgreSQL), 4222 and 8222 (NATS), 18888 (Aspire Dashboard), 4317 (OTLP). Run `claude` in the terminal and sign in once per Codespace. The container is not built or tested by CI; if a feature fails to install, rebuild with Codespaces: Full Rebuild Container.

## Workflow

Every change: **GitHub issue → branch → pull request with tests → Product Owner approves the merge.**

1. Pick an issue (backlog tasks are in the `Sprint 1` milestone).
2. Branch from an up-to-date `main`: `task/<issue-number>-<short-slug>`.
3. Implement with tests; update contracts first when an interface changes.
4. Open a PR using the template (`Closes #<n>`), wait for green CI.
5. The Product Owner reviews and merges (squash).

## Protecting `main`

The repository is private on GitHub Free, where branch protection and rulesets are not available (the API returns HTTP 403). Instead:

- **Client-side:** `.githooks/pre-push` blocks any push to `main`. `scripts/setup.sh` (or `setup.ps1`) enables it with `git config core.hooksPath .githooks`. Do not bypass it with `--no-verify`.
- **Detective:** the `Main guard` workflow fails when a commit lands on `main` without a merged pull request.
- **Process:** merging is done by the Product Owner on GitHub. Recommended repository settings: squash merge only, delete branches on merge.

If the repository becomes public or moves to a paid plan, enable branch protection with required checks and remove this section.

## Claude Code

Agent-neutral project rules are in [AGENTS.md](AGENTS.md); Claude Code specifics are in [CLAUDE.md](CLAUDE.md), which imports it. Subagents (`reviewer`, `qa`) are in `.claude/agents/`; skills (`/start-task`, `/new-adr`) are in `.claude/skills/`.
