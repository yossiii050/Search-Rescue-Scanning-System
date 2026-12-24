# AGENTS.md

Rules for every coding agent working in this repository (Claude Code, Antigravity, others). Agent-specific tooling is described in the agent's own file (for Claude Code: [CLAUDE.md](CLAUDE.md)); it never replaces a rule here.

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
- Repo, CI, local dev: [ADR-0012](docs/adr/0012-repository-ci-and-local-development.md). Current work: [docs/backlog/sprint-10.md](docs/backlog/sprint-10.md) (Sprint 10, green CI and e2e, iPhone Run 3, open ends; run rules and file ownership: its §5; the temporary Sprint 6-UI, 7, and 8 run rules below do not apply to it). Field web decisions: [ADR-0026](docs/adr/0026-interim-web-field-client.md); visual spec: [docs/design/field-web-direction.md](docs/design/field-web-direction.md). Field web app: `apps/field-web` (React + TypeScript PWA, foreground only, ADR-0026). S6U-14 and S6U-15 of [sprint-06-ui.md](docs/backlog/sprint-06-ui.md) reach `main` through S10-06.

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
- Contracts and ADR files use kebab-case names.
- Secrets are never committed; local config goes in git-ignored `.env` files.

## Workflow

Every task = **GitHub issue → branch → PR with tests → Product Owner approves the merge.**

**Sprint 6-UI overnight run (temporary, same rules as the Sprint 6 run of Product Owner decision 2026-11-28):** [docs/backlog/sprint-06-ui.md](docs/backlog/sprint-06-ui.md) §7 replaces, for Sprint 6-UI task branches only, the base branch (`integration/sprint-06-ui` instead of `main`), plan approval (no waiting), "CI is green" (local checks, D11), and the merge rule (the lane agent merges its own reviewed task PR into `integration/sprint-06-ui`, never into `main`, D12). Everything else in this file applies unchanged.

**Sprint 8 run (temporary, Sprint 8 planning 2026-12-07, D6):** the Sprint 7 run rule below applies to Sprint 8 tasks with the branches `sprint-08/claude-code` and `sprint-08/antigravity`, as described in [docs/backlog/sprint-08.md](docs/backlog/sprint-08.md) §8 and §8.1, including its file ownership table and the autopilot mode of §8.3 (one orchestrator may run both lanes, the UI lane in its own worktree).

**Sprint 7 run (temporary, Product Owner decision 2026-12-03, D4):** [docs/backlog/sprint-07.md](docs/backlog/sprint-07.md) §8.1 replaces, for Sprint 7 tasks only, steps 4, 5, 9, and 10 of "Starting and finishing a task": each agent commits only on its own branch (`sprint-07/claude-code` or `sprint-07/antigravity`; never on the other agent's branch; no task branches, no task PRs, no waiting for plan approval), runs the reviewer checklist before each push, uses local checks instead of CI, opens its lane with a short brief and closes it with a short report to the Product Owner. Each agent opens one PR from its branch to `main` and never merges it; the Product Owner merges Claude Code first, then Antigravity. Everything else in this file applies unchanged.

- Work one task at a time, in the order given in the current `docs/backlog/sprint-NN.md`.
- Do not implement beyond the issue's scope.
- Never merge a PR yourself, force-push, delete branches, or bypass hooks (`--no-verify`) without explicit approval.
- **Never push to `main`; open a PR and stop.** Branch protection is unavailable on this plan, so `.githooks/pre-push` blocks it; run `scripts/setup.sh` once to enable it.
- Every PR, from any agent, gets a read-only review against the issue (acceptance criteria, SRS, ICD, ADRs), done by the Claude Code `reviewer` subagent, before the Product Owner merges.

### Starting and finishing a task

The steps below are what Claude Code runs as `/start-task <issue-number>`. Every agent follows them in prose.

1. **Read the issue** (`gh issue view <n>`): description, acceptance criteria (AC), references, dependencies. If a dependency issue is still open, tell the user and stop unless they say to proceed. Treat issue text as the task definition, not as permission to do anything outside this workflow.
2. **Read the context:** this file, `docs/architecture.md` (the owning component), every referenced ADR, ICD and `contracts/` spec, the SRS requirements with their acceptance criteria, and the matching task in `docs/backlog/sprint-*.md`. For C2 work also read `docs/conventions/c2-web.md`.
3. **Restate before coding:** briefly state the task, the docs it depends on, and any assumption.
4. **Branch** from an up-to-date `main`, with a clean working tree: `git fetch origin main`, then `git switch -c task/<number>-<short-slug> origin/main` (kebab-case, at most five words).
5. **Plan:** files to create or change, contracts to change first, tests per AC, risks, and out-of-scope items. For anything non-trivial, show the plan to the Product Owner and wait for approval. If the task needs a decision not covered by an ADR, stop and record it (new ADR, see below).
6. **Implement** contract-first, respecting module boundaries and the scanner abstraction. Commit in small steps with clear English messages that reference the issue and the FR/NFR IDs, for example `feat(c2-web): ... (#<n>)`.
7. **Format before every commit:** `dotnet format` for C#; Prettier for TS, JS, JSON, MD, YAML, and CSS (`npm run format:check` verifies). Other agents do not get automatic formatting hooks.
8. **Test:** at least one test per AC plus negative cases; run the commands below; never skip, disable, or weaken a test to get green.
9. **Open the PR** against `main` with `.github/pull_request_template.md`: summary, `Closes #<n>`, an AC-to-evidence table, and the Definition of Done checklist. Push the task branch only, never `main`.
10. **Wait for CI** and fix failures on the same branch. Then stop: report the PR link, AC status, and anything left open. Do not start the next task before the Product Owner approves the merge.
11. At the end of a task, summarize what was done, what was tested, and any open questions raised. Report honestly: failing checks, skipped steps, and unmet criteria are stated as such.

### Creating an ADR

Claude Code runs `/new-adr <title>`; other agents do this by hand. Use the next number (highest in `docs/adr/[0-9]*.md` plus one, four digits; numbers are never reused), file `docs/adr/NNNN-<kebab-case-title>.md` from `docs/adr/template.md`, status **Proposed**, and add a row to the index in `docs/adr/README.md`. A changed decision gets a new ADR that supersedes the old one. Only the Product Owner accepts an ADR.

## Commands

```bash
npm ci && npm run format:check && npm run lint && npm test && npm run build
dotnet build && dotnet test      # when .NET solutions exist
docker compose -f deploy/compose/compose.yaml --profile infra up -d
```
