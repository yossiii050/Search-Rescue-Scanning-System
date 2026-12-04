using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Hosting;
using Sar.Messaging;
using Sar.Operations.Alerts;
using Sar.Operations.Api;
using Sar.Operations.EventLog;
using Sar.Operations.Incident;
using Sar.Operations.Kernel;
using Sar.Operations.Participation;
using Sar.Operations.Subject;
using Sar.Operations.Tasking;

var builder = WebApplication.CreateBuilder(args);
if (args.Contains("--migrate", StringComparer.Ordinal))
{
    // Migrations run as the owner role (ADR-0023); the service itself runs as the runtime role.
    builder.Configuration.UseOwnerConnectionForMigration("Sar:Operations:Database:ConnectionString", "Sar:Operations:Database:MigrationConnectionString");
}

builder.AddServiceDefaults("operations");
builder.AddSarAuthorization();
builder.Services.AddEventBus();
builder.Services.AddOperationsKernel();
builder.Services.AddIncidentModule();
builder.Services.AddParticipationModule();
builder.Services.AddTaskingModule();
builder.Services.AddAlertsModule();
builder.Services.AddEventLogModule();
builder.Services.AddSubjectModule();
builder.Services.AddSarIdentityReadModel("operations-identity", sp => sp.GetRequiredService<IOptions<OperationsDatabaseOptions>>().Value.ConnectionString!);
builder.Services.AddHostedService<StreamBootstrap>();
builder.Services.AddHealthChecks().AddCheck<DatabaseHealthCheck>("database", tags: [HealthEndpointExtensions.ReadyTag]);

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
app.MapOperationsEndpoints();
await app.RunAsync();

/// <summary>Entry point type, public so that endpoint tests can start the service.</summary>
public partial class Program;
