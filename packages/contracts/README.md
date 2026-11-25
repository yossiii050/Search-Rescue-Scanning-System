# @sar/contracts

TypeScript types and runtime validators **generated** from `contracts/schemas` (ADR-0004). Nothing in `src/generated/` is edited by hand.

```bash
npm run generate -w @sar/contracts       # regenerate src/generated after a schema change
npm test -w @sar/contracts               # drift check, build, tests
npx sar-validate-fixture fixture.json    # validate mock fixtures (exit 1 if invalid); needs `npm run build -w @sar/contracts` first
```

## What it provides

- Types for every definition, for example `AnyLiveMessage` (a union discriminated by `type`), `MockFixture`, `IncidentSummary`, `TelemetrySnapshotItem`, `PriorityEvent`.
- `validateFixture(data)`: shape, every snapshot, every live message against its own variant, and play order (`offsetMs` ascending). Errors carry JSON-pointer paths.
- `validateLiveMessage(data)`, `validateTelemetrySnapshot`, `validateCoverageSnapshot`, `validateOperationsSnapshot`, and `validatorFor<T>(file, definition)` for any other definition.
- `schemas`, `liveMessageVariants`: the JSON Schemas the validators use.

```ts
import { validateFixture, type AnyLiveMessage } from '@sar/contracts';

const result = validateFixture(JSON.parse(text));
if (!result.ok) throw new Error(formatIssues(result.issues));
```

## How it stays correct

- `npm test` runs `generate:check`: it fails when the committed files differ from what the generator produces from `contracts/schemas`. Run `npm run generate` and commit.
- Tests include invalid fixtures (`test-fixtures/invalid-*.fixture.json`) that must fail, and compile-time checks (`@ts-expect-error`) that the types reject what the contracts reject.
- CI runs this through the root `npm test` and `npm run build`.

The generator merges all definitions of the schema files into one namespace; a duplicate definition name fails generation.
