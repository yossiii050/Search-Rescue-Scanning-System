# contracts

Source of truth for every interface (ADR-0004): OpenAPI 3.1 in `openapi/`, AsyncAPI 3 in `asyncapi/`, shared JSON Schema in `schemas/`. Code is generated from these specs. Prose lives in `docs/icd/`.

Every schema property carries `x-classification`. Within a major version only additive, optional changes are allowed.
