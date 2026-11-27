using Microsoft.Extensions.Options;
using OpenTelemetry.Metrics;
using Sar.Authorization;
using Sar.Coverage.Api;
using Sar.Coverage.Infrastructure;
using Sar.Hosting;
using Sar.Messaging;

var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults("coverage");
builder.AddSarAuthorization();
builder.Services.AddEventBus();
builder.Services.ConfigureOpenTelemetryMeterProvider(metrics => metrics.AddMeter(CoverageMetrics.MeterName)); // NFR-105 latency metric
builder.Services.AddCoverageInfrastructure();
builder.Services.AddSarIdentityReadModel("coverage-identity", sp => sp.GetRequiredService<IOptions<CoverageDatabaseOptions>>().Value.ConnectionString!);

var app = builder.Build();

// Deployments apply the migrations with `--migrate` (an init step), then start the service normally.
if (args.Contains("--migrate", StringComparer.Ordinal))
{
    await app.Services.GetRequiredService<DatabaseMigrator>().RunAsync(CancellationToken.None);
    return;
}

app.UseServiceDefaults();
app.UseAuthentication();
app.UseAuthorization();
app.MapCoverageEndpoints();
await app.RunAsync();

/// <summary>Entry point type, public so that tests can start the service.</summary>
public partial class Program;
