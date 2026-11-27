# contracts

Source of truth for every interface (ADR-0004): OpenAPI 3.1 in `openapi/`, AsyncAPI 3 in `asyncapi/`, shared JSON Schema 2020-12 in `schemas/`, valid and invalid examples in `examples/`. Code is generated from these specs. Prose lives in `docs/icd/`.

Rules:

- Every schema property carries `x-classification` (`Public`, `Internal`, `Personal`, `Sensitive`).
- Within a major version only additive, optional changes are allowed. Breaking changes need a new version and an ADR.
- Open catalogs are string codes (kebab-case), never closed enums (NFR-1103).
- Contracts carry codes and data, never display text (NFR-1002).
- Classification follows the rules in `docs/icd/README.md`, including the high-water mark. Request times use `TimeInput` (lenient), everything the server emits uses `Time` (strict).

| Schema file                         | Content                                                                            | ICD        |
| ----------------------------------- | ---------------------------------------------------------------------------------- | ---------- |
| `schemas/common.schema.json`        | `Uuid`, `Time`, `Code`, `Problem`, GeoJSON geometries                              | ICD README |
| `schemas/location.schema.json`      | `LocationBatch`, `LocationReport`, `BatchResult`, `PriorityEvent`                  | ICD-001    |
| `schemas/downlink.schema.json`      | `Downlink`, `DownlinkMessage`, `DownlinkConfig`, `DownlinkAck`                     | ICD-001    |
| `schemas/c2.schema.json`            | Live messages, snapshots, `MockFixture`                                            | ICD-002    |
| `schemas/events.schema.json`        | Bus event envelope and payloads                                                    | ICD-003    |
| `schemas/operations.schema.json`    | `operations` API requests and responses, bus event payloads                        | ICD-004    |
| `schemas/identity.schema.json`      | `identity` API requests and responses, bus event payloads                          | ICD-005    |
| `schemas/subject-vault.schema.json` | `subject-vault` API and event payloads (the only home of Sensitive subject fields) | ICD-006    |

Checks (`tools/contract-checks`, run in CI): `npm run lint -w @sar/contract-checks` and `npm run breaking -w @sar/contract-checks`. Examples are named `<schemaFile>.<Definition>.<label>.json`; a file named `*.invalid.json` must fail validation.
