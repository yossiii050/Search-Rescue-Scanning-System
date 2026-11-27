# Sar.Contracts

.NET models and HTTP clients **generated** from `contracts/` (ADR-0004, `docs/conventions/dotnet.md` §9). Never edit `src/Sar.Contracts/Generated/`.

| Output                   | Source                                                                          | Content                                                                                                                                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Generated/Models.g.cs`  | `contracts/schemas/*.schema.json`, event schemas of `contracts/asyncapi/*.yaml` | Sealed records (`required` for required properties, nullable for optional ones); `oneOf` unions with a `type` discriminator are abstract records with System.Text.Json polymorphism                                                   |
| `Generated/Clients.g.cs` | `contracts/openapi/*.v1.yaml`                                                   | `TelemetryClient`, `OperationsClient`, `CoverageClient`: one method per operation (`<OperationId>Async`), path and query parameters, typed request and response, `SarApiException` with the Problem Details on any non-success status |

Hand-written (not generated): `ContractJson` (serializer options), `ContractTimeConverter` (time rule), `SarApiException`.

## Commands

```bash
node libs/contracts/scripts/generate.mjs            # regenerate
node libs/contracts/scripts/generate.mjs --check    # CI: fail if the committed files are out of date
dotnet test libs/contracts/Sar.Contracts.sln
```

## Rules and limits

- **Time (OQ-007):** every `date-time` property uses `ContractTimeConverter`: any RFC 3339 input (any precision and offset) is normalized to UTC milliseconds; output is always `yyyy-MM-ddTHH:mm:ss.fffZ`; out-of-range values are rejected.
- **Not generated:** validation keywords (ranges, patterns, `dependentRequired`), `if/then` rules, and non-string `const` values (for example `isEstimate`). The JSON Schemas and `npm run lint -w @sar/contract-checks` enforce them; generated models do not.
- **Explicit null:** `PATCH` bodies where `null` clears a field (`EditSubjectRequest`, `EditReferencePointRequest`) cannot be told from an absent field by a generated record; servers read those bodies as raw JSON, and their examples are named `*.null-clears.json` and skipped by the round-trip test.
- **Pass-through:** GeoJSON geometry, `Position`, and free-form objects are `JsonElement`.
- **Not supported yet:** the `Content-Encoding: gzip` header of the upload endpoints (the generated client sends uncompressed JSON), unknown live message types (deserialization fails; the C2 is not a .NET client).
- **Round trip:** `ExampleRoundTripTests` deserializes and re-serializes every valid file in `contracts/examples/` and compares the documents.
- **Tool choice:** NJsonSchema and quicktype were tried first (S2-04 spike): NJsonSchema does not read `$defs` and produced uncompilable code for `allOf` overrides; quicktype failed on `allOf`. The generator is therefore a small script of this repository.
