# Workflows

| Workflow              | Trigger                  | Purpose                                                                                                             |
| --------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`              | every PR, push to `main` | Baseline: .NET build and test, Node format/lint/test/build, secret scan. Passes when there is nothing to build yet. |
| `main-guard.yml`      | push to `main`           | Detects commits that reached `main` without a merged PR (see root README, "Protecting main").                       |
| `_dotnet-service.yml` | `workflow_call`          | Build, test, Docker image build for one .NET service.                                                               |
| `_ts-package.yml`     | `workflow_call`          | Lint, type-check, test, build for one npm workspace.                                                                |

## Adding a per-service workflow (ADR-0012 §3)

When a service or app is created, add a caller with path filters. Changes in `contracts/`, `libs/`, or `packages/` trigger their consumers.

```yaml
name: telemetry
on:
  pull_request:
    paths: ['services/telemetry/**', 'libs/**', 'contracts/**', 'Directory.*.props', 'global.json']
jobs:
  telemetry:
    uses: ./.github/workflows/_dotnet-service.yml
    with:
      path: services/telemetry
      solution: Telemetry.slnx
```

For an npm workspace use `_ts-package.yml` with `workspace: apps/c2-web` and paths `apps/c2-web/**`, `packages/**`, `contracts/**`.

Once per-service workflows exist, make `ci.yml`'s `dotnet` job skip solutions that are already covered, or keep it as the single baseline; record the choice in the PR that adds the first service.
