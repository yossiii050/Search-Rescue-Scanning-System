using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Hosting;
using Sar.Messaging;
using Sar.Telemetry.Api;
using Sar.Telemetry.Infrastructure;

var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults("telemetry");
builder.AddSarAuthorization();
builder.Services.AddRequestDecompression(); // ICD-001: field upload endpoints accept gzip bodies (ADR-0004 rule 9)
builder.Services.AddEventBus();
builder.Services.AddTelemetryInfrastructure();
builder.Services.AddSarIdentityReadModel("telemetry-identity", sp => sp.GetRequiredService<IOptions<TelemetryDatabaseOptions>>().Value.ConnectionString!);

var app = builder.Build();

// Deployments apply the migrations with `--migrate` (an init step), then start the service normally.
if (args.Contains("--migrate", StringComparer.Ordinal))
{
    await app.Services.GetRequiredService<DatabaseMigrator>().RunAsync(CancellationToken.None);
    return;
}

app.UseServiceDefaults();
app.UseRequestDecompression();
app.UseAuthentication();
app.UseAuthorization();
app.MapTelemetryEndpoints();
await app.RunAsync();

/// <summary>Entry point type, public so that endpoint tests can start the service.</summary>
public partial class Program;
