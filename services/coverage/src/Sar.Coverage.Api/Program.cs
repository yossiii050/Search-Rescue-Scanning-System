using Sar.Coverage.Infrastructure;
using Sar.Hosting;
using Sar.Messaging;

var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults("coverage");
builder.Services.AddEventBus();
builder.Services.AddCoverageInfrastructure();

var app = builder.Build();

// Deployments apply the migrations with `--migrate` (an init step), then start the service normally.
if (args.Contains("--migrate", StringComparer.Ordinal))
{
    await app.Services.GetRequiredService<DatabaseMigrator>().RunAsync(CancellationToken.None);
    return;
}

app.UseServiceDefaults();
await app.RunAsync();

/// <summary>Entry point type, public so that tests can start the service.</summary>
public partial class Program;
