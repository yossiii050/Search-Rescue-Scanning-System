# Workflows

| Workflow                 | Trigger                                | Purpose                                                                                                             |
| ------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`                 | every PR, push to `main`               | Baseline: .NET build and test, Node format/lint/test/build, secret scan. Passes when there is nothing to build yet. |
| `main-guard.yml`         | push to `main`                         | Detects commits that reached `main` without a merged PR (see root README, "Protecting main").                       |
| `_dotnet-service.yml`    | `workflow_call`                        | Build, test, Docker image build for one .NET service.                                                               |
| `_ts-package.yml`        | `workflow_call`                        | Lint, type-check, test, build for one npm workspace.                                                                |
| `service-hello.yml`      | PR, paths of the service               | Reference service of the .NET template (S2-03): build, test, image (build context: repository root).                |
| `lib-authorization.yml`  | PR, paths of the library               | Capability authorization and development authentication (`libs/authorization`): build and test, no image.           |
| `lib-hosting.yml`        | PR, paths of the library               | Shared hosting defaults (`libs/hosting`): build and test, no image.                                                 |
| Workflow                 | Trigger                                | Purpose                                                                                                             |
| ---------------------    | ------------------------               | ------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`                 | every PR, push to `main`               | Baseline: .NET build and test, Node format/lint/test/build, secret scan. Passes when there is nothing to build yet. |
| `main-guard.yml`         | push to `main`                         | Detects commits that reached `main` without a merged PR (see root README, "Protecting main").                       |
| `_dotnet-service.yml`    | `workflow_call`                        | Build, test, Docker image build for one .NET service.                                                               |
| `_ts-package.yml`        | `workflow_call`                        | Lint, type-check, test, build for one npm workspace.                                                                |
| `service-hello.yml`      | PR, paths of the service               | Reference service of the .NET template (S2-03): build, test, image (build context: repository root).                |
| `lib-messaging.yml`      | PR, paths of the library               | Event bus (`libs/messaging`): build and test (NATS in Testcontainers), no image.                                    |
| `lib-contracts.yml`      | PR, paths of the library               | Generated .NET contract code (`libs/contracts`): build and test, no image.                                          |
| `service-operations.yml` | PR, paths of the service and `libs/**` | `operations` service: build, test (PostgreSQL and NATS in Testcontainers), image (context: repository root).        |
| `lib-hosting.yml`        | PR, paths of the library               | Shared hosting defaults (`libs/hosting`): build and test, no image.                                                 |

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

**Choice (S2-03):** `ci.yml` stays as the baseline that builds and tests every solution on every PR. Per-service workflows add the path-filtered image build and the per-service check name. A service that uses shared libraries passes `context: .` so its Dockerfile can copy them.
