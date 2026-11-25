# CLAUDE.md

Search & rescue coverage system: field searchers (phone app, simulator, future hardware) report location; a 3D C2 web map shows honest swept-area coverage. Solo developer plus AI agents; Product Owner is Yossi. Zero budget, open-source stack. Details: [docs/vision.md](docs/vision.md), [docs/srs.md](docs/srs.md).

## Language

Converse with the Product Owner in Hebrew. Write all code, docs, commit messages, PRs, and issues in English.

## Documentation is the spec

All design lives in `docs/`. Read the relevant docs before starting any task:

- [docs/vision.md](docs/vision.md), [docs/conops.md](docs/conops.md): what and why
- [docs/srs.md](docs/srs.md): requirements (FR-xxx, NFR-xxx) with acceptance criteria
- [docs/architecture.md](docs/architecture.md): modules, boundaries, data flow
- [docs/adr/](docs/adr/README.md): architectural decisions (binding)
- [docs/icd/](docs/icd/README.md): interface contracts (binding)
- [docs/backlog/](docs/backlog/epics.md): epics and sprint tasks

Design and planning happen outside this repo, in a separate architecture/consultation workspace. This repo is the single source of truth, and design outputs from there are committed here.

## Architecture in brief

Read [docs/architecture.md](docs/architecture.md) before any task. Accepted decisions are in [docs/adr/](docs/adr/README.md); interfaces in [docs/icd/](docs/icd/README.md) and `contracts/`.

- Backend: .NET 10, few services, modular inside, database per service, NATS JetStream with transactional outbox (ADR-0001, 0002, 0003, 0006).
- Services: `telemetry`, `operations`, `coverage`, `realtime-gateway`, `identity`, `subject-vault`, `simulator`, `edge-gateway` (architecture §6).
- C2: React + TypeScript (Vite), MapLibre + deck.gl isolated in `map-rendering` (ADR-0008, 0009). Mobile: React Native + Expo (ADR-0010).
- Contracts: REST/JSON + OpenAPI 3.1, AsyncAPI 3, JSON Schema (ADR-0004). Real-time: SignalR plus durable per-recipient downlink (ADR-0005).
- Repo, CI, local dev: [ADR-0012](docs/adr/0012-repository-ci-and-local-development.md). Current work: [docs/backlog/sprint-01.md](docs/backlog/sprint-01.md).

## Rules

1. **Do not change architectural decisions or requirements.** Never modify, contradict, or work around an ADR, an ICD contract, or an SRS requirement. Never delete or weaken a requirement.
2. **When something does not fit, stop and record it.** If a task is ambiguous, contradicts a doc, or forces an assumption, add an entry to [docs/open-questions.md](docs/open-questions.md) and tell the user. Do not silently pick an interpretation.
3. **Small doc corrections are allowed** only when they follow directly from implementation and do not change a decision (for example a typo or a missing field type in an ICD that is already implied). List every such change in the commit message.
4. **Contract-first.** Implement against the interfaces defined in `docs/icd/` and `contracts/`; generate code from specs and never hand-write clients for backend endpoints. Every schema property has `x-classification`; only additive changes within a version (ADR-0004). If a contract needs to change, record an open question; do not change it unilaterally.
5. **Respect module boundaries** as defined in `docs/architecture.md`. A task in one module must not modify another module's internals. No service reads another's database; modules inside `operations` interact through public interfaces only, enforced by architecture tests (ADR-0002). In the C2, only `map-rendering` imports MapLibre or deck.gl, and features expose a public index (ADR-0008, 0009).
6. **Location source abstraction.** All location input goes through the generic scanner interface (ADR-0011). Never couple code to a specific source (phone, simulator, hardware).
7. **Language-neutral backend.** No display text from the backend, only codes and data; all UI text comes from `packages/i18n` in Hebrew and English (ADR-0017). Check capabilities, never role names (ADR-0013).

## Definition of Done

A task is done only when:

- [ ] All acceptance criteria in the task are met
- [ ] Automated tests cover the new behavior and pass (unit always; integration when storage or the bus is touched; ADR-0012 §8)
- [ ] CI is green
- [ ] No ADR, ICD, or SRS item was violated
- [ ] Any doc correction or open question is committed alongside the code
- [ ] Commit message references the task ID and related FR/NFR IDs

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
- Work one task at a time, in the order given in the current `docs/backlog/sprint-NN.md`.
- Before coding, briefly restate the task, the docs it depends on, and any assumption.
- Do not implement beyond the issue's scope.
- At the end of a task, summarize what was done, what was tested, and any open questions raised.

## Commands

```bash
npm ci && npm run format:check && npm run lint && npm test && npm run build
dotnet build && dotnet test      # when .NET solutions exist
docker compose -f deploy/compose/compose.yaml --profile infra up -d
```

Formatting runs automatically after edits (`.claude/settings.json` hooks: `dotnet format` for C#, Prettier for TS/JS/JSON/MD/YAML).
