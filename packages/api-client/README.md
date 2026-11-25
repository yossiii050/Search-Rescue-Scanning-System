# @sar/api-client

TypeScript HTTP API clients generated from `contracts/openapi/*.v1.yaml` (ADR-0004, ADR-0008).

Generated files live under `src/generated/` and are never edited by hand.

## Scripts

```bash
npm run generate -w @sar/api-client       # regenerate src/generated/clients.ts from contracts/openapi/
npm run generate:check -w @sar/api-client # fail if committed generated files differ (CI drift check)
npm test -w @sar/api-client               # drift check, build, and unit tests
```
