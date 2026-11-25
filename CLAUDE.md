# CLAUDE.md

Search & rescue coverage system: field searchers (phone app, simulator, future hardware) report location; a 3D C2 web map shows honest swept-area coverage. Solo developer plus AI agents; Product Owner is Yossi. Zero budget, open-source stack. Details: [docs/vision.md](docs/vision.md), [docs/srs.md](docs/srs.md).

## Language

Converse with the Product Owner in Hebrew. Write all code, docs, commit messages, PRs, and issues in English.

## Architecture in brief

Read [docs/architecture.md](docs/architecture.md) before any task. Accepted decisions are in [docs/adr/](docs/adr/README.md); interfaces in [docs/icd/](docs/icd/README.md) and `contracts/`.

- Backend: .NET 10, few services, modular inside, database per service, NATS JetStream with transactional outbox (ADR-0001, 0002, 0003, 0006).
- Services: `telemetry`, `operations`, `coverage`, `realtime-gateway`, `identity`, `subject-vault`, `simulator`, `edge-gateway` (architecture §6).
- C2: React + TypeScript (Vite), MapLibre + deck.gl isolated in `map-rendering` (ADR-0008, 0009). Mobile: React Native + Expo (ADR-0010).
- Contracts: REST/JSON + OpenAPI 3.1, AsyncAPI 3, JSON Schema (ADR-0004). Real-time: SignalR plus durable per-recipient downlink (ADR-0005).
- Repo, CI, local dev: [ADR-0012](docs/adr/0012-repository-ci-and-local-development.md). Current work: [docs/backlog/sprint-01.md](docs/backlog/sprint-01.md).

## Mandatory principles

1. **Contract-first.** Change `contracts/` and the ICD first; generate code from specs; never hand-write clients for backend endpoints. Every schema property has `x-classification`. Only additive changes within a version (ADR-0004).
2. **Scanner abstraction.** Phone, simulator, and future hardware are location sources behind the canonical telemetry contract. Nothing downstream may depend on the source type (ADR-0011).
3. **Module boundaries.** No service reads another's database; services talk through events or published APIs. Modules inside `operations` interact through public interfaces only, enforced by architecture tests (ADR-0002). In the C2, only `map-rendering` imports MapLibre or deck.gl; features expose a public index and never import another feature's internals (ADR-0008, 0009).
4. **Tests are part of Definition of Done.** Unit tests always; integration tests when storage or the bus is touched; all CI green; acceptance criteria demonstrated (ADR-0012 §8).
5. **Language-neutral backend.** No display text from the backend, only codes and data; all UI text comes from `packages/i18n` in Hebrew and English (ADR-0017). Check capabilities, never role names (ADR-0013).

## Conventions

- .NET: `net10.0`, nullable enabled, warnings as errors, file-scoped namespaces, central package versions. See `.editorconfig`.
- TypeScript: strict mode; Prettier formatting; CSS logical properties (RTL support, ADR-0008).
- Times in UTC (RFC 3339), metric units, WGS 84 `[lon, lat]`; open catalogs are string codes.
- Contracts and ADR files use kebab-case names. New ADR: use `/new-adr`.
- Secrets are never committed; local config goes in git-ignored `.env` files.

## Workflow

Every task = **GitHub issue → branch → PR with tests → Product Owner approves the merge.**

- Start with `/start-task <issue-number>`. Branch name: `task/<number>-<slug>`, from an up-to-date `main`.
- Use the `qa` subagent for tests and the `reviewer` subagent before opening the PR. The PR uses the template and includes `Closes #<n>`.
- **Never push to `main`.** Branch protection is unavailable on this plan, so `.githooks/pre-push` blocks it; run `scripts/setup.sh` once to enable it. Never merge a PR yourself, force-push, delete branches, or bypass hooks (`--no-verify`) without explicit approval.
- Do not implement beyond the issue's scope. Raise open questions on the issue.

## Commands

```bash
npm ci && npm run format:check && npm run lint && npm test && npm run build
dotnet build && dotnet test      # when .NET solutions exist
docker compose -f deploy/compose/compose.yaml --profile infra up -d
```

Formatting runs automatically after edits (`.claude/settings.json` hooks: `dotnet format` for C#, Prettier for TS/JS/JSON/MD/YAML).
