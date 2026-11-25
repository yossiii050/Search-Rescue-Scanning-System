# contract-checks

Automated checks for `contracts/` (ADR-0004, NFR-701, NFR-1102):

| Command                                                 | What it does                                                                                                                                          |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint -w @sar/contract-checks`                  | `x-classification` on every property; JSON Schemas compile; examples validate (`*.invalid.json` must fail); Redocly lint (OpenAPI); AsyncAPI validate |
| `npm run breaking -w @sar/contract-checks -- [baseRef]` | Compares every spec with the version on `origin/main` (default) and fails on a breaking change                                                        |
| `npm test -w @sar/contract-checks`                      | Unit tests of the checks                                                                                                                              |

Examples live in `contracts/examples/` and are named `<schemaFile>.<Definition>.<label>.json`, for example `location.LocationBatch.minimal.json`.

## Scope and limits

- **High-water mark:** a container's class must equal the highest class declared anywhere inside it (through `$ref` by path or `$id`, and all applicator keywords). An unresolved `$ref` fails the check.
- **`normalizeTime`** is the reference for the input-time rule; it rejects out-of-range values instead of rolling them over.
- **Classification** covers every entry of a `properties` map in JSON Schemas and in inline schemas of OpenAPI and AsyncAPI documents. OpenAPI parameters and response headers are not schema properties and are not checked.
- **Linters:** Redocly runs with the `minimal` ruleset; the AsyncAPI CLI validates structure. The AsyncAPI CLI's usage metrics are switched off.
- **Breaking changes** are detected structurally on the raw documents (`$ref`s are not resolved). Added keywords on an existing definition, removed or changed keys, `required` changes in either direction, removed files, and appended `allOf` / `security` / required parameters are flagged. Relaxations are flagged as well, because they are not additive. A new major version is a new file, which is never compared with the old one.
