# Sar.Authorization

Capability-based authorization for every .NET service (ADR-0013): a capability catalog, bundle configuration, an evaluator with the scope qualifier `E` (Exercise-only), endpoint and hub-method helpers, bearer-token validation for the Keycloak realm `sar`, the identity read model fed from the `IDENTITY` stream (Sprint 4, D9), and a **development-only** authentication handler (D5, architecture §10) that answers only in the `Development` environment and in tests. Code checks capabilities, never role names.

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

| Item            | Detail                                                                                                                                                                                                                                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Catalog         | Sprint 2 subset of SRS Appendix A plus `incidents.settings.edit` (Sprint 3, FR-612): `incidents.create`, `incidents.settings.edit`, `c2.view`, `participants.view`, `simulation.manage`, `scan.operate` (`Capabilities`). Appendix A stays the authoritative matrix; add capabilities there first.                                                                                   |
| Bundles         | Named bundles of grants (role and trust-level bundles, FR-106) in configuration. The defaults for the subset ship in `bundles.default.json`; `Sar:Authorization:Bundles:<name>` adds or replaces bundles. Bundle names are data, no code refers to them (architecture test).                                                                                                         |
| Evaluation      | Effective capabilities = union of the grants of the principal's bundles (claims `sar:bundle`). A grant with scope `exercise` counts only when the incident scope is Exercise mode; any unrestricted grant wins. Unknown mode: Exercise grants do not apply.                                                                                                                          |
| Denials         | Endpoints: `401` (not authenticated, `auth.unauthenticated`) or `403` (`auth.capability-missing`, with `capability` and, when only the scope is missing, `requiredScope`) as Problem Details with a reason code. Hub methods: `HubException` with the reason code. Every denial is a security event (logger category `Sar.Security`, event id 5001; subject id and capability only). |
| Hub default     | Deny by default: a hub method without `[RequireCapability]` needs an authenticated caller; only `[AllowAnonymous]` opens it to anonymous callers; connecting needs an authenticated caller.                                                                                                                                                                                          |
| Endpoint filter | `RequireCapability` is an endpoint filter: it runs after authentication, but after parameter binding, so an invalid body is answered `400` before `401`/`403`. An endpoint that forgets `RequireCapability` is open: services test their route table for the `CapabilityRequirement` metadata (proposed in `docs/conventions/dotnet.md` §11, row D10).                               |
| Route table     | `CapabilityRequirement` endpoint metadata names the capability of every guarded endpoint (a route-table test per service can enforce "a capability on every endpoint").                                                                                                                                                                                                              |

## Bearer tokens and the identity read model (Sprint 4)

Configuration `Sar:Authorization:Bearer`: `Authority` (issuer URL of the realm; empty means bearer tokens are not accepted), `Issuer` (when the token carries a different public issuer), `Audience` (default `sar-api`), `RequireHttpsMetadata` (false for local HTTP), `ClockSkew`. Signing keys come from the issuer's JWKS and follow its rotation. Hubs read the token from `access_token` (ICD-002 v0.5). A policy scheme sends requests that carry a development principal to the development handler (only when it is enabled) and every other request to the bearer scheme.

| Item                            | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Effective capabilities          | On every request the principal is enriched from the service's identity read model: bundles of the user's `globalRoles` plus the trust-level bundle (TL-qualified holds the Trained bundle), so a role change or a block applies to the next request, not the next login (NFR-104). A user unknown to the read model has no bundles; a blocked user is denied with `auth.user-blocked`.                                                                                                                                                                                                                                                   |
| Trust level                     | `TrustLevels.Derive` from the qualification codes (FR-111): Casual, Trained, TL-qualified. The event's `trustLevel` is not used.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Service clients                 | `Sar:Authorization:ServiceClients:<clientId>` lists the bundles of a client-credentials client (default: `simulator`, the minimal `simulator-client` bundle: `simulation.manage`, `incidents.create` and `incidents.settings.edit` in Exercise incidents, `scan.operate`; only a Keycloak service account, `preferred_username` = `service-account-<clientId>`, counts as a client). The actor of such a call is `client:<clientId>`.                                                                                                                                                                                                    |
| Actor                           | `ActorIdentity.Of(principal)`: the token `sub` for a user, `client:<clientId>` for a service client (ICD-005 section 1.8); use it for `changedBy`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Bundles                         | `bundles.default.json` holds every bundle of SRS Appendix A (generated from the table; a test compares both cell by cell). `T` grants (`OwnTeam`) are never satisfied until appointments exist (Sprint 6).                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Read model                      | `IIdentityStore` (`InMemoryIdentityStore` for tests, `NpgsqlIdentityStore` over the service's own database; `IdentityReadModelSchema.CreateSql` is the schema each service applies with its migration). The highest `version` per user wins, so duplicates and any arrival order give the same state, and replaying the stream rebuilds it.                                                                                                                                                                                                                                                                                              |
| Consumer                        | `services.AddSarIdentityConsumer("<service>-identity")` starts a durable consumer of stream `IDENTITY` from its beginning (the stream itself is created by `identity`, S4-05). The service registers its `IIdentityStore` first.                                                                                                                                                                                                                                                                                                                                                                                                         |
| Read model of a service (S4-09) | `services.AddSarIdentityReadModel("<service>-identity", sp => connectionString)` registers `NpgsqlIdentityStore` over the service's own database and the consumer in one call; the service's migration creates the table with `IdentityReadModelSchema.CreateSql` and its stream bootstrap creates `StreamDefinition.Identity`. `Sar:Authorization:IdentityConsumer:Durable` overrides the durable name (one durable per running instance; tests that start several instances over one NATS server set a unique one; in a deployment the instances of a service share their database and therefore one durable, so do not set it there). |
| Rejections                      | Every denial writes one `Sar.Security` record (event id 5001): subject, source address, capability, reason code. No token is logged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Reason codes are the ICD-005 §1.9 codes `auth.unauthenticated`, `auth.capability-missing`, and `auth.user-blocked` (OQ-027, S5-01); a capability held only in Exercise incidents is `auth.capability-missing` with `requiredScope`.

## Development authentication

For local runs and the Sprint 2 demo only. It authenticates a request with `X-Dev-Principal: <name>` (or `Authorization: Bearer dev:<name>`, or, on `/hubs/...` paths only, the query parameter `access_token=dev:<name>` that the SignalR client uses for WebSockets) as a principal configured in `Sar:Authorization:Development:Principals` (name to bundle names), for example the dev user and the `simulator` client. It is off by default and has no effect on bearer tokens; **enabling it outside the `Development` environment makes the service refuse to start** (options validation at startup, message names `Sar:Authorization:Development:Enabled` and the environment).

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

**Never expose a host that runs with `ASPNETCORE_ENVIRONMENT=Development` to a network**: anyone who can reach it can act as any configured principal. The handler also re-checks `Enabled` and the environment on every request.

Limits: no `T` (own team) scope yet; hub methods have no incident scope (the hub filter uses an unknown scope, which is fine for unrestricted capabilities such as `c2.view`).

Tests: `dotnet test libs/authorization/Sar.Authorization.sln`.
