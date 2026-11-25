# Sar.Hosting

Shared hosting defaults for .NET services (ADR-0012 §7, `docs/conventions/dotnet.md`).

```csharp
var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults("telemetry");                     // OpenTelemetry, Problem Details, health, TimeProvider
builder.Services.AddValidatedOptions<MyOptions>("Sar:My");   // fails startup naming each missing key

var app = builder.Build();
app.UseServiceDefaults();                                    // Problem Details middleware, /health/live, /health/ready
```

| Feature           | Behavior                                                                                                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenTelemetry     | Logs, traces, metrics over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set; ASP.NET Core, HTTP client, runtime instrumentation; `/health` requests are not traced.                                          |
| Problem Details   | RFC 9457 with `reasonCode`, no title or detail text. Unhandled exceptions: `500`, `internal.unexpected`, details only in the log. Framework statuses (for example an unknown route): `http.status-<code>`. |
| Health            | `/health/live` always answers. `/health/ready` runs checks tagged `HealthEndpointExtensions.ReadyTag`; a bus check that must not block readiness (NFR-803) is left untagged.                               |
| Validated options | `AddValidatedOptions<T>(section)`: data annotations, validated on host start, message names `Section:Key`.                                                                                                 |
| Time              | `TimeProvider.System` registered; handlers take `TimeProvider`.                                                                                                                                            |

Tests: `dotnet test libs/hosting/Sar.Hosting.sln`.
