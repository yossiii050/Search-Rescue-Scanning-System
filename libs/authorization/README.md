# Sar.Authorization

Capability-based authorization for every .NET service (ADR-0013): a capability catalog, bundle configuration, an evaluator with the scope qualifier `E` (Exercise-only), endpoint and hub-method helpers, and a **development-only** authentication handler (D5, architecture §10) that is replaced by `identity` and Keycloak in Sprint 4. Code checks capabilities, never role names.

```csharp
builder.AddSarAuthorization();          // evaluator + bundles; dev handler only if Sar:Authorization:Development:Enabled
// ...
app.UseAuthentication();
app.UseAuthorization();

app.MapPost("/v1/incidents", Handler)
   .RequireCapability(Capabilities.IncidentsCreate,
       http => ValueTask.FromResult(IncidentScope.Of(modeOfRequestedIncident)));   // scope for "E" grants

builder.Services.AddSignalR(o => o.AddFilter<CapabilityHubFilter>());
// on a hub method:  [RequireCapability(Capabilities.C2View)]
```

| Item        | Detail                                                                                                                                                                                                                                                                                                                                  |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catalog     | Sprint 2 subset of SRS Appendix A: `incidents.create`, `c2.view`, `participants.view`, `simulation.manage`, `scan.operate` (`Capabilities`). Appendix A stays the authoritative matrix; add capabilities there first.                                                                                                                   |
| Bundles     | Named bundles of grants (role and trust-level bundles, FR-106) in configuration. The defaults for the subset ship in `bundles.default.json`; `Sar:Authorization:Bundles:<name>` adds or replaces bundles. Bundle names are data, no code refers to them (architecture test).                                                            |
| Evaluation  | Effective capabilities = union of the grants of the principal's bundles (claims `sar:bundle`). A grant with scope `exercise` counts only when the incident scope is Exercise mode; any unrestricted grant wins. Unknown mode: Exercise grants do not apply.                                                                             |
| Denials     | Endpoints: `401` (not authenticated, `auth.token-invalid`) or `403` (`capability.missing`, `capability.scope-not-satisfied`) as Problem Details with a reason code. Hub methods: `HubException` with the reason code. Every denial is a security event (logger category `Sar.Security`, event id 5001; subject id and capability only). |
| Route table | `CapabilityRequirement` endpoint metadata names the capability of every guarded endpoint (a route-table test per service can enforce "a capability on every endpoint").                                                                                                                                                                 |

## Development authentication

For local runs and the Sprint 2 demo only. It authenticates a request with `X-Dev-Principal: <name>` (or `Authorization: Bearer dev:<name>`) as a principal configured in `Sar:Authorization:Development:Principals` (name to bundle names), for example the dev user and the `simulator` client. It is off by default; **enabling it outside the `Development` environment makes the service refuse to start** (options validation at startup, message names `Sar:Authorization:Development:Enabled` and the environment).

```json
{
  "Sar": {
    "Authorization": {
      "Development": {
        "Enabled": true,
        "Principals": {
          "dev": ["incident-commander"],
          "simulator": ["exercise-controller"]
        }
      }
    }
  }
}
```

Limits: no `T` (own team) scope yet; hub methods have no incident scope (the hub filter uses an unknown scope, which is fine for unrestricted capabilities such as `c2.view`).

Tests: `dotnet test libs/authorization/Sar.Authorization.sln`.
