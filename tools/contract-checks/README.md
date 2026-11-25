# contract-checks

Automated checks for `contracts/` (ADR-0004, NFR-701, NFR-1102):

| Command                                                 | What it does                                                                                                                                          |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint -w @sar/contract-checks`                  | `x-classification` on every property; JSON Schemas compile; examples validate (`*.invalid.json` must fail); Redocly lint (OpenAPI); AsyncAPI validate |
| `npm run breaking -w @sar/contract-checks -- [baseRef]` | Compares every spec with the version on `origin/main` (default) and fails on a breaking change                                                        |
| `npm test -w @sar/contract-checks`                      | Unit tests of the checks                                                                                                                              |

Examples live in `contracts/examples/` and are named `<schemaFile>.<Definition>.<label>.json`, for example `location.LocationBatch.minimal.json`.
